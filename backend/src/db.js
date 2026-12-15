import pg from 'pg';
import { config } from './config.js';

let pool;

const ssl = () => (config.pgSsl ? { rejectUnauthorized: false } : undefined);

/** Create the target database if it does not exist yet (local convenience). */
async function ensureDatabase(url) {
  const u = new URL(url);
  const dbName = decodeURIComponent(u.pathname.slice(1)) || 'hyundai_ai';
  if (!/^[A-Za-z0-9_]+$/.test(dbName)) throw new Error('Database name may only contain letters, numbers and underscores.');
  u.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: u.toString(), ssl: ssl() });
  try {
    await admin.connect();
  } catch {
    // no access to the "postgres" maintenance DB (typical on hosted services): assume the DB already exists
    return;
  }
  try {
    const { rowCount } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
    if (!rowCount) {
      await admin.query(`CREATE DATABASE ${dbName}`);
      console.log(`Created database "${dbName}"`);
    }
  } finally {
    await admin.end();
  }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL DEFAULT '',
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS documents (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name          text NOT NULL,
  stored_name   text NOT NULL,
  vehicle_model text NOT NULL DEFAULT 'Unknown',
  pages         int  NOT NULL DEFAULT 0,
  chunk_count   int  NOT NULL DEFAULT 0,
  size          bigint NOT NULL DEFAULT 0,
  status        text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing','ready','failed')),
  error         text NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE documents ADD COLUMN IF NOT EXISTS file_data bytea;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS embed_id text;
CREATE INDEX IF NOT EXISTS documents_user_idx ON documents(user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS chunks (
  id            bigserial PRIMARY KEY,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  document_id   uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  vehicle_model text NOT NULL DEFAULT 'Unknown',
  page          int  NOT NULL DEFAULT 1,
  idx           int  NOT NULL DEFAULT 0,
  text          text NOT NULL,
  embedding     real[] NOT NULL
);
CREATE INDEX IF NOT EXISTS chunks_user_idx ON chunks(user_id);
CREATE INDEX IF NOT EXISTS chunks_doc_idx ON chunks(document_id);
CREATE TABLE IF NOT EXISTS messages (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN ('user','assistant')),
  content    text NOT NULL,
  sources    jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS user_settings (
  user_id     uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  provider    text NOT NULL CHECK (provider IN ('gemini','openai')),
  api_key_enc text NOT NULL,
  chat_model  text NOT NULL DEFAULT '',
  updated_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE messages ADD COLUMN IF NOT EXISTS model text NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS messages_user_idx ON messages(user_id, created_at);
`;

export async function initDb() {
  if (!config.databaseUrl) {
    throw new Error(
      'DATABASE_URL is not set. Add it to backend/.env, e.g. postgresql://USER:PASSWORD@HOST/DBNAME?sslmode=require (get one free at neon.tech)'
    );
  }
  await ensureDatabase(config.databaseUrl);
  pool = new pg.Pool({ connectionString: config.databaseUrl, ssl: ssl(), max: 10 });
  await pool.query(SCHEMA);
  console.log('PostgreSQL connected, schema ready');
}

export const query = (text, params) => pool.query(text, params);

export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// uuid guard: a malformed id in a URL should be a 404, not a database error
export const isUuid = (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s));
