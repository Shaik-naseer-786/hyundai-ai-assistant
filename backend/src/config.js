import dotenv from 'dotenv';
dotenv.config();

export const config = {
  port: Number(process.env.PORT) || 5000,
  // e.g. postgresql://USER:PASSWORD@HOST/DBNAME?sslmode=require
  databaseUrl: process.env.DATABASE_URL || '',
  pgSsl: process.env.PGSSL === 'true',
  jwtSecret: process.env.JWT_SECRET || 'dev-only-secret-change-me',
  // Which AI backend answers chat: "ollama" (local, no key) | "gemini" | "openai"
  provider: (process.env.LLM_PROVIDER || 'gemini').toLowerCase(),
  // Which backend creates embeddings for retrieval. Defaults to the same as LLM_PROVIDER.
  embedProvider: (process.env.EMBED_PROVIDER || process.env.LLM_PROVIDER || 'gemini').toLowerCase(),
  geminiKey: process.env.GEMINI_API_KEY || '',
  openaiKey: process.env.OPENAI_API_KEY || '',
  ollamaUrl: (process.env.OLLAMA_URL || 'http://localhost:11434').replace(/\/$/, ''),
  chatModel: process.env.CHAT_MODEL || '',
  embedModel: process.env.EMBED_MODEL || '',
  topK: Number(process.env.TOP_K) || 8,
  uploadDir: process.env.UPLOAD_DIR || 'uploads',
  isProd: process.env.NODE_ENV === 'production',
};

const PROVIDERS = ['ollama', 'gemini', 'openai'];
const keyFor = (p) => ({ gemini: config.geminiKey, openai: config.openaiKey, ollama: 'none-needed' })[p];

/** Returns a human-readable problem, or '' when the configured providers are usable. */
export function providerProblem() {
  for (const [role, p] of [['LLM_PROVIDER', config.provider], ['EMBED_PROVIDER', config.embedProvider]]) {
    if (!PROVIDERS.includes(p)) return `${role}="${p}" is not valid. Use ollama, gemini or openai.`;
    if (!keyFor(p)) return `${role}=${p} but its API key is missing in backend/.env.`;
  }
  return '';
}
export const providerReady = () => !providerProblem();
