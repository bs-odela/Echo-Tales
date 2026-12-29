import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { uploadDirectory, removeStoredFile } from '../services/localStorage.js';

const audioDirectory = path.join(uploadDirectory, 'audio');
const imageDirectory = path.join(uploadDirectory, 'images');
const audioExtensions = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.aac']);
const imageExtensions = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif']);
const allowedAudioMimes = new Set(['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/mp4', 'audio/aac', 'audio/ogg', 'application/ogg']);
const allowedImageMimes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);
fs.mkdirSync(audioDirectory, { recursive: true });
fs.mkdirSync(imageDirectory, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination(req, file, callback) {
      callback(null, file.fieldname === 'audio' ? audioDirectory : imageDirectory);
    },
    filename(_req, file, callback) {
      callback(null, `${randomUUID()}${path.extname(file.originalname).toLowerCase()}`);
    }
  }),
  limits: { fileSize: 50 * 1024 * 1024, files: 2 },
  fileFilter(_req, file, callback) {
    const extension = path.extname(file.originalname).toLowerCase();
    const validAudio = file.fieldname === 'audio' && audioExtensions.has(extension) && allowedAudioMimes.has(file.mimetype);
    const validImage = file.fieldname === 'cover' && imageExtensions.has(extension) && allowedImageMimes.has(file.mimetype);
    if (validAudio || validImage) callback(null, true);
    else callback(new Error('Upload an MP3, WAV, or supported audio file and a valid image cover'));
  }
});

function readHeader(filePath, length = 16) {
  const descriptor = fs.openSync(filePath, 'r');
  try {
    const header = Buffer.alloc(length);
    const bytesRead = fs.readSync(descriptor, header, 0, length, 0);
    return header.subarray(0, bytesRead);
  } finally {
    fs.closeSync(descriptor);
  }
}

function hasAudioSignature(header, mimetype, filename) {
  const extension = path.extname(filename).toLowerCase();
  if (extension === '.wav' || mimetype === 'audio/wav' || mimetype === 'audio/x-wav') {
    return header.length >= 12 && header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WAVE';
  }
  if (extension === '.ogg' || mimetype === 'audio/ogg' || mimetype === 'application/ogg') return header.toString('ascii', 0, 4) === 'OggS';
  if (extension === '.m4a' || mimetype === 'audio/mp4') return header.length >= 12 && header.toString('ascii', 4, 8) === 'ftyp';
  if (extension === '.aac' || mimetype === 'audio/aac') return header.length >= 2 && header[0] === 0xff && (header[1] & 0xf6) === 0xf0;
  return (header.length >= 3 && header.toString('ascii', 0, 3) === 'ID3')
    || (header.length >= 2 && header[0] === 0xff && (header[1] & 0xe0) === 0xe0);
}

function hasImageSignature(header) {
  if (header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return true;
  if (header.length >= 8 && header.toString('hex', 0, 8) === '89504e470d0a1a0a') return true;
  if (header.length >= 12 && header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP') return true;
  if (header.length >= 6 && ['GIF87a', 'GIF89a'].includes(header.toString('ascii', 0, 6))) return true;
  return header.length >= 12 && header.toString('ascii', 4, 8) === 'ftyp'
    && ['avif', 'avis'].includes(header.toString('ascii', 8, 12));
}

export async function removeUploadedFiles(files) {
  const paths = Object.values(files || {}).flat().map((file) => file.path).filter(Boolean);
  for (const filePath of paths) {
    try {
      await removeStoredFile(filePath);
    } catch (error) {
      console.error(`Unable to remove rejected upload ${path.basename(filePath)}:`, error.message);
    }
  }
}

export function dramaFiles(req, res, next) {
  upload.fields([{ name: 'audio', maxCount: 1 }, { name: 'cover', maxCount: 1 }])(req, res, async (error) => {
    if (error) {
      await removeUploadedFiles(req.files);
      return next(error);
    }
    const audio = req.files?.audio?.[0];
    const cover = req.files?.cover?.[0];
    if (audio && !hasAudioSignature(readHeader(audio.path), audio.mimetype, audio.originalname)) {
      await removeUploadedFiles(req.files);
      return res.status(400).json({ message: 'Audio file content does not match a supported MP3, WAV, M4A, OGG, or AAC file' });
    }
    if (cover && (cover.size > 5 * 1024 * 1024 || !hasImageSignature(readHeader(cover.path)))) {
      await removeUploadedFiles(req.files);
      return res.status(400).json({ message: 'Cover must be a valid JPEG, PNG, WEBP, GIF, or AVIF image no larger than 5 MB' });
    }
    next();
  });
}
