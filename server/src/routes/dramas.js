import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import { getDatabase } from '../config/db.js';
import { commentFromRow, dramaFromRow, userFromRow } from '../models/index.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { dramaFiles, removeUploadedFiles } from '../middleware/uploads.js';
import { removeStoredFile, storedFileUrl } from '../services/localStorage.js';
import { createNotification } from '../services/notifications.js';

const router = Router();
const uploadLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 20, message: { message: 'Upload limit reached. Try again later.' } });
const asId = (value) => /^\d+$/.test(String(value)) && Number(value) > 0 ? Number(value) : null;
const escapeLike = (value) => value.replace(/[\\%_]/g, '\\$&');
const timestamp = () => new Date().toISOString();
const dramaSelect = `
  SELECT d.*, s.name AS seriesName,
         u.id AS creatorUserId, u.name AS creatorName, u.username AS creatorUsername,
         u.profilePicture AS creatorProfilePicture, u.bio AS creatorBio
  FROM AudioDramas d
  LEFT JOIN Series s ON s.id = d.seriesId
  JOIN Users u ON u.id = d.creatorId
`;
const withCreator = (row, includeBio = false) => {
  if (!row) return null;
  const drama = dramaFromRow(row);
  drama.creatorId = {
    _id: String(row.creatorUserId),
    id: String(row.creatorUserId),
    name: row.creatorName,
    username: row.creatorUsername,
    profilePicture: row.creatorProfilePicture,
    ...(includeBio ? { bio: row.creatorBio } : {})
  };
  if (drama.status !== 'published') {
    for (const mediaField of ['audioUrl', 'coverImage']) {
      if (!drama[mediaField]) continue;
      const access = jwt.sign({
        scope: 'private-drama-media',
        dramaId: drama.id,
        mediaUrl: drama[mediaField]
      }, process.env.JWT_SECRET, { subject: String(row.creatorUserId), expiresIn: '1h' });
      drama[mediaField] = `${drama[mediaField]}?access=${encodeURIComponent(access)}`;
    }
  }
  return drama;
};

function parseDrama(body) {
  const data = {};
  for (const field of ['title', 'shortDescription', 'description', 'genre', 'language', 'seriesId']) {
    if (body[field] !== undefined) data[field] = String(body[field]).trim();
  }
  if (body.tags !== undefined) data.tags = String(body.tags).split(',').map((tag) => tag.trim()).filter(Boolean).slice(0, 12);
  if (body.cast !== undefined) data.cast = String(body.cast).split(',').map((name) => name.trim()).filter(Boolean).slice(0, 30);
  if (body.duration !== undefined) data.duration = Number(body.duration);
  if (body.episodeNumber !== undefined) data.episodeNumber = body.episodeNumber ? Number(body.episodeNumber) : null;
  if (body.status !== undefined) data.status = String(body.status);
  return data;
}

function validateDrama(data, creating) {
  if (creating && (!data.title || !data.shortDescription || !data.genre)) {
    return 'Title, short description, and genre are required';
  }
  if (data.title !== undefined && (!data.title || data.title.length > 120)) return 'Title must be between 1 and 120 characters';
  if (data.shortDescription !== undefined && (!data.shortDescription || data.shortDescription.length > 240)) {
    return 'Short description must be between 1 and 240 characters';
  }
  if (data.description !== undefined && data.description.length > 10000) return 'Description must be 10000 characters or fewer';
  if (data.genre !== undefined && (!data.genre || data.genre.length > 80)) return 'Choose a valid genre';
  if (data.language !== undefined && data.language.length > 60) return 'Language must be 60 characters or fewer';
  if (data.seriesId !== undefined && data.seriesId.length > 120) return 'Series name must be 120 characters or fewer';
  if (data.status !== undefined && !['draft', 'published', 'unpublished'].includes(data.status)) {
    return 'Status must be draft, published, or unpublished';
  }
  if (data.duration !== undefined && (!Number.isFinite(data.duration) || data.duration < 0)) return 'Duration must be a non-negative number';
  if (data.episodeNumber !== undefined && data.episodeNumber !== null && (!Number.isInteger(data.episodeNumber) || data.episodeNumber < 1)) {
    return 'Episode number must be a positive whole number';
  }
  return null;
}

function saveSeries(db, creatorId, name, dramaId, episodeNumber, now) {
  let seriesId = null;
  if (name) {
    db.prepare(`
      INSERT INTO Series (creatorId, name, createdAt, updatedAt) VALUES (?, ?, ?, ?)
      ON CONFLICT(creatorId, name) DO UPDATE SET updatedAt = excluded.updatedAt
    `).run(creatorId, name, now, now);
    seriesId = db.prepare('SELECT id FROM Series WHERE creatorId = ? AND name = ?').get(creatorId, name).id;
  }
  if (seriesId && episodeNumber) {
    db.prepare(`
      INSERT INTO Episodes (seriesId, audioDramaId, episodeNumber, createdAt)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(audioDramaId) DO UPDATE SET seriesId = excluded.seriesId, episodeNumber = excluded.episodeNumber
    `).run(seriesId, dramaId, episodeNumber, now);
  } else {
    db.prepare('DELETE FROM Episodes WHERE audioDramaId = ?').run(dramaId);
  }
  return seriesId;
}

router.get('/', (req, res, next) => {
  try {
    const { q, genre, language, sort = 'latest', page = 1, limit = 12 } = req.query;
    const where = ["d.status = 'published'"];
    const params = [];
    if (genre) { where.push('d.genre = ? COLLATE NOCASE'); params.push(String(genre).slice(0, 80)); }
    if (language) { where.push('d.language = ? COLLATE NOCASE'); params.push(String(language).slice(0, 60)); }
    if (q) {
      const term = `%${escapeLike(String(q).slice(0, 100))}%`;
      where.push(`(
        d.title LIKE ? ESCAPE '\\' COLLATE NOCASE OR d.shortDescription LIKE ? ESCAPE '\\' COLLATE NOCASE
        OR d.description LIKE ? ESCAPE '\\' COLLATE NOCASE OR d.genre LIKE ? ESCAPE '\\' COLLATE NOCASE
        OR d.tags LIKE ? ESCAPE '\\' COLLATE NOCASE OR u.name LIKE ? ESCAPE '\\' COLLATE NOCASE
        OR u.username LIKE ? ESCAPE '\\' COLLATE NOCASE
      )`);
      params.push(term, term, term, term, term, term, term);
    }
    const whereSql = where.join(' AND ');
    const safeLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 12, 1), 50);
    const safePage = Math.min(Math.max(Number.parseInt(page, 10) || 1, 1), 100000);
    const order = sort === 'popular' ? 'd.totalPlays DESC, d.createdAt DESC' : 'd.createdAt DESC';
    const db = getDatabase();
    const rows = db.prepare(`${dramaSelect} WHERE ${whereSql} ORDER BY ${order} LIMIT ? OFFSET ?`)
      .all(...params, safeLimit, (safePage - 1) * safeLimit);
    const total = db.prepare(`
      SELECT COUNT(*) AS count FROM AudioDramas d JOIN Users u ON u.id = d.creatorId WHERE ${whereSql}
    `).get(...params).count;
    res.json({ dramas: rows.map((row) => withCreator(row)), page: safePage, total, pages: Math.ceil(total / safeLimit) });
  } catch (error) {
    next(error);
  }
});

router.get('/mine', authenticate, requireRole('creator'), (req, res, next) => {
  try {
    const rows = getDatabase().prepare(`${dramaSelect} WHERE d.creatorId = ? ORDER BY d.updatedAt DESC`).all(Number(req.user.id));
    res.json({ dramas: rows.map((row) => withCreator(row)) });
  } catch (error) { next(error); }
});

router.get('/:id', (req, res, next) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(404).json({ message: 'Audio drama not found' });
    const row = getDatabase().prepare(`${dramaSelect} WHERE d.id = ?`).get(id);
    const drama = withCreator(row, true);
    if (!drama || (drama.status !== 'published' && (!req.user || drama.creatorId.id !== String(req.user.id)))) {
      return res.status(404).json({ message: 'Audio drama not found' });
    }
    const db = getDatabase();
    const likes = db.prepare('SELECT COUNT(*) AS count FROM Likes WHERE audioDramaId = ?').get(id).count;
    const comments = db.prepare('SELECT COUNT(*) AS count FROM Comments WHERE audioDramaId = ?').get(id).count;
    const liked = req.user
      ? Boolean(db.prepare('SELECT 1 FROM Likes WHERE audioDramaId = ? AND userId = ?').get(id, Number(req.user.id)))
      : false;
    const episodes = drama.seriesRecordId
      ? db.prepare(`${dramaSelect} WHERE d.seriesId = ? AND (d.status = 'published' OR d.creatorId = ?) ORDER BY d.episodeNumber, d.createdAt`)
        .all(Number(drama.seriesRecordId), Number(req.user?.id || -1)).map((episode) => withCreator(episode))
      : [drama];
    res.json({ drama, episodes, likes, comments, liked });
  } catch (error) { next(error); }
});

router.post('/', authenticate, requireRole('creator'), uploadLimiter, dramaFiles, (req, res, next) => {
  try {
    const db = getDatabase();
    const data = parseDrama(req.body);
    const error = validateDrama(data, true);
    if (error) {
      void removeUploadedFiles(req.files);
      return res.status(400).json({ message: error });
    }
    const audio = req.files?.audio?.[0];
    if (!audio) {
      void removeUploadedFiles(req.files);
      return res.status(400).json({ message: 'An audio file is required' });
    }
    data.status ??= 'draft';
    data.description ??= '';
    data.language ||= 'English';
    data.duration ??= 0;
    data.tags ??= [];
    data.cast ??= [];
    const cover = req.files?.cover?.[0];
    const audioUrl = storedFileUrl(audio, 'audio');
    const coverImage = cover ? storedFileUrl(cover, 'images') : '';
    const now = timestamp();
    const insert = db.transaction(() => {
      const result = db.prepare(`
        INSERT INTO AudioDramas
          (title, shortDescription, description, creatorId, coverImage, audioUrl, audioMimeType, audioSize,
           coverSize, genre, tags, language, duration, episodeNumber, cast, status, createdAt, updatedAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        data.title, data.shortDescription, data.description, Number(req.user.id), coverImage, audioUrl,
        audio.mimetype, audio.size, cover?.size || 0, data.genre, JSON.stringify(data.tags), data.language,
        data.duration, data.episodeNumber ?? null, JSON.stringify(data.cast), data.status, now, now
      );
      const seriesId = saveSeries(db, Number(req.user.id), data.seriesId || '', result.lastInsertRowid, data.episodeNumber, now);
      if (seriesId) db.prepare('UPDATE AudioDramas SET seriesId = ? WHERE id = ?').run(seriesId, result.lastInsertRowid);
      return result.lastInsertRowid;
    });
    const dramaId = insert();
    const drama = withCreator(db.prepare(`${dramaSelect} WHERE d.id = ?`).get(dramaId), true);
    res.status(201).json({ drama });
  } catch (error) {
    void removeUploadedFiles(req.files);
    next(error);
  }
});

router.patch('/:id', authenticate, requireRole('creator'), uploadLimiter, dramaFiles, (req, res, next) => {
  try {
    const id = asId(req.params.id);
    if (!id) {
      void removeUploadedFiles(req.files);
      return res.status(404).json({ message: 'Audio drama not found' });
    }
    const db = getDatabase();
    const existing = db.prepare('SELECT * FROM AudioDramas WHERE id = ? AND creatorId = ?').get(id, Number(req.user.id));
    if (!existing) {
      void removeUploadedFiles(req.files);
      return res.status(404).json({ message: 'Audio drama not found' });
    }
    const data = parseDrama(req.body);
    const error = validateDrama(data, false);
    if (error) {
      void removeUploadedFiles(req.files);
      return res.status(400).json({ message: error });
    }
    const audio = req.files?.audio?.[0];
    const cover = req.files?.cover?.[0];
    const oldFiles = [];
    if (audio) oldFiles.push(existing.audioUrl);
    if (cover) oldFiles.push(existing.coverImage);
    const nextAudioUrl = audio ? storedFileUrl(audio, 'audio') : existing.audioUrl;
    const nextCoverImage = cover ? storedFileUrl(cover, 'images') : existing.coverImage;
    const now = timestamp();
    const update = db.transaction(() => {
      const fields = {
        title: data.title ?? existing.title,
        shortDescription: data.shortDescription ?? existing.shortDescription,
        description: data.description ?? existing.description,
        coverImage: nextCoverImage,
        audioUrl: nextAudioUrl,
        audioMimeType: audio?.mimetype || existing.audioMimeType,
        audioSize: audio?.size ?? existing.audioSize,
        coverSize: cover?.size ?? existing.coverSize,
        genre: data.genre ?? existing.genre,
        tags: JSON.stringify(data.tags ?? JSON.parse(existing.tags)),
        language: data.language ?? existing.language,
        duration: audio ? (data.duration || 0) : (data.duration ?? existing.duration),
        episodeNumber: data.episodeNumber === undefined ? existing.episodeNumber : data.episodeNumber,
        cast: JSON.stringify(data.cast ?? JSON.parse(existing.cast)),
        status: data.status ?? existing.status,
        updatedAt: now
      };
      db.prepare(`
        UPDATE AudioDramas SET title = @title, shortDescription = @shortDescription, description = @description,
          coverImage = @coverImage, audioUrl = @audioUrl, audioMimeType = @audioMimeType, audioSize = @audioSize,
          coverSize = @coverSize, genre = @genre, tags = @tags, language = @language, duration = @duration,
          episodeNumber = @episodeNumber, cast = @cast, status = @status, updatedAt = @updatedAt
        WHERE id = @id AND creatorId = @creatorId
      `).run({ ...fields, id, creatorId: Number(req.user.id) });
      if (data.seriesId !== undefined || data.episodeNumber !== undefined) {
        const seriesName = data.seriesId ?? db.prepare('SELECT name FROM Series WHERE id = ?').get(existing.seriesId)?.name ?? '';
        const seriesId = saveSeries(db, Number(req.user.id), seriesName, id, fields.episodeNumber, now);
        db.prepare('UPDATE AudioDramas SET seriesId = ? WHERE id = ?').run(seriesId, id);
      }
    });
    update();
    for (const oldFile of oldFiles) {
      void removeStoredFile(oldFile).catch((cleanupError) => console.error(`Unable to remove replaced drama file: ${cleanupError.message}`));
    }
    const drama = withCreator(db.prepare(`${dramaSelect} WHERE d.id = ?`).get(id), true);
    res.json({ drama });
  } catch (error) {
    void removeUploadedFiles(req.files);
    next(error);
  }
});

router.delete('/:id', authenticate, requireRole('creator'), async (req, res, next) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(404).json({ message: 'Audio drama not found' });
    const db = getDatabase();
    const drama = db.prepare('SELECT audioUrl, coverImage FROM AudioDramas WHERE id = ? AND creatorId = ?')
      .get(id, Number(req.user.id));
    if (!drama) return res.status(404).json({ message: 'Audio drama not found' });
    db.prepare('DELETE FROM AudioDramas WHERE id = ?').run(id);
    for (const media of [drama.audioUrl, drama.coverImage]) {
      if (media) {
        try { await removeStoredFile(media); }
        catch (error) { console.error(`Unable to remove deleted drama file: ${error.message}`); }
      }
    }
    res.status(204).end();
  } catch (error) { next(error); }
});

router.post('/:id/play', authenticate, requireRole('listener'), (req, res, next) => {
  try {
    const id = asId(req.params.id);
    const db = getDatabase();
    const drama = id && db.prepare("SELECT id FROM AudioDramas WHERE id = ? AND status = 'published'").get(id);
    if (!drama) return res.status(404).json({ message: 'Audio drama not found' });
    db.prepare('UPDATE AudioDramas SET totalPlays = totalPlays + 1 WHERE id = ?').run(id);
    res.json({ ok: true });
  } catch (error) { next(error); }
});

router.patch('/:id/progress', authenticate, requireRole('listener'), (req, res, next) => {
  try {
    const id = asId(req.params.id);
    const db = getDatabase();
    const drama = id && db.prepare("SELECT id FROM AudioDramas WHERE id = ? AND status = 'published'").get(id);
    if (!drama) return res.status(404).json({ message: 'Audio drama not found' });
    const currentPosition = Number(req.body.currentPosition);
    if (!Number.isFinite(currentPosition) || currentPosition < 0) return res.status(400).json({ message: 'Playback position must be a non-negative number' });
    const now = timestamp();
    db.prepare(`
      INSERT INTO ListeningHistory (userId, audioDramaId, currentPosition, completed, lastPlayedAt, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(userId, audioDramaId) DO UPDATE SET currentPosition = excluded.currentPosition,
        completed = excluded.completed, lastPlayedAt = excluded.lastPlayedAt, updatedAt = excluded.updatedAt
    `).run(Number(req.user.id), id, currentPosition, req.body.completed ? 1 : 0, now, now, now);
    res.json({ ok: true });
  } catch (error) { next(error); }
});

router.get('/:id/comments', (req, res, next) => {
  try {
    const id = asId(req.params.id);
    const db = getDatabase();
    const drama = id && db.prepare('SELECT id, creatorId, status FROM AudioDramas WHERE id = ?').get(id);
    if (!drama || (drama.status !== 'published' && (!req.user || String(drama.creatorId) !== String(req.user.id)))) {
      return res.status(404).json({ message: 'Audio drama not found' });
    }
    const comments = db.prepare(`
      SELECT c.*, u.name, u.username, u.profilePicture
      FROM Comments c JOIN Users u ON u.id = c.userId
      WHERE c.audioDramaId = ? ORDER BY c.createdAt DESC LIMIT 100
    `).all(id).map((row) => {
      const comment = commentFromRow(row);
      comment.userId = { id: String(row.userId), _id: String(row.userId), name: row.name, username: row.username, profilePicture: row.profilePicture };
      return comment;
    });
    res.json({ comments });
  } catch (error) { next(error); }
});

router.post('/:id/comments', authenticate, requireRole('listener'), (req, res, next) => {
  try {
    const id = asId(req.params.id);
    const text = String(req.body.text || '').trim();
    if (!text || text.length > 2000) return res.status(400).json({ message: 'Comment must be between 1 and 2000 characters' });
    const db = getDatabase();
    const drama = id && db.prepare("SELECT id, title, creatorId FROM AudioDramas WHERE id = ? AND status = 'published'").get(id);
    if (!drama) return res.status(404).json({ message: 'Audio drama not found' });
    const now = timestamp();
    const result = db.prepare(`
      INSERT INTO Comments (userId, audioDramaId, text, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)
    `).run(Number(req.user.id), id, text, now, now);
    if (String(drama.creatorId) !== String(req.user.id)) {
      createNotification({
        recipientId: drama.creatorId, senderId: Number(req.user.id), type: 'comment',
        audioDramaId: id, message: `commented on ${drama.title}`
      });
    }
    const row = db.prepare(`
      SELECT c.*, u.name, u.username, u.profilePicture
      FROM Comments c JOIN Users u ON u.id = c.userId WHERE c.id = ?
    `).get(result.lastInsertRowid);
    const comment = commentFromRow(row);
    comment.userId = { id: String(row.userId), _id: String(row.userId), name: row.name, username: row.username, profilePicture: row.profilePicture };
    res.status(201).json({ comment });
  } catch (error) { next(error); }
});

router.post('/:id/like', authenticate, requireRole('listener'), (req, res, next) => {
  try {
    const id = asId(req.params.id);
    const db = getDatabase();
    const drama = id && db.prepare("SELECT id, title, creatorId FROM AudioDramas WHERE id = ? AND status = 'published'").get(id);
    if (!drama) return res.status(404).json({ message: 'Audio drama not found' });
    const existing = db.prepare('SELECT id FROM Likes WHERE userId = ? AND audioDramaId = ?').get(Number(req.user.id), id);
    if (existing) {
      db.prepare('DELETE FROM Likes WHERE id = ?').run(existing.id);
      return res.json({ liked: false, likes: db.prepare('SELECT COUNT(*) AS count FROM Likes WHERE audioDramaId = ?').get(id).count });
    }
    db.prepare('INSERT INTO Likes (userId, audioDramaId, createdAt) VALUES (?, ?, ?)').run(Number(req.user.id), id, timestamp());
    if (String(drama.creatorId) !== String(req.user.id)) {
      createNotification({
        recipientId: drama.creatorId, senderId: Number(req.user.id), type: 'like',
        audioDramaId: id, message: `liked ${drama.title}`
      });
    }
    res.json({ liked: true, likes: db.prepare('SELECT COUNT(*) AS count FROM Likes WHERE audioDramaId = ?').get(id).count });
  } catch (error) { next(error); }
});

router.patch('/comments/:commentId', authenticate, requireRole('listener'), (req, res, next) => {
  try {
    const id = asId(req.params.commentId);
    const text = String(req.body.text || '').trim();
    if (!text || text.length > 2000) return res.status(400).json({ message: 'Comment must be between 1 and 2000 characters' });
    const db = getDatabase();
    const result = id && db.prepare('UPDATE Comments SET text = ?, updatedAt = ? WHERE id = ? AND userId = ?')
      .run(text, timestamp(), id, Number(req.user.id));
    if (!result?.changes) return res.status(404).json({ message: 'Comment not found' });
    const row = db.prepare(`
      SELECT c.*, u.name, u.username, u.profilePicture
      FROM Comments c JOIN Users u ON u.id = c.userId WHERE c.id = ?
    `).get(id);
    const comment = commentFromRow(row);
    comment.userId = { id: String(row.userId), _id: String(row.userId), name: row.name, username: row.username, profilePicture: row.profilePicture };
    res.json({ comment });
  } catch (error) { next(error); }
});

router.delete('/comments/:commentId', authenticate, requireRole('listener'), (req, res, next) => {
  try {
    const id = asId(req.params.commentId);
    const result = id && getDatabase().prepare('DELETE FROM Comments WHERE id = ? AND userId = ?').run(id, Number(req.user.id));
    if (!result?.changes) return res.status(404).json({ message: 'Comment not found' });
    res.status(204).end();
  } catch (error) { next(error); }
});

router.get('/creator/:creatorId', (req, res, next) => {
  try {
    const creatorId = asId(req.params.creatorId);
    if (!creatorId) return res.status(404).json({ message: 'Creator not found' });
    const db = getDatabase();
    const creator = userFromRow(db.prepare("SELECT * FROM Users WHERE id = ? AND role = 'creator'").get(creatorId));
    if (!creator) return res.status(404).json({ message: 'Creator not found' });
    const rows = db.prepare(`${dramaSelect} WHERE d.creatorId = ? AND d.status = 'published' ORDER BY d.createdAt DESC`)
      .all(creatorId);
    res.json({
      creator: { name: creator.name, username: creator.username, bio: creator.bio, profilePicture: creator.profilePicture },
      dramas: rows.map((row) => withCreator(row))
    });
  } catch (error) { next(error); }
});

export default router;
