import { AppConfig } from '@/types';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'crypto';

const PROJECT_ROOT = process.env.DATA_DIR
  ? process.env.DATA_DIR
  : join(process.cwd(), '..', 'data');
const CONFIG_PATH = join(PROJECT_ROOT, '.llm-wiki-config.json');

const ENCRYPTION_KEY = deriveKey();

function deriveKey(): Buffer {
  const salt = 'llm-wiki-salt-v1';
  return scryptSync(salt, salt, 32);
}

function encrypt(text: string): string {
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-256-gcm', ENCRYPTION_KEY, iv);
  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag();
  return iv.toString('hex') + ':' + authTag.toString('hex') + ':' + encrypted;
}

function decrypt(encryptedText: string): string {
  const parts = encryptedText.split(':');
  if (parts.length !== 3) return encryptedText;
  const iv = Buffer.from(parts[0], 'hex');
  const authTag = Buffer.from(parts[1], 'hex');
  const encrypted = parts[2];
  const decipher = createDecipheriv('aes-256-gcm', ENCRYPTION_KEY, iv);
  decipher.setAuthTag(authTag);
  let decrypted = decipher.update(encrypted, 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  return decrypted;
}

export function loadConfig(): AppConfig | null {
  if (!existsSync(CONFIG_PATH)) return null;
  try {
    const raw = readFileSync(CONFIG_PATH, 'utf-8');
    const config: AppConfig = JSON.parse(raw);
    if (config.llm?.apiKey) {
      config.llm.apiKey = decrypt(config.llm.apiKey);
    }
    return config;
  } catch {
    return null;
  }
}

export function saveConfig(config: AppConfig): void {
  const toSave: AppConfig = {
    ...config,
    llm: {
      ...config.llm,
      apiKey: encrypt(config.llm.apiKey),
    },
  };
  writeFileSync(CONFIG_PATH, JSON.stringify(toSave, null, 2));
}

export function getProjectRoot(): string {
  return PROJECT_ROOT;
}
