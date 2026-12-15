-- Hyundai Automotive Assistant: PostgreSQL schema
-- Run this once on an empty database (Neon SQL Editor, psql, or any client).
-- It is safe to run again: every statement uses IF NOT EXISTS.
-- NOTE: the app also creates these tables automatically on start, so this file is optional.

-- 0) Only if you manage a local server yourself (Neon/Render already give you a database):
--    CREATE DATABASE hyundai_ai;
--    then connect to it:  \c hyundai_ai

-- Users: email + bcrypt password hash
CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL DEFAULT '',
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Uploaded brochures and their processing status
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
  file_data     bytea,  -- the original PDF itself, stored in the database
  embed_id      text,   -- provider:model used to embed this document's chunks
  created_at    timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE documents ADD COLUMN IF NOT EXISTS file_data bytea; -- for databases created before this column existed
ALTER TABLE documents ADD COLUMN IF NOT EXISTS embed_id text;  -- provider:model used to embed this document's chunks
CREATE INDEX IF NOT EXISTS documents_user_idx ON documents(user_id, created_at DESC);

-- Brochure text split into chunks, with the embedding vector used for retrieval (RAG).
-- The vector is a plain real[] so no extension is needed; similarity is computed by the app.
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
CREATE INDEX IF NOT EXISTS chunks_doc_idx  ON chunks(document_id);

-- Chat history (assistant messages keep their cited sources and the model that answered)
CREATE TABLE IF NOT EXISTS messages (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN ('user','assistant')),
  content    text NOT NULL,
  sources    jsonb NOT NULL DEFAULT '[]',
  model      text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_user_idx ON messages(user_id, created_at);

-- Per-user AI provider settings. The API key is stored ENCRYPTED (AES-256-GCM), never in plain text.
CREATE TABLE IF NOT EXISTS user_settings (
  user_id     uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  provider    text NOT NULL CHECK (provider IN ('gemini','openai')),
  api_key_enc text NOT NULL,
  chat_model  text NOT NULL DEFAULT '',
  updated_at  timestamptz NOT NULL DEFAULT now()
);
