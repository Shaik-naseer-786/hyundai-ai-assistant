# Hyundai Automotive Assistant

A chat assistant for Hyundai vehicles. You sign in, upload official Hyundai PDF brochures, and ask questions. The answers come **only from the uploaded brochures**, with comparison tables and page-level sources. If the brochures do not have the answer, the assistant says so instead of guessing.

**Live demo:** https://hyundai-ai-assistant-beta.vercel.app

## What the project does

- Register and log in with email and password.
- Upload, view, delete and retry PDF brochures. Each one shows its name, vehicle model, upload date and status (Processing, Ready, Failed). Indexing starts automatically after upload.
- Chat about the brochures: feature lists, variant details, model comparisons (with tables) and recommendations (for example i20 vs Aura).
- Every answer shows its sources (model, document, page and a short snippet).
- It never invents specs. Missing information is reported as "not provided in the brochures".
- Optional: save your own API key in **Settings** (stored encrypted).

## Tech stack

| Part | Technology |
| --- | --- |
| Frontend | React 18, Vite, react-markdown (tables) |
| Backend | Node.js, Express, JWT, bcrypt, multer, pdf-parse |
| Database | PostgreSQL (users, chat history, PDF files, text chunks and embeddings) |
| AI | Google Gemini by default (embeddings and chat). OpenAI and local Ollama are also supported. |
| Search (RAG) | Text chunks are embedded and compared with cosine similarity. No vector extension is needed. |

## Setup (run it on your computer)

You need:
- Node.js 18 or newer
- A free PostgreSQL database from [Neon](https://neon.tech) (copy its connection string)
- A free Gemini API key from [Google AI Studio](https://aistudio.google.com/app/apikey)

### 1. Clone and install packages

```bash
git clone https://github.com/Shaik-naseer-786/hyundai-ai-assistant.git
cd hyundai-ai-assistant
npm run install:all
```

This installs the packages for both `backend` and `frontend`.

### 2. Set up the environment file

```bash
cp backend/.env.example backend/.env
```

Open `backend/.env` and fill in:

| Variable | What to put |
| --- | --- |
| `DATABASE_URL` | Your Neon connection string |
| `PGSSL` | `true` |
| `JWT_SECRET` | Any long random text |
| `ENCRYPTION_KEY` | Any long random text (used to encrypt saved API keys) |
| `GEMINI_API_KEY` | Your Gemini key |

Never commit the `.env` file. It is already in `.gitignore`.

### 3. Run the app

Open two terminals.

```bash
# Terminal 1: backend  (http://localhost:5000)
cd backend
npm run dev
```

```bash
# Terminal 2: frontend (http://localhost:5173)
cd frontend
npm run dev
```

The database tables are created automatically when the backend starts (the same SQL is in `backend/db/schema.sql`).

### 4. Use it

1. Open http://localhost:5173 and click **Register**.
2. Upload the brochures (PDF files).
3. Wait until each one shows **Ready**.
4. Ask a question in the chat.

## How it works

1. **Register and log in.** Your password is hashed with bcrypt. After login you get a token (valid 7 days) that the app sends with every request, so each user only sees their own data.
2. **Upload.** The PDF is saved in PostgreSQL. The server reads the text page by page, cuts it into small overlapping chunks, creates an embedding (a number vector) for each chunk and saves it.
3. **Ask.** Your question is embedded the same way. The most similar chunks are found, and only those chunks are sent to the AI with strict rules: use only this text, cite sources like `[S1]`, and say when the answer is missing.
4. **Answer.** You get Markdown with tables, a "Show sources" panel and the name of the model that answered.

## Deployment

| Part | Where | Notes |
| --- | --- | --- |
| Frontend | **Vercel** | Free. Root directory `frontend`. |
| Backend | **Render** | Free web service. Root directory `backend` (`render.yaml` is included). It can sleep when idle, so the first request may take about 30 seconds. |
| Database | **Neon** | Free PostgreSQL. |

Deploy in this order:

1. **Neon:** create a project and copy the connection string.
2. **Render:** create a Web Service (or use **New, Blueprint** with this repo). Set these environment variables:

   | Variable | Value |
   | --- | --- |
   | `DATABASE_URL` | Neon connection string |
   | `PGSSL` | `true` |
   | `GEMINI_API_KEY` | Your Gemini key (the shared default key) |
   | `JWT_SECRET` | Long random text |
   | `ENCRYPTION_KEY` | Long random text |
   | `CORS_ORIGIN` | Your Vercel URL, with no trailing slash |

   Then open `https://<your-backend>.onrender.com/api/health`. It should show `"ok":true`.
3. **Vercel:** import the repo, set **Root Directory** to `frontend`, and add the variable `VITE_API_URL` with your Render backend URL (no trailing slash). Deploy.
4. Put the Vercel URL into `CORS_ORIGIN` on Render.

Every push to the `main` branch redeploys Render and Vercel automatically.

## Using your own API key

Open **Settings**, choose Gemini or OpenAI, and paste your key. It is checked once, then stored encrypted and never shown again. Your key is used first. If you remove it, the app goes back to the shared default key. Your brochures stay ready when you change or remove a key. Only if you switch to a different AI provider are the brochures re-indexed automatically (no re-upload).

## Try these questions

- List all key features of the Hyundai Alcazar.
- Compare the Alcazar and the Creta.
- Compare the different variants of the Alcazar.
- I drive mostly in the city with a small family. Should I pick the i20 or the Aura?
- What is the on-road price in Hyderabad? (not in the brochures, so the assistant says so)

## Limitation

The default (shared) AI key uses a **free tier**, so it has daily and per-minute limits. When it runs out, the app shows a popup, and the answers pause until the quota resets. To avoid this, use your **own key** (a paid key has much higher limits): open **Settings** and paste it. No code change is needed.

Other small limits: scanned (image-only) PDFs are not supported because there is no OCR, and very complex spec tables can lose their layout when the text is extracted.
