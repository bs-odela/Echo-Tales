import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { createServer } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import { Server as SocketServer } from 'socket.io';
import { loadEnvironment } from './config/env.js';
import { closeDatabase, getDatabase, initializeDatabase } from './config/db.js';
import { uploadDirectory } from './services/localStorage.js';
import authRoutes from './routes/auth.js';
import dramaRoutes from './routes/dramas.js';
import userRoutes from './routes/users.js';
import { authenticate } from './middleware/auth.js';
import { setSocketServer } from './services/notifications.js';

loadEnvironment();

const missingConfiguration = [];
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  missingConfiguration.push('JWT_SECRET (at least 32 characters)');
}
if (process.env.NODE_ENV === 'production' && !process.env.CLIENT_URL?.trim()) {
  missingConfiguration.push('CLIENT_URL (the allowed frontend origin)');
}
if (missingConfiguration.length) {
  throw new Error(
    `Required backend configuration is missing or invalid: ${missingConfiguration.join(', ')}. ` +
    'Set a non-empty value in server/.env or the project-root .env file.'
  );
}

const allowedOrigins = (process.env.CLIENT_URL || 'http://localhost:5173')
  .split(',').map((origin) => origin.trim()).filter(Boolean);
const clientBuildDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'client', 'dist');
const clientIndexPath = path.join(clientBuildDirectory, 'index.html');

export const app = express();
app.disable('x-powered-by');
if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);
app.use(helmet());
app.use(cors({ origin: allowedOrigins }));
app.use(express.json({ limit: '1mb' }));
app.get('/uploads/:kind/:filename', (req, res, next) => {
  try {
    const { kind, filename } = req.params;
    if (!['audio', 'images'].includes(kind) || path.basename(filename) !== filename) {
      return res.status(404).json({ message: 'Media not found' });
    }

    const mediaUrl = `/uploads/${kind}/${filename}`;
    const mediaColumn = kind === 'audio' ? 'audioUrl' : 'coverImage';
    const drama = getDatabase().prepare(`
      SELECT id, creatorId, status, ${mediaColumn} AS mediaUrl
      FROM AudioDramas
      WHERE ${mediaColumn} = ?
    `).get(mediaUrl);
    if (!drama) return res.status(404).json({ message: 'Media not found' });

    if (drama.status !== 'published') {
      try {
        const access = jwt.verify(String(req.query.access || ''), process.env.JWT_SECRET);
        if (
          access.scope !== 'private-drama-media' ||
          access.dramaId !== String(drama.id) ||
          access.mediaUrl !== mediaUrl ||
          access.sub !== String(drama.creatorId)
        ) return res.status(404).json({ message: 'Media not found' });
      } catch {
        return res.status(404).json({ message: 'Media not found' });
      }
    }

    res.sendFile(filename, {
      root: path.join(uploadDirectory, kind),
      dotfiles: 'deny',
      maxAge: drama.status === 'published' ? '1h' : 0
    }, (error) => {
      if (error) next(error);
    });
  } catch (error) {
    next(error);
  }
});
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 30 }), authRoutes);
app.use('/api/dramas', (req, _res, next) => {
  const optionalAuth = req.headers.authorization ? authenticate : (_request, _response, done) => done();
  optionalAuth(req, _res, next);
}, dramaRoutes);
app.use('/api/users', userRoutes);
app.get('/api/health', (_req, res) => {
  try {
    const result = getDatabase().prepare('PRAGMA quick_check').get();
    const ok = result.quick_check === 'ok';
    res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'database-unavailable', database: ok ? 'sqlite' : result.quick_check });
  } catch (error) {
    res.status(503).json({ status: 'database-unavailable', message: error.message });
  }
});
if (process.env.NODE_ENV === 'production' && fs.existsSync(clientIndexPath)) {
  app.use(express.static(clientBuildDirectory, { index: false, maxAge: '1h' }));
  app.get('*', (req, res, next) => {
    if (req.path === '/api' || req.path.startsWith('/api/') || req.path.startsWith('/uploads/')) return next();
    res.sendFile(clientIndexPath, (error) => {
      if (error) next(error);
    });
  });
}
app.use((error, _req, res, _next) => {
  if (error.name === 'MulterError') {
    const limitMessage = error.field === 'cover' ? 'Cover images must be 5 MB or smaller' : 'Audio files must be 50 MB or smaller';
    return res.status(400).json({ message: error.code === 'LIMIT_FILE_SIZE' ? limitMessage : 'Invalid upload' });
  }
  if (error.message?.startsWith('Upload an MP3')) return res.status(400).json({ message: error.message });
  if (error.message?.startsWith('Email delivery is not configured')) {
    return res.status(503).json({ message: 'Password reset email is unavailable until SMTP is configured on the server' });
  }
  if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ message: 'A record with that value already exists' });
  if (error.code?.startsWith('SQLITE_CONSTRAINT')) return res.status(400).json({ message: 'The submitted data violates a database constraint' });
  if (error.name === 'ValidationError' || error.name === 'CastError' || error.type === 'entity.parse.failed') {
    return res.status(400).json({ message: error.type === 'entity.parse.failed' ? 'Request body must contain valid JSON' : error.message });
  }
  if (error.status === 502) console.error('External service error:', error.cause || error);
  else console.error('API error:', error);
  res.status(error.status || 500).json({ message: error.status === 502 ? error.message : 'An unexpected server error occurred' });
});

export const httpServer = createServer(app);
export const io = new SocketServer(httpServer, {
  cors: { origin: allowedOrigins },
  maxHttpBufferSize: 1e6
});
setSocketServer(io);
io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('Authentication required'));
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const userId = /^\d+$/.test(String(payload.sub)) ? Number(payload.sub) : -1;
    const user = getDatabase().prepare('SELECT id, tokenVersion FROM Users WHERE id = ?').get(userId);
    if (!user || (payload.ver ?? 0) !== user.tokenVersion) return next(new Error('Invalid or expired session'));
    socket.data.userId = String(user.id);
    next();
  } catch {
    next(new Error('Invalid or expired session'));
  }
});
io.on('connection', (socket) => {
  socket.join(`user:${socket.data.userId}`);
});

async function start() {
  const port = Number(process.env.PORT) || 5000;
  initializeDatabase();
  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, () => {
      httpServer.off('error', reject);
      console.log(`EchoTales API listening on ${port}`);
      resolve();
    });
  });
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    io.close(() => {
      try {
        closeDatabase();
        process.exit(0);
      } catch (error) {
        console.error('Error closing SQLite database:', error.message);
        process.exit(1);
      }
    });
  });
}

if (process.env.NODE_ENV !== 'test') {
  start().catch((error) => {
    console.error(`Unable to start EchoTales API: ${error.message}`);
    try { closeDatabase(); }
    catch (closeError) { console.error('Error closing SQLite database:', closeError.message); }
    process.exitCode = 1;
  });
}
