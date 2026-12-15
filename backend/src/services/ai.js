import { config } from '../config.js';
import { query } from '../db.js';
import { decrypt } from './secrets.js';

const PROVIDERS = ['ollama', 'gemini', 'openai'];

/** AI settings taken from backend/.env (the server-wide default). */
export const serverAI = () => ({
  source: 'server',
  provider: config.provider,
  embedProvider: config.embedProvider,
  geminiKey: config.geminiKey,
  openaiKey: config.openaiKey,
  ollamaUrl: config.ollamaUrl,
  chatModel: config.chatModel,
  embedModel: config.embedModel,
});

/** Human-readable problem with an AI setup, or '' when it is usable. */
export function problemOf(ai) {
  for (const [role, p] of [['chat', ai.provider], ['embedding', ai.embedProvider]]) {
    if (!PROVIDERS.includes(p)) return `Unknown ${role} provider "${p}".`;
    const key = { gemini: ai.geminiKey, openai: ai.openaiKey, ollama: 'none-needed' }[p];
    if (!key) return `No API key for ${p}. Open Settings and add your ${p === 'gemini' ? 'Gemini' : 'OpenAI'} API key.`;
  }
  return '';
}

/** The user's own saved key wins; otherwise fall back to the server's .env configuration. */
export async function resolveAI(userId) {
  const { rows } = await query('SELECT provider, api_key_enc, chat_model FROM user_settings WHERE user_id = $1', [userId]);
  const row = rows[0];
  const base = serverAI();
  if (!row?.api_key_enc) return base;
  const apiKey = decrypt(row.api_key_enc);
  return {
    ...base,
    source: 'user',
    provider: row.provider,
    embedProvider: row.provider,
    geminiKey: row.provider === 'gemini' ? apiKey : '',
    openaiKey: row.provider === 'openai' ? apiKey : '',
    chatModel: row.chat_model || '',
    embedModel: '',
  };
}
