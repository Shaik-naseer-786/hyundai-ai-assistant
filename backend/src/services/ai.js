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

/**
 * Turn a provider failure into an error the UI can explain (never a raw stack or JSON blob).
 * code: SERVER_QUOTA (shared demo key is out of quota), USER_QUOTA (the user's own key is),
 *       BAD_KEY, AI_UNAVAILABLE.
 */
export const isQuotaError = (e) => e?.status === 429 || !!e?.daily;

// both = the user's own key AND the shared default key were both tried and both are out of quota.
export function friendlyAiError(e, ai, { both = false } = {}) {
  const own = ai?.source === 'user';
  const make = (status, code, message) => Object.assign(new Error(message), { status, code, expose: true });
  if (e?.expose) return e;
  if (isQuotaError(e) && both) {
    return make(429, 'ALL_QUOTA', 'Both your API key and the shared demo key have used up their quota. Please wait for the quota to reset, or upgrade your API plan.');
  }
  if (isQuotaError(e)) {
    return own
      ? make(429, 'USER_QUOTA', 'Your API key has reached its quota. Wait a little, or use a different key in Settings.')
      : make(429, 'SERVER_QUOTA', 'The shared demo key has reached its free quota. Please add your own API key to continue.');
  }
  if ([400, 401, 403].includes(e?.status) && /api key|permission|credential|unauthor/i.test(e.message || '')) {
    return own
      ? make(400, 'BAD_KEY', 'Your API key was rejected by the provider. Check it in Settings.')
      : make(503, 'SERVER_QUOTA', 'The shared demo key is not working right now. Please add your own API key to continue.');
  }
  if (e?.status >= 500 && e?.status <= 599) {
    return make(503, 'AI_UNAVAILABLE', 'The AI service is busy right now (high demand on the provider side). Please try again in a few seconds.');
  }
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError' || /fetch failed|ECONN|ENOTFOUND|network/i.test(e?.message || '')) {
    return make(503, 'AI_UNAVAILABLE', 'The AI service did not respond in time. Please try again in a moment.');
  }
  return e;
}
