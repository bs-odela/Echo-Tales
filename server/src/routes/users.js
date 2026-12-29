import { Router } from 'express';
import { getDatabase } from '../config/db.js';
import { dramaFromRow, notificationFromRow, toPublicUser } from '../models/index.js';
import { authenticate, requireRole } from '../middleware/auth.js';

const router = Router();

router.get('/me', authenticate, (req, res) => {
  res.json({ user: toPublicUser(req.user) });
});

router.patch('/me', authenticate, (req, res, next) => {
  try {
    const updates = {};
    for (const field of ['name', 'bio', 'profilePicture']) {
      if (typeof req.body[field] === 'string') updates[field] = req.body[field].trim();
    }
    if (updates.name !== undefined && (!updates.name || updates.name.length > 80)) return res.status(400).json({ message: 'Name must be between 1 and 80 characters' });
    if (updates.bio?.length > 500) return res.status(400).json({ message: 'Bio must be 500 characters or fewer' });
    if (updates.profilePicture && (updates.profilePicture.length > 2048 || !/^https:\/\//i.test(updates.profilePicture))) {
      return res.status(400).json({ message: 'Profile picture URL must use HTTPS and be 2048 characters or fewer' });
    }
    const db = getDatabase();
    const user = { ...req.user, ...updates };
    db.prepare('UPDATE Users SET name = ?, bio = ?, profilePicture = ?, updatedAt = ? WHERE id = ?')
      .run(user.name, user.bio, user.profilePicture, new Date().toISOString(), Number(req.user.id));
    res.json({ user: toPublicUser(user) });
  } catch (error) { next(error); }
});

router.get('/me/library', authenticate, requireRole('listener'), (req, res, next) => {
  try {
    const db = getDatabase();
    const dramaRows = (sql) => db.prepare(sql).all(Number(req.user.id)).map((row) => {
      const drama = dramaFromRow(row);
      drama.creatorId = { id: String(row.creatorId), _id: String(row.creatorId), name: row.creatorName, username: row.creatorUsername };
      return drama;
    });
    const liked = dramaRows(`
      SELECT d.*, s.name AS seriesName, u.name AS creatorName, u.username AS creatorUsername
      FROM Likes l JOIN AudioDramas d ON d.id = l.audioDramaId
      JOIN Users u ON u.id = d.creatorId LEFT JOIN Series s ON s.id = d.seriesId
      WHERE l.userId = ? ORDER BY l.createdAt DESC
    `);
    const history = db.prepare(`
      SELECT d.*, s.name AS seriesName, u.name AS creatorName, u.username AS creatorUsername,
             h.currentPosition, h.completed, h.lastPlayedAt
      FROM ListeningHistory h JOIN AudioDramas d ON d.id = h.audioDramaId
      JOIN Users u ON u.id = d.creatorId LEFT JOIN Series s ON s.id = d.seriesId
      WHERE h.userId = ? ORDER BY h.lastPlayedAt DESC
    `).all(Number(req.user.id)).map((row) => {
      const drama = dramaFromRow(row);
      drama.creatorId = { id: String(row.creatorId), _id: String(row.creatorId), name: row.creatorName, username: row.creatorUsername };
      drama.currentPosition = Number(row.currentPosition);
      drama.completed = Boolean(row.completed);
      drama.lastPlayedAt = new Date(row.lastPlayedAt);
      return drama;
    });
    res.json({ liked, history });
  } catch (error) { next(error); }
});

router.get('/me/notifications/unread-count', authenticate, (req, res, next) => {
  try {
    const count = getDatabase().prepare('SELECT COUNT(*) AS count FROM Notifications WHERE recipientId = ? AND isRead = 0')
      .get(Number(req.user.id)).count;
    res.json({ count });
  } catch (error) { next(error); }
});

router.get('/me/notifications', authenticate, (req, res, next) => {
  try {
    const notifications = getDatabase().prepare(`
      SELECT n.*, sender.name AS senderName, sender.username AS senderUsername, sender.profilePicture AS senderPicture,
             d.title AS dramaTitle, d.coverImage AS dramaCover
      FROM Notifications n
      JOIN Users sender ON sender.id = n.senderId
      JOIN AudioDramas d ON d.id = n.audioDramaId
      WHERE n.recipientId = ? ORDER BY n.createdAt DESC LIMIT 100
    `).all(Number(req.user.id)).map((row) => {
      const notification = notificationFromRow(row);
      notification.senderId = {
        id: String(row.senderId), _id: String(row.senderId), name: row.senderName,
        username: row.senderUsername, profilePicture: row.senderPicture
      };
      notification.audioDramaId = {
        id: String(row.audioDramaId), _id: String(row.audioDramaId), title: row.dramaTitle, coverImage: row.dramaCover
      };
      return notification;
    });
    res.json({ notifications });
  } catch (error) { next(error); }
});

router.patch('/me/notifications/read', authenticate, (req, res, next) => {
  try {
    getDatabase().prepare('UPDATE Notifications SET isRead = 1 WHERE recipientId = ? AND isRead = 0').run(Number(req.user.id));
    res.json({ ok: true });
  } catch (error) { next(error); }
});

router.get('/me/stats', authenticate, requireRole('creator'), (req, res, next) => {
  try {
    const row = getDatabase().prepare(`
      SELECT COUNT(*) AS dramas,
        SUM(CASE WHEN status = 'published' THEN 1 ELSE 0 END) AS published,
        COALESCE(SUM(totalPlays), 0) AS plays
      FROM AudioDramas WHERE creatorId = ?
    `).get(Number(req.user.id));
    const likes = getDatabase().prepare(`
      SELECT COUNT(*) AS count FROM Likes l JOIN AudioDramas d ON d.id = l.audioDramaId WHERE d.creatorId = ?
    `).get(Number(req.user.id)).count;
    res.json({ published: row.published || 0, plays: row.plays || 0, likes });
  } catch (error) { next(error); }
});

export default router;
