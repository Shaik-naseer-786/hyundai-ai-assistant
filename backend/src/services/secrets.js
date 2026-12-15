import crypto from 'crypto';
import { config } from '../config.js';

// API keys are stored encrypted (AES-256-GCM). The encryption key comes from ENCRYPTION_KEY,
// falling back to JWT_SECRET so existing setups keep working.
const secret = process.env.ENCRYPTION_KEY || config.jwtSecret;
if (config.isProd && (!process.env.ENCRYPTION_KEY && config.jwtSecret === 'dev-only-secret-change-me')) {
  throw new Error('Set ENCRYPTION_KEY (or a strong JWT_SECRET) in production.');
}
const key = crypto.scryptSync(secret, 'hyundai-ai-assistant:user-keys', 32);

export function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), enc].map((b) => b.toString('base64')).join('.');
}

export function decrypt(payload) {
  const [iv, tag, enc] = payload.split('.').map((p) => Buffer.from(p, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
}

/** Only ever show the tail of a key, never the key itself. */
export const maskKey = (k) => (k ? `••••${k.slice(-4)}` : '');
