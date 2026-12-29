import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { Writable } from 'node:stream';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { SMTPServer } from 'smtp-server';
import { io as connectSocket } from 'socket.io-client';
import { closeDatabase, getDatabase, getDatabasePath, initializeDatabase } from '../src/config/db.js';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-only-jwt-secret-that-is-long-enough-for-server';
process.env.JWT_EXPIRES_IN = '15m';
process.env.CLIENT_URL = 'http://localhost:5173';

let tempDirectory;
let smtp;
let smtpPort;
let capturedEmails = [];
let app;
let httpServer;
let io;
let creator;
let listener;
let otherCreator;
let dramaId;
let secondEpisodeId;
let listenerSocket;
let creatorSocket;
let database;
const sockets = [];

function registerUser(details) {
  return request(app).post('/api/auth/register').send(details);
}

function authenticated(method, route, token) {
  return request(app)[method](route).set('Authorization', `Bearer ${token}`);
}

function waitForSocketEvent(socket, event, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for Socket.IO ${event}`)), timeout);
    socket.once(event, (value) => {
      clearTimeout(timer);
      resolve(value);
    });
  });
}

function decodeQuotedPrintable(value) {
  return value.replace(/=\r?\n/g, '').replace(/=([a-f0-9]{2})/gi, (_match, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
}

function mp3Fixture() {
  return Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01]);
}

function wavFixture() {
  return Buffer.from('524946460400000057415645', 'hex');
}

function pngFixture() {
  return Buffer.from('89504e470d0a1a0a0000000d', 'hex');
}

before(async () => {
  tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'echotales-sqlite-test-'));
  process.env.SQLITE_PATH = path.join(tempDirectory, 'echotales.db');
  process.env.UPLOADS_DIR = path.join(tempDirectory, 'uploads');
  database = initializeDatabase();

  const emailServer = new SMTPServer({
    authOptional: true,
    disabledCommands: ['STARTTLS'],
    onAuth(_auth, _session, callback) {
      callback(null, { user: 'test-account' });
    },
    onData(stream, _session, callback) {
      let raw = '';
      stream.on('data', (chunk) => { raw += chunk.toString(); });
      stream.on('end', () => {
        capturedEmails.push(raw);
        callback(null, 'Message accepted');
      });
    }
  });
  smtp = emailServer;
  await new Promise((resolve, reject) => {
    smtp.once('error', reject);
    smtp.listen(0, '127.0.0.1', () => {
      smtp.removeListener('error', reject);
      resolve();
    });
  });
  smtpPort = smtp.server.address().port;
  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = String(smtpPort);
  process.env.SMTP_SECURE = 'false';
  process.env.SMTP_USER = 'test-user';
  process.env.SMTP_PASS = 'test-password';
  process.env.EMAIL_FROM = 'EchoTales Tests <reset@example.test>';

  ({ app, httpServer, io } = await import('../src/server.js'));
  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(0, '127.0.0.1', resolve);
  });
});

after(async () => {
  for (const socket of sockets) socket.disconnect();
  if (io) await new Promise((resolve) => io.close(resolve));
  if (smtp?.server?.listening) await new Promise((resolve) => smtp.close(resolve));
  closeDatabase();
  if (tempDirectory) await fs.rm(tempDirectory, { recursive: true, force: true });
});

test('SQLite creates all required tables, indexes, and foreign keys on disk', () => {
  assert.equal(getDatabasePath(), path.join(tempDirectory, 'echotales.db'));
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name);
  for (const table of ['Users', 'AudioDramas', 'Likes', 'Comments', 'Notifications', 'ListeningHistory', 'Series', 'Episodes']) {
    assert.ok(tables.includes(table), `missing table ${table}`);
  }
  assert.equal(database.pragma('foreign_keys', { simple: true }), 1);
  assert.equal(database.prepare('PRAGMA quick_check').get().quick_check, 'ok');
});

test('registration, login, profile editing, and role authorization work', async () => {
  await registerUser({
    name: 'Invalid Role', username: 'badrole', email: 'badrole@example.test',
    password: 'a-secure-password', role: 'admin'
  }).expect(400);

  const creatorResponse = await registerUser({
    name: 'Creator One', username: 'creator_one', email: 'creator@example.test',
    password: 'creator-pass-123', role: 'creator'
  }).expect(201);
  creator = creatorResponse.body;
  assert.ok(creator.token);
  assert.equal(creator.user.role, 'creator');
  assert.equal(await bcrypt.compare('creator-pass-123', getDatabase().prepare('SELECT passwordHash FROM Users WHERE id = ?').get(Number(creator.user.id)).passwordHash), true);

  const listenerResponse = await registerUser({
    name: 'Listener One', username: 'listener_one', email: 'listener@example.test',
    password: 'listener-pass-123', role: 'listener'
  }).expect(201);
  listener = listenerResponse.body;
  assert.equal(listener.user.role, 'listener');
  const otherResponse = await registerUser({
    name: 'Creator Two', username: 'creator_two', email: 'creator2@example.test',
    password: 'creator-pass-456', role: 'creator'
  }).expect(201);
  otherCreator = otherResponse.body;

  await registerUser({
    name: 'Duplicate User', username: 'creator_one', email: 'duplicate@example.test',
    password: 'another-password', role: 'listener'
  }).expect(409);

  await request(app).post('/api/auth/login').send({
    credential: 'LISTENER_ONE', password: 'listener-pass-123'
  }).expect(200);
  await request(app).post('/api/auth/login').send({
    credential: 'listener@example.test', password: 'not-the-password'
  }).expect(401);

  await authenticated('get', '/api/dramas/mine', listener.token).expect(403);
  await authenticated('get', '/api/users/me/library', creator.token).expect(403);
  await authenticated('post', '/api/dramas', listener.token).expect(403);
  await authenticated('post', '/api/dramas/not-an-id/like', creator.token).expect(403);

  const profile = await authenticated('patch', '/api/users/me', listener.token)
    .send({ name: 'Updated Listener', role: 'creator', bio: 'A listener bio' }).expect(200);
  assert.equal(profile.body.user.role, 'listener');
  assert.equal(profile.body.user.name, 'Updated Listener');
  assert.equal((await authenticated('get', '/api/users/me', listener.token).expect(200)).body.user.bio, 'A listener bio');
});

test('local audio and image uploads, streaming, series, search, likes, comments, and progress work', async () => {
  const uploadResponse = await authenticated('post', '/api/dramas', creator.token)
    .field('title', 'The Blue Door')
    .field('shortDescription', 'A mystery beyond the threshold')
    .field('description', 'An audio mystery about a hidden doorway.')
    .field('genre', 'Mystery')
    .field('tags', 'blue, mystery')
    .field('language', 'English')
    .field('seriesId', 'The Blue Door')
    .field('episodeNumber', '1')
    .field('duration', '123')
    .field('status', 'published')
    .attach('audio', mp3Fixture(), { filename: 'blue-door.mp3', contentType: 'audio/mpeg' })
    .attach('cover', pngFixture(), { filename: 'cover.png', contentType: 'image/png' });
  assert.equal(uploadResponse.status, 201, JSON.stringify(uploadResponse.body));
  dramaId = uploadResponse.body.drama._id;
  assert.equal(uploadResponse.body.drama.audioUrl.startsWith('/uploads/audio/'), true);
  assert.equal(uploadResponse.body.drama.coverImage.startsWith('/uploads/images/'), true);
  assert.equal(uploadResponse.body.drama.duration, 123);
  assert.equal(await fs.stat(path.join(process.env.UPLOADS_DIR, 'audio', path.basename(uploadResponse.body.drama.audioUrl))).then(() => true), true);

  const stream = await request(app).get(uploadResponse.body.drama.audioUrl).set('Range', 'bytes=0-2').expect(206);
  assert.deepEqual(stream.body, mp3Fixture().subarray(0, 3));

  await authenticated('post', '/api/dramas', creator.token)
    .field('title', 'Spoofed file')
    .field('shortDescription', 'Invalid audio body')
    .field('genre', 'Mystery')
    .field('status', 'published')
    .attach('audio', Buffer.from('not audio'), { filename: 'spoofed.mp3', contentType: 'audio/mpeg' })
    .expect(400);

  const secondEpisode = await authenticated('post', '/api/dramas', creator.token)
    .field('title', 'The Blue Door: Beyond')
    .field('shortDescription', 'The mystery continues')
    .field('genre', 'Mystery')
    .field('seriesId', 'The Blue Door')
    .field('episodeNumber', '2')
    .field('status', 'published')
    .attach('audio', wavFixture(), { filename: 'blue-door-2.wav', contentType: 'audio/wav' });
  assert.equal(secondEpisode.status, 201, JSON.stringify(secondEpisode.body));
  secondEpisodeId = secondEpisode.body.drama._id;

  const listing = await request(app).get('/api/dramas?q=Blue&genre=Mystery&sort=latest').expect(200);
  assert.equal(listing.body.dramas.length, 2);
  assert.equal((await request(app).get(`/api/dramas/${dramaId}`).expect(200)).body.episodes.length, 2);
  assert.equal((await authenticated('get', '/api/dramas/mine', creator.token).expect(200)).body.dramas.length, 2);
  assert.equal((await authenticated('get', '/api/users/me/stats', creator.token).expect(200)).body.published, 2);
  assert.equal((await request(app).get(`/api/dramas/creator/${creator.user.id}`).expect(200)).body.dramas.length, 2);

  await authenticated('patch', `/api/dramas/${dramaId}`, otherCreator.token)
    .field('title', 'Unauthorized edit').expect(404);
  await authenticated('patch', `/api/dramas/${dramaId}`, creator.token)
    .field('title', 'The Blue Door: Revised').expect(200);

  creatorSocket = connectSocket(`http://127.0.0.1:${httpServer.address().port}`, {
    auth: { token: creator.token }, transports: ['websocket']
  });
  sockets.push(creatorSocket);
  await waitForSocketEvent(creatorSocket, 'connect');
  listenerSocket = connectSocket(`http://127.0.0.1:${httpServer.address().port}`, {
    auth: { token: listener.token }, transports: ['websocket']
  });
  sockets.push(listenerSocket);
  await waitForSocketEvent(listenerSocket, 'connect');

  const liveLike = waitForSocketEvent(creatorSocket, 'notification');
  const likeResponse = await authenticated('post', `/api/dramas/${dramaId}/like`, listener.token).expect(200);
  assert.equal(likeResponse.body.liked, true);
  assert.equal((await liveLike).type, 'like');
  assert.equal(getDatabase().prepare('SELECT COUNT(*) AS count FROM Likes WHERE userId = ? AND audioDramaId = ?').get(Number(listener.user.id), Number(dramaId)).count, 1);
  assert.equal(getDatabase().prepare("SELECT COUNT(*) AS count FROM Notifications WHERE recipientId = ? AND type = 'like'").get(Number(creator.user.id)).count, 1);
  await authenticated('post', `/api/dramas/${dramaId}/like`, listener.token).expect(200);

  const liveComment = waitForSocketEvent(creatorSocket, 'notification');
  const commentResponse = await authenticated('post', `/api/dramas/${dramaId}/comments`, listener.token)
    .send({ text: 'That ending stayed with me.' }).expect(201);
  assert.equal((await liveComment).type, 'comment');
  const commentId = commentResponse.body.comment._id;
  await authenticated('patch', `/api/dramas/comments/${commentId}`, otherCreator.token)
    .send({ text: 'Unauthorized edit' }).expect(403);
  const editResponse = await authenticated('patch', `/api/dramas/comments/${commentId}`, listener.token)
    .send({ text: 'An edited reaction.' }).expect(200);
  assert.equal(editResponse.body.comment.text, 'An edited reaction.');
  assert.equal((await request(app).get(`/api/dramas/${dramaId}/comments`).expect(200)).body.comments.length, 1);

  await authenticated('post', `/api/dramas/${dramaId}/play`, listener.token).send({}).expect(200);
  await authenticated('patch', `/api/dramas/${dramaId}/progress`, listener.token)
    .send({ currentPosition: 47, completed: false }).expect(200);
  const library = await authenticated('get', '/api/users/me/library', listener.token).expect(200);
  assert.equal(library.body.history[0].currentPosition, 47);
  assert.equal(library.body.liked.length, 0);

  const notifications = await authenticated('get', '/api/users/me/notifications', creator.token).expect(200);
  assert.equal(notifications.body.notifications.length, 2);
  assert.equal((await authenticated('get', '/api/users/me/notifications/unread-count', creator.token).expect(200)).body.count, 2);
  await authenticated('patch', '/api/users/me/notifications/read', creator.token).send({}).expect(200);
  assert.equal((await authenticated('get', '/api/users/me/notifications/unread-count', creator.token).expect(200)).body.count, 0);

  await authenticated('post', `/api/dramas/${dramaId}/like`, listener.token).expect(200);
  assert.equal((await authenticated('get', '/api/users/me/library', listener.token).expect(200)).body.liked.length, 1);
});

test('SQLite data and notifications persist after closing and reopening the database', async () => {
  assert.equal(database.open, true);
  closeDatabase();
  database = initializeDatabase();
  assert.equal(database.open, true);
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM Users').get().count, 3);
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM AudioDramas').get().count, 2);
  assert.equal(database.prepare('SELECT currentPosition FROM ListeningHistory WHERE userId = ? AND audioDramaId = ?')
    .get(Number(listener.user.id), Number(dramaId)).currentPosition, 47);
  assert.equal((await authenticated('get', '/api/users/me/notifications', creator.token).expect(200)).body.notifications.length, 3);
  assert.equal((await request(app).get('/api/health').expect(200)).body.database, 'sqlite');
});

test('draft audio is private and is available through the creator-scoped media URL', async () => {
  const response = await authenticated('post', '/api/dramas', creator.token)
    .field('title', 'Private Draft')
    .field('shortDescription', 'A draft for its creator')
    .field('genre', 'Drama')
    .attach('audio', mp3Fixture(), { filename: 'private-draft.mp3', contentType: 'audio/mpeg' })
    .expect(201);
  const signedUrl = response.body.drama.audioUrl;
  const publicUrl = signedUrl.split('?')[0];

  await request(app).get(publicUrl).expect(404);
  const privateStream = await request(app).get(signedUrl).expect(200);
  assert.deepEqual(privateStream.body, mp3Fixture());
  await authenticated('delete', `/api/dramas/${response.body.drama._id}`, creator.token).expect(204);
});

test('unpublish and delete enforce ownership and clean up local files', async () => {
  const media = getDatabase().prepare('SELECT audioUrl, coverImage FROM AudioDramas WHERE id = ?').get(Number(dramaId));
  await authenticated('patch', `/api/dramas/${dramaId}`, creator.token)
    .field('status', 'unpublished').expect(200);
  await request(app).get(`/api/dramas/${dramaId}`).expect(404);
  await authenticated('delete', `/api/dramas/${dramaId}`, otherCreator.token).expect(404);
  await authenticated('delete', `/api/dramas/${dramaId}`, creator.token).expect(204);
  assert.equal(getDatabase().prepare('SELECT COUNT(*) AS count FROM ListeningHistory WHERE audioDramaId = ?').get(Number(dramaId)).count, 0);
  assert.equal(getDatabase().prepare('SELECT COUNT(*) AS count FROM Notifications WHERE audioDramaId = ?').get(Number(dramaId)).count, 0);
  await assert.rejects(fs.access(path.join(process.env.UPLOADS_DIR, media.audioUrl.replace('/uploads/', ''))), { code: 'ENOENT' });
  await assert.rejects(fs.access(path.join(process.env.UPLOADS_DIR, media.coverImage.replace('/uploads/', ''))), { code: 'ENOENT' });
  await authenticated('delete', `/api/dramas/${secondEpisodeId}`, creator.token).expect(204);
});

test('SMTP password reset sends single-use links and revokes existing sessions', async () => {
  const oldToken = listener.token;
  const smtpHost = process.env.SMTP_HOST;
  process.env.SMTP_HOST = '';
  await request(app).post('/api/auth/forgot-password').send({ email: listener.user.email }).expect(503);
  process.env.SMTP_HOST = smtpHost;

  const expiredToken = 'a'.repeat(64);
  const expiredHash = (await import('node:crypto')).createHash('sha256').update(expiredToken).digest('hex');
  getDatabase().prepare('UPDATE Users SET passwordResetTokenHash = ?, passwordResetExpiresAt = ? WHERE id = ?')
    .run(expiredHash, new Date(Date.now() - 1000).toISOString(), Number(listener.user.id));
  await request(app).post('/api/auth/reset-password')
    .send({ token: expiredToken, password: 'listener-new-password' }).expect(400);

  const forgotResponse = await request(app).post('/api/auth/forgot-password')
    .send({ email: listener.user.email }).expect(200);
  assert.match(forgotResponse.body.message, /if an account exists/i);
  assert.equal(capturedEmails.length, 1);
  const resetToken = decodeQuotedPrintable(capturedEmails[0]).match(/[?&]token=([a-f0-9]{64})/i)?.[1];
  assert.ok(resetToken, 'reset URL token should be present in the SMTP message');

  const socketDisconnect = waitForSocketEvent(listenerSocket, 'disconnect');
  await request(app).post('/api/auth/reset-password')
    .send({ token: resetToken, password: 'listener-new-password' }).expect(200);
  assert.equal(await socketDisconnect, 'io server disconnect');
  await authenticated('get', '/api/users/me', oldToken).expect(401);
  await request(app).post('/api/auth/reset-password')
    .send({ token: resetToken, password: 'another-new-password' }).expect(400);
  await request(app).post('/api/auth/login')
    .send({ credential: listener.user.email, password: 'listener-new-password' }).expect(200);
});
