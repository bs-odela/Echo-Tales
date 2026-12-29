import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { createHash, randomBytes } from 'node:crypto';
import { getDatabase } from '../config/db.js';
import { toPublicUser, userFromRow } from '../models/index.js';
import { isEmailConfigured, sendPasswordResetEmail } from '../services/email.js';
import { disconnectUserSockets } from '../services/notifications.js';

const router = Router();
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const createToken = (user) => jwt.sign(
  { sub: user.id, ver: user.tokenVersion },
  process.env.JWT_SECRET,
  { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
);
const isUniqueConstraint = (error) => error.code === 'SQLITE_CONSTRAINT_UNIQUE';

router.post('/register', async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    const username = String(req.body.username || '').trim().toLowerCase();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const { role } = req.body;
    if (!name || !username || !email || !password || !['creator', 'listener'].includes(role)) {
      return res.status(400).json({ message: 'Complete all required fields and choose a valid account type' });
    }
    if (name.length > 80 || username.length < 3 || username.length > 30 || !/^[a-z0-9_]+$/.test(username)) {
      return res.status(400).json({ message: 'Name or username is invalid' });
    }
    if (email.length > 254 || !emailPattern.test(email)) return res.status(400).json({ message: 'Enter a valid email address' });
    if (password.length < 8 || password.length > 72 || Buffer.byteLength(password, 'utf8') > 72) {
      return res.status(400).json({ message: 'Password must be between 8 and 72 UTF-8 bytes' });
    }
    const profilePicture = typeof req.body.profilePicture === 'string' && req.body.profilePicture.length <= 2048
      ? req.body.profilePicture.trim()
      : '';
    if (profilePicture && !/^https:\/\//i.test(profilePicture)) {
      return res.status(400).json({ message: 'Profile picture URL must use HTTPS' });
    }
    const db = getDatabase();
    const existing = db.prepare('SELECT email, username FROM Users WHERE email = ? COLLATE NOCASE OR username = ? COLLATE NOCASE')
      .get(email, username);
    if (existing) return res.status(409).json({ message: existing.email.toLowerCase() === email ? 'Email is already registered' : 'Username is already taken' });
    const now = new Date().toISOString();
    const result = db.prepare(`
      INSERT INTO Users (name, username, email, passwordHash, role, profilePicture, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(name, username, email, await bcrypt.hash(password, 12), role, profilePicture, now, now);
    const user = userFromRow(db.prepare('SELECT * FROM Users WHERE id = ?').get(result.lastInsertRowid));
    res.status(201).json({ token: createToken(user), user: toPublicUser(user) });
  } catch (error) {
    if (isUniqueConstraint(error)) return res.status(409).json({ message: 'Email or username is already in use' });
    next(error);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const credential = String(req.body.credential || '').toLowerCase().trim();
    const row = getDatabase().prepare('SELECT * FROM Users WHERE email = ? COLLATE NOCASE OR username = ? COLLATE NOCASE')
      .get(credential, credential);
    const user = userFromRow(row);
    const password = String(req.body.password || '');
    if (Buffer.byteLength(password, 'utf8') > 72 || !user || !(await bcrypt.compare(password, user.passwordHash))) {
      return res.status(401).json({ message: 'Incorrect username/email or password' });
    }
    res.json({ token: createToken(user), user: toPublicUser(user) });
  } catch (error) {
    next(error);
  }
});

router.post('/forgot-password', async (req, res, next) => {
  try {
    if (!isEmailConfigured()) {
      return res.status(503).json({ message: 'Password reset email is unavailable until SMTP is configured on the server' });
    }
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!emailPattern.test(email) || email.length > 254) return res.status(400).json({ message: 'Enter a valid email address' });
    const genericMessage = 'If an account exists for that email, a password reset link will be sent.';
    const db = getDatabase();
    const row = db.prepare('SELECT * FROM Users WHERE email = ? COLLATE NOCASE').get(email);
    if (!row) return res.json({ message: genericMessage });

    const token = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    db.prepare('UPDATE Users SET passwordResetTokenHash = ?, passwordResetExpiresAt = ?, updatedAt = ? WHERE id = ?')
      .run(tokenHash, expiresAt, new Date().toISOString(), row.id);
    try {
      await sendPasswordResetEmail({ to: row.email, token });
    } catch (error) {
      db.prepare('UPDATE Users SET passwordResetTokenHash = NULL, passwordResetExpiresAt = NULL, updatedAt = ? WHERE id = ?')
        .run(new Date().toISOString(), row.id);
      throw error;
    }
    res.json({ message: genericMessage });
  } catch (error) {
    next(error);
  }
});

router.post('/reset-password', async (req, res, next) => {
  try {
    const token = String(req.body.token || '');
    const password = String(req.body.password || '');
    if (!/^[a-f0-9]{64}$/i.test(token)) return res.status(400).json({ message: 'Password reset link is invalid or expired' });
    if (password.length < 8 || password.length > 72 || Buffer.byteLength(password, 'utf8') > 72) {
      return res.status(400).json({ message: 'Password must be between 8 and 72 UTF-8 bytes' });
    }
    const digest = createHash('sha256').update(token).digest('hex');
    const db = getDatabase();
    const row = db.prepare('SELECT * FROM Users WHERE passwordResetTokenHash = ? AND passwordResetExpiresAt > ?')
      .get(digest, new Date().toISOString());
    if (!row) return res.status(400).json({ message: 'Password reset link is invalid or expired' });
    const result = db.prepare(`
      UPDATE Users
      SET passwordHash = ?, passwordResetTokenHash = NULL, passwordResetExpiresAt = NULL,
          tokenVersion = tokenVersion + 1, updatedAt = ?
      WHERE id = ? AND passwordResetTokenHash = ? AND passwordResetExpiresAt > ?
    `).run(await bcrypt.hash(password, 12), new Date().toISOString(), row.id, digest, new Date().toISOString());
    if (result.changes !== 1) return res.status(400).json({ message: 'Password reset link is invalid or expired' });
    disconnectUserSockets(String(row.id));
    res.json({ message: 'Password updated. Please log in with your new password.' });
  } catch (error) {
    next(error);
  }
});

export default router;
