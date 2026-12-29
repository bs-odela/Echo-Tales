import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const serverDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let database;
let activePath;

const schema = `
  CREATE TABLE IF NOT EXISTS Users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL CHECK(length(name) <= 80),
    username TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK(length(username) BETWEEN 3 AND 30),
    email TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK(length(email) <= 254),
    passwordHash TEXT NOT NULL,
    passwordResetTokenHash TEXT,
    passwordResetExpiresAt TEXT,
    tokenVersion INTEGER NOT NULL DEFAULT 0,
    role TEXT NOT NULL CHECK(role IN ('creator', 'listener')),
    profilePicture TEXT NOT NULL DEFAULT '',
    bio TEXT NOT NULL DEFAULT '',
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS Users_reset_token_idx ON Users(passwordResetTokenHash);

  CREATE TABLE IF NOT EXISTS Series (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    creatorId INTEGER NOT NULL REFERENCES Users(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK(length(name) <= 120),
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL,
    UNIQUE(creatorId, name)
  );

  CREATE TABLE IF NOT EXISTS AudioDramas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 120),
    shortDescription TEXT NOT NULL CHECK(length(shortDescription) BETWEEN 1 AND 240),
    description TEXT NOT NULL DEFAULT '',
    creatorId INTEGER NOT NULL REFERENCES Users(id) ON DELETE CASCADE,
    coverImage TEXT NOT NULL DEFAULT '',
    audioUrl TEXT NOT NULL,
    audioMimeType TEXT NOT NULL,
    audioSize INTEGER NOT NULL DEFAULT 0,
    coverSize INTEGER NOT NULL DEFAULT 0,
    genre TEXT NOT NULL,
    tags TEXT NOT NULL DEFAULT '[]',
    language TEXT NOT NULL DEFAULT 'English',
    duration REAL NOT NULL DEFAULT 0 CHECK(duration >= 0),
    seriesId INTEGER REFERENCES Series(id) ON DELETE SET NULL,
    episodeNumber INTEGER CHECK(episodeNumber IS NULL OR episodeNumber >= 1),
    cast TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'published', 'unpublished')),
    totalPlays INTEGER NOT NULL DEFAULT 0 CHECK(totalPlays >= 0),
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS AudioDramas_creator_idx ON AudioDramas(creatorId, updatedAt DESC);
  CREATE INDEX IF NOT EXISTS AudioDramas_discovery_idx ON AudioDramas(status, createdAt DESC);
  CREATE INDEX IF NOT EXISTS AudioDramas_genre_language_idx ON AudioDramas(genre, language);
  CREATE INDEX IF NOT EXISTS AudioDramas_series_episode_idx ON AudioDramas(seriesId, episodeNumber);

  CREATE TABLE IF NOT EXISTS Episodes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    seriesId INTEGER NOT NULL REFERENCES Series(id) ON DELETE CASCADE,
    audioDramaId INTEGER NOT NULL UNIQUE REFERENCES AudioDramas(id) ON DELETE CASCADE,
    episodeNumber INTEGER NOT NULL CHECK(episodeNumber >= 1),
    createdAt TEXT NOT NULL,
    UNIQUE(seriesId, episodeNumber)
  );

  CREATE TABLE IF NOT EXISTS Likes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL REFERENCES Users(id) ON DELETE CASCADE,
    audioDramaId INTEGER NOT NULL REFERENCES AudioDramas(id) ON DELETE CASCADE,
    createdAt TEXT NOT NULL,
    UNIQUE(userId, audioDramaId)
  );
  CREATE INDEX IF NOT EXISTS Likes_drama_idx ON Likes(audioDramaId);

  CREATE TABLE IF NOT EXISTS Comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL REFERENCES Users(id) ON DELETE CASCADE,
    audioDramaId INTEGER NOT NULL REFERENCES AudioDramas(id) ON DELETE CASCADE,
    text TEXT NOT NULL CHECK(length(text) BETWEEN 1 AND 2000),
    parentCommentId INTEGER REFERENCES Comments(id) ON DELETE SET NULL,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS Comments_drama_created_idx ON Comments(audioDramaId, createdAt DESC);

  CREATE TABLE IF NOT EXISTS Notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    recipientId INTEGER NOT NULL REFERENCES Users(id) ON DELETE CASCADE,
    senderId INTEGER NOT NULL REFERENCES Users(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK(type IN ('like', 'comment')),
    audioDramaId INTEGER NOT NULL REFERENCES AudioDramas(id) ON DELETE CASCADE,
    message TEXT NOT NULL CHECK(length(message) <= 240),
    isRead INTEGER NOT NULL DEFAULT 0 CHECK(isRead IN (0, 1)),
    createdAt TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS Notifications_recipient_idx ON Notifications(recipientId, isRead, createdAt DESC);

  CREATE TABLE IF NOT EXISTS ListeningHistory (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL REFERENCES Users(id) ON DELETE CASCADE,
    audioDramaId INTEGER NOT NULL REFERENCES AudioDramas(id) ON DELETE CASCADE,
    currentPosition REAL NOT NULL DEFAULT 0 CHECK(currentPosition >= 0),
    completed INTEGER NOT NULL DEFAULT 0 CHECK(completed IN (0, 1)),
    lastPlayedAt TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL,
    UNIQUE(userId, audioDramaId)
  );
  CREATE INDEX IF NOT EXISTS ListeningHistory_user_idx ON ListeningHistory(userId, lastPlayedAt DESC);
`;

export function initializeDatabase() {
  if (database?.open) return database;
  const configuredPath = process.env.SQLITE_PATH?.trim();
  activePath = configuredPath
    ? path.resolve(configuredPath)
    : path.join(serverDirectory, 'data', 'echotales.db');
  fs.mkdirSync(path.dirname(activePath), { recursive: true });
  database = new Database(activePath);
  database.pragma('foreign_keys = ON');
  database.pragma('journal_mode = WAL');
  database.pragma('busy_timeout = 5000');
  database.exec(schema);
  return database;
}

export function getDatabase() {
  if (!database?.open) throw new Error('SQLite database has not been initialized');
  return database;
}

export function getDatabasePath() {
  return activePath;
}

export function closeDatabase() {
  if (database?.open) database.close();
  database = undefined;
}
