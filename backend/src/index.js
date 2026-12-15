import express from 'express';
import cors from 'cors';
import { initDb } from './db.js';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { config, providerReady, providerProblem } from './config.js';
import authRoutes from './routes/auth.js';
import documentRoutes from './routes/documents.js';
import chatRoutes from './routes/chat.js';
import settingsRoutes from './routes/settings.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();
// CORS_ORIGIN = comma-separated frontend URLs (e.g. https://my-app.vercel.app). Unset = allow any origin.
const allowed = (process.env.CORS_ORIGIN || '').split(',').map((o) => o.trim().replace(/\/$/, '')).filter(Boolean);
app.use(cors(allowed.length && !allowed.includes('*') ? { origin: allowed } : undefined));
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_req, res) =>
  res.json({ ok: true, chatProvider: config.provider, embedProvider: config.embedProvider, aiConfigured: providerReady(), problem: providerProblem() || undefined })
);
app.use('/api/auth', authRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/settings', settingsRoutes);

// serve the built React app (single deployment)
const frontendDist = path.resolve(__dirname, '../../frontend/dist');
if (fs.existsSync(frontendDist)) {
  app.use(express.static(frontendDist));
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(frontendDist, 'index.html')));
}

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  console.error(err);
  const status = err.name === 'MulterError' ? 400 : err.status || 500;
  const safe = status !== 500 && (err.expose || status < 500 || err.name === 'MulterError');
  res.status(status).json({
    error: safe ? err.message : 'Something went wrong. Please try again.',
    ...(typeof err.code === 'string' && err.expose ? { code: err.code } : {}),
  });
});

initDb()
  .then(() => {
    console.log(`AI: chat=${config.provider}, embeddings=${config.embedProvider}${providerProblem() ? ' | PROBLEM: ' + providerProblem() : ''}`);
    return app.listen(config.port, () => console.log(`Server running on http://localhost:${config.port}`));
  })
  .catch((e) => {
    console.error('Startup failed:', e.message);
    process.exit(1);
  });
