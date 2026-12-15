# Hyundai Automotive Assistant

A chat assistant for Hyundai vehicles. Sign in, upload official Hyundai PDF brochures, and ask questions. Answers come **only from the uploaded brochures**, with comparison tables and page-level sources. If the brochures do not contain the answer, the assistant says so instead of guessing.

**Live demo:** https://hyundai-ai-assistant-beta.vercel.app

## Where everything runs

| Part | Service | Why |
| --- | --- | --- |
| Frontend (React) | **Vercel** | Free static hosting for the React build. |
| Backend (Express API) | **Render** | A normal always-on Node server. Indexing runs in the background after an upload, which does not work on serverless hosts. |
| Database (PostgreSQL) | **Neon** | Free PostgreSQL. Stores users, chat history, brochure text, embeddings **and the PDF files themselves**. |
| AI | **Google Gemini** (default), OpenAI, or local Ollama | Chosen with environment variables. |

Free Render services sleep when idle, so the first request after a pause can take about 30 seconds.

## Features

- Email and password sign-up and login.
- Upload, view, delete and retry PDF brochures. Each shows name, vehicle model, upload date and status (Processing, Ready, Failed). Indexing starts automatically.
- Chat with answers in Markdown (tables, lists), source references `[S1]`, and a "Show sources" panel with model, document, page and snippet.
- Never invents specs: missing information is reported as not available.
- **Bring your own key:** open **Settings** to save a Gemini or OpenAI key (stored encrypted, never shown again).
- **Quota handling (nothing crashes):**
  1. A user's own key is used first.
  2. If it runs out of quota, the app continues with the shared demo key and marks the answer "shared key".
  3. If the shared key is also out (or the user has no key), a popup explains it: add your own key, wait for the quota to reset, or upgrade your API plan.
- **Changing the key is safe:** brochures stay indexed. Only switching to a different AI provider triggers an automatic re-index from the stored PDF (no re-upload needed).

## Run locally

You need Node.js 18+, a free PostgreSQL database from [Neon](https://neon.tech) and a Gemini API key from [Google AI Studio](https://aistudio.google.com/app/apikey).

```bash
git clone https://github.com/Shaik-naseer-786/hyundai-ai-assistant.git
cd hyundai-ai-assistant
npm run install:all

cp backend/.env.example backend/.env    # fill in DATABASE_URL, JWT_SECRET, GEMINI_API_KEY

# terminal 1: backend  (http://localhost:5000)
cd backend && npm run dev

# terminal 2: frontend (http://localhost:5173)
cd frontend && npm run dev
```

Tables are created automatically on the first backend start (`backend/db/schema.sql` has the same SQL).

## Deploy

Do it in this order.

### 1. Database on Neon

1. Create a free project at [neon.tech](https://neon.tech) (pick a region close to your Render region).
2. Copy the connection string (`postgresql://…?sslmode=require`).

### 2. Backend on Render

1. At [render.com](https://render.com) choose **New → Blueprint** and select this repo (it reads `render.yaml`), or **New → Web Service** with root directory `backend`, build `npm install`, start `npm start`.
2. Set these environment variables:

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | The Neon connection string |
| `PGSSL` | `true` |
| `GEMINI_API_KEY` | Your Gemini key (the shared demo key) |
| `JWT_SECRET` | Long random string (Render can generate it) |
| `ENCRYPTION_KEY` | Long random string for encrypting users' saved keys (Render can generate it) |
| `CORS_ORIGIN` | Your Vercel URL, e.g. `https://hyundai-ai-assistant-beta.vercel.app` (no trailing slash) |

3. After it is live, open `https://<your-backend>.onrender.com/api/health`. It should return `"ok":true`.

### 3. Frontend on Vercel

1. At [vercel.com](https://vercel.com) choose **Add New → Project** and import this repo.
2. Set **Root Directory** to `frontend` (Vite is detected automatically).
3. Add the environment variable `VITE_API_URL` = your Render backend URL (no trailing slash).
4. Deploy, then put the resulting Vercel URL into `CORS_ORIGIN` on Render.

Every push to `main` redeploys both Render and Vercel automatically.

## Environment variables (backend)

| Variable | Description |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string. |
| `PGSSL` | `true` for hosted databases such as Neon. |
| `JWT_SECRET` | Signs login tokens. |
| `ENCRYPTION_KEY` | Encrypts saved API keys (falls back to `JWT_SECRET`). |
| `LLM_PROVIDER` | `gemini` (default), `openai` or `ollama`. |
| `GEMINI_API_KEY` / `OPENAI_API_KEY` | Shared server key, used when a user has not saved their own. |
| `CORS_ORIGIN` | Frontend URL(s), comma separated. Needed when the frontend is on another domain. |
| `EMBED_PROVIDER`, `CHAT_MODEL`, `EMBED_MODEL`, `OLLAMA_URL`, `TOP_K` | Optional overrides. See `backend/.env.example`. |

Frontend: `VITE_API_URL` (only when the frontend and backend are on different domains).

## How it works

1. **Upload:** the PDF is saved in PostgreSQL. The server extracts the text page by page and splits it into overlapping chunks.
2. **Index:** each chunk is embedded with the AI provider and stored in PostgreSQL as a vector (`real[]`, no extension needed).
3. **Ask:** the question is embedded, the most similar chunks are found with cosine similarity (balanced across models for comparison questions), and the LLM answers using only those chunks with `[S#]` citations.

## Try these questions

- List all key features of the Hyundai Alcazar.
- Compare the Alcazar and the Creta on engine, safety, comfort and technology.
- Compare the different variants of the Alcazar.
- I drive mostly in the city with a small family. Should I pick the i20 or the Aura?
- What is the on-road price in Hyderabad? (not in the brochures, so the assistant says so)

## Project layout

```
frontend/   React + Vite app
backend/    Express API (routes, services for ingest, llm, rag), db/schema.sql
render.yaml Render blueprint for the backend
```

## Limitations

- Scanned (image-only) PDFs are rejected because there is no OCR step.
- Complex multi-column spec tables can lose their layout when the text is extracted. Answers cite the page so they can be verified.
- Free AI tiers have daily limits. When the shared key is exhausted, users add their own key in Settings.
