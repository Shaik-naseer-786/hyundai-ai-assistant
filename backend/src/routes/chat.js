import { Router } from 'express';
import { query } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { answer } from '../services/rag.js';

const router = Router();
router.use(requireAuth);

router.get('/history', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT id, role, content, sources, model, created_at FROM (
         SELECT * FROM messages WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100
       ) t ORDER BY created_at ASC`,
      [req.userId]
    );
    res.json({ messages: rows.map((m) => ({ id: m.id, role: m.role, content: m.content, sources: m.sources, model: m.model, createdAt: m.created_at })) });
  } catch (e) {
    next(e);
  }
});

router.delete('/history', async (req, res, next) => {
  try {
    await query('DELETE FROM messages WHERE user_id = $1', [req.userId]);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const question = String(req.body?.message || '').trim();
    if (!question) return res.status(400).json({ error: 'Type a question first.' });
    if (question.length > 2000) return res.status(400).json({ error: 'Question is too long (max 2000 characters).' });

    const { rows: prev } = await query(
      'SELECT role, content FROM messages WHERE user_id = $1 ORDER BY created_at DESC LIMIT 6',
      [req.userId]
    );
    const history = prev.reverse();

    const { content, sources, model } = await answer(req.userId, question, history);
    await query('INSERT INTO messages (user_id, role, content) VALUES ($1, $2, $3)', [req.userId, 'user', question]);
    const { rows } = await query(
      `INSERT INTO messages (user_id, role, content, sources, model) VALUES ($1, 'assistant', $2, $3, $4) RETURNING id, created_at`,
      [req.userId, content, JSON.stringify(sources), model]
    );
    res.json({ message: { id: rows[0].id, role: 'assistant', content, sources, model, createdAt: rows[0].created_at } });
  } catch (e) {
    next(e);
  }
});

// Same as POST / but streams the answer as server-sent events so text appears while it is being written.
router.post('/stream', async (req, res) => {
  const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
  const fail = (e) => {
    const status = e.status || 500;
    const safe = e.expose || (status < 500 && status !== 429) || e.code;
    send({ error: safe ? e.message : 'Something went wrong. Please try again.', ...(e.expose && typeof e.code === 'string' ? { code: e.code } : {}) });
  };
  const question = String(req.body?.message || '').trim();
  if (!question) return res.status(400).json({ error: 'Type a question first.' });
  if (question.length > 2000) return res.status(400).json({ error: 'Question is too long (max 2000 characters).' });
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  try {
    const { rows: prev } = await query('SELECT role, content FROM messages WHERE user_id = $1 ORDER BY created_at DESC LIMIT 6', [req.userId]);
    const history = prev.reverse();
    const { content, sources, model } = await answer(req.userId, question, history, (t) => send({ t }));
    await query('INSERT INTO messages (user_id, role, content) VALUES ($1, $2, $3)', [req.userId, 'user', question]);
    const { rows } = await query(
      `INSERT INTO messages (user_id, role, content, sources, model) VALUES ($1, 'assistant', $2, $3, $4) RETURNING id, created_at`,
      [req.userId, content, JSON.stringify(sources), model]
    );
    send({ done: { id: rows[0].id, role: 'assistant', content, sources, model, createdAt: rows[0].created_at } });
  } catch (e) {
    console.error(e);
    fail(e);
  }
  res.end();
});

export default router;
