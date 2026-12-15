# Hyundai Automotive Assistant (RAG)

An AI consultant for Hyundai vehicles. Users sign in, upload official Hyundai PDF brochures, and chat with an assistant that answers **only from those brochures**: feature lists, variant differences, model comparisons and recommendations, with comparison tables and page-level source references. When the brochures do not contain an answer, it says so instead of guessing.

## Features

| Requirement | How it is implemented |
| --- | --- |
| Authentication | Email + password, bcrypt-hashed, JWT sessions. Every `/api/documents` and `/api/chat` route requires a valid token; the UI shows only the login screen to signed-out users. |
| Document management | Upload (drag & drop, multiple), view the PDF, delete, retry. Each document shows **name, vehicle model, upload date, size/pages and processing status** (Processing / Ready / Failed). |
| PDF storage | The original PDF is saved in PostgreSQL (`bytea`), so it survives redeploys on hosts with an ephemeral disk. |
| Automatic indexing | After upload the server extracts text per page, splits it into overlapping chunks, embeds them and stores vectors in PostgreSQL. The UI polls until the status becomes Ready. |
| AI chat | Conversational UI with history, Markdown rendering (tables, lists), typing indicator, suggested questions. |
| RAG | Query is embedded, cosine similarity runs over the user's chunks, top results (with per-model balancing for comparison questions) are passed to the LLM as numbered context `[S1]…`. |
| Source references | Answers cite `[S#]`; a "Show sources" panel lists model, document, page and a snippet. |
| No invented specs | The system prompt forbids guessing, requires "The uploaded brochures do not provide this information." for gaps, and tables use "Not in brochures" for missing cells. Temperature is 0.1. |

## Architecture

```
React (Vite)  ──/api──▶  Express
                           ├─ auth        JWT + bcrypt
                           ├─ documents   multer upload → pdf-parse → chunk → embed → PostgreSQL
                           └─ chat        embed query → cosine top-k → LLM (grounded prompt) → answer + sources
PostgreSQL: users · documents · chunks (text + embedding real[]) · messages
```

- **Frontend:** React 18, Vite, `react-markdown` + GFM tables. Responsive (documents panel becomes a drawer on mobile).
- **Backend:** Node.js, Express, `pg` (PostgreSQL). Tables are created automatically on start.
- **AI:** Provider is chosen in `.env`: Google Gemini by default (`gemini-embedding-001` embeddings + `gemini-3.5-flash` chat (with automatic fallback to other Gemini models if one is retired)); OpenAI and local Ollama are supported via `LLM_PROVIDER` / `EMBED_PROVIDER` (Ollama only works on your own machine, so use Gemini or OpenAI for the deployed demo). Models can be overridden with `CHAT_MODEL` / `EMBED_MODEL`.
- Embeddings are stored as `real[]` columns and cosine similarity is computed in the app over a user's chunks. This is fast for brochure-sized corpora and needs no extension, so it works on any PostgreSQL (local, Render, Neon, Supabase). `pgvector` would be the upgrade path for very large corpora.

## Run locally

Prerequisites: Node.js 18+, PostgreSQL 13+ running locally, a Gemini API key ([Google AI Studio](https://aistudio.google.com/app/apikey), free tier available).

```bash
git clone <this repo>
cd hyundai-ai-assistant
npm run install:all   # or: cd backend && npm install; cd ../frontend && npm install

cp backend/.env.example backend/.env     # then fill in DATABASE_URL, GEMINI_API_KEY and JWT_SECRET
docker compose up -d                    # optional: local PostgreSQL (port 5434)

# terminal 1: backend  → http://localhost:5000
cd backend && npm run dev
# terminal 2: frontend → http://localhost:5173
cd frontend && npm run dev
```

The `hyundai_ai` database and all tables are created automatically on first start (the Postgres user needs permission to create databases locally).

To run as a single production-style process: `npm run build && npm start` (Express serves the built React app on port 5000).

## Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | yes | PostgreSQL connection string, e.g. `postgres://postgres:PASSWORD@localhost:5432/hyundai_ai`. |
| `PGSSL` | hosted DB | `true` when the database requires SSL (Render, Neon, Supabase). |
| `JWT_SECRET` | yes | Long random string used to sign login tokens. |
| `ENCRYPTION_KEY` | production | Long random string that encrypts users' saved API keys. Falls back to `JWT_SECRET`. |
| `LLM_PROVIDER` | no | Who answers chat: `gemini` (default), `openai` or `ollama` (local, no key). |
| `EMBED_PROVIDER` | no | Who creates search embeddings: `gemini`, `openai` or `ollama`. Defaults to `LLM_PROVIDER`. Changing it requires re-uploading brochures. |
| `GEMINI_API_KEY` / `OPENAI_API_KEY` | for that provider | API key. Never commit it. |
| `OLLAMA_URL` | ollama | Default `http://localhost:11434`. |
| `CHAT_MODEL`, `EMBED_MODEL`, `TOP_K` | no | Override models / number of retrieved chunks (default 8). |

## Deploy (Vercel + Render + Neon, all free)

The app is split into three free pieces:

| Piece | Service | Notes |
| --- | --- | --- |
| Database | **Neon** (PostgreSQL) | Create a project, copy the connection string. Tables are created automatically on first backend start (or run `backend/db/schema.sql`). |
| Backend | **Render** web service (`render.yaml`, root dir `backend`) | Env vars: `DATABASE_URL`, `PGSSL=true`, `JWT_SECRET`, `ENCRYPTION_KEY`, `GEMINI_API_KEY`, `CORS_ORIGIN` (the Vercel URL). Free plan sleeps when idle (first request ~30 s). |
| Frontend | **Vercel** (root dir `frontend`, Vite preset) | Env var: `VITE_API_URL` = the Render backend URL. |

Order: Neon → Render (get its URL) → Vercel (set `VITE_API_URL`) → back to Render and set `CORS_ORIGIN` to the Vercel URL.

Uploaded PDFs are stored inside PostgreSQL (`documents.file_data`, bytea), not on the server disk, so they survive restarts and redeploys; both "View" and chat keep working.

## Settings: bring your own API key

Each user can open **Settings** and save their own Gemini or OpenAI key. The key is verified with one tiny API call, then stored **AES-256-GCM encrypted** (`ENCRYPTION_KEY`) in PostgreSQL; the API only ever returns the last 4 characters. A user's saved key takes priority; if they have none, the server's `.env` key is used as a fallback. So reviewers can either use the deployed demo directly or plug in their own key. Use HTTPS in production (Render provides it).

## Using the assistant

1. Create an account and sign in.
2. Download the official brochures from hyundai.com/in (Alcazar, Creta, i20, Aura) and upload them. The vehicle model is detected from the file name / content, or pick it manually in the dropdown.
3. Wait for the status to show **Ready**, then ask, for example:
   - "List all the key features of the Hyundai Alcazar."
   - "Compare the Alcazar and the Creta on engine, safety, comfort and technology."
   - "Compare the different variants of the Alcazar."
   - "I mostly drive in the city with a small family. Should I pick the i20 or the Aura?"
   - Something the brochure cannot answer (e.g. "What is the on-road price in Hyderabad?") to see the "not available" behaviour.

## Project layout

```
frontend/   React app (components: AuthPage, Documents, Chat)
backend/    Express API (routes, models, services: ingest, llm, rag)
render.yaml   One-click deploy blueprint
```

## Limitations and next steps

- Scanned (image-only) PDFs are rejected because there is no OCR step; brochures with selectable text work best.
- Spec tables in brochures sometimes extract as plain text, so very complex multi-column tables may lose their layout. Retrieval still returns the numbers; answers cite the page so they can be verified.
- Possible upgrades: pgvector for very large corpora, streaming responses, OCR fallback.
