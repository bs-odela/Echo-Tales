import { getDatabase } from '../config/db.js';
import { notificationFromRow } from '../models/index.js';

let socketServer;

export function setSocketServer(io) {
  socketServer = io;
}

export function disconnectUserSockets(userId) {
  socketServer?.in(`user:${userId}`).disconnectSockets(true);
}

export function createNotification(notificationData) {
  const db = getDatabase();
  const now = new Date().toISOString();
  const result = db.prepare(`
    INSERT INTO Notifications (recipientId, senderId, type, audioDramaId, message, createdAt)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    Number(notificationData.recipientId),
    Number(notificationData.senderId),
    notificationData.type,
    Number(notificationData.audioDramaId),
    notificationData.message.slice(0, 240),
    now
  );
  const row = db.prepare(`
    SELECT n.*, sender.name AS senderName, sender.username AS senderUsername,
           sender.profilePicture AS senderPicture, d.title AS dramaTitle, d.coverImage AS dramaCover
    FROM Notifications n
    JOIN Users sender ON sender.id = n.senderId
    JOIN AudioDramas d ON d.id = n.audioDramaId
    WHERE n.id = ?
  `).get(result.lastInsertRowid);
  const notification = notificationFromRow(row);
  notification.senderId = {
    id: String(row.senderId), _id: String(row.senderId), name: row.senderName,
    username: row.senderUsername, profilePicture: row.senderPicture
  };
  notification.audioDramaId = {
    id: String(row.audioDramaId), _id: String(row.audioDramaId), title: row.dramaTitle, coverImage: row.dramaCover
  };
  socketServer?.to(`user:${notificationData.recipientId}`).emit('notification', notification);
  return notification;
}
