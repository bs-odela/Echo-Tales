import jwt from 'jsonwebtoken';
import { getDatabase } from '../config/db.js';
import { userFromRow } from '../models/index.js';

export async function authenticate(req, res, next) {
  try {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
    if (!token) return res.status(401).json({ message: 'Authentication required' });
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const userId = /^\d+$/.test(String(payload.sub)) ? Number(payload.sub) : -1;
    const user = userFromRow(getDatabase().prepare('SELECT * FROM Users WHERE id = ?').get(userId));
    if (!user) return res.status(401).json({ message: 'Account no longer exists' });
    if ((payload.ver ?? 0) !== user.tokenVersion) return res.status(401).json({ message: 'Session expired; please log in again' });
    req.user = user;
    next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
      return res.status(401).json({ message: 'Invalid or expired session' });
    }
    next(error);
  }
}

export function requireRole(role) {
  return (req, res, next) => req.user?.role === role
    ? next()
    : res.status(403).json({ message: `${role} access required` });
}
