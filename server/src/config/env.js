import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const serverDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const projectDirectory = path.resolve(serverDirectory, '..');

export function loadEnvironment() {
  const files = [
    path.join(projectDirectory, '.env'),
    path.join(serverDirectory, '.env')
  ];
  const processEnvironmentKeys = new Set(
    Object.keys(process.env).filter((key) => process.env[key]?.trim())
  );
  const fileEnvironment = {};

  for (const filePath of files) {
    if (!fs.existsSync(filePath)) continue;
    const values = dotenv.parse(fs.readFileSync(filePath));
    for (const [key, value] of Object.entries(values)) {
      if (value.trim()) fileEnvironment[key] = value;
    }
  }

  for (const [key, value] of Object.entries(fileEnvironment)) {
    if (!processEnvironmentKeys.has(key)) process.env[key] = value;
  }
}
