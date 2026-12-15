import { Router } from 'express';
import { query } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { encrypt, maskKey } from '../services/secrets.js';
import { decrypt } from '../services/secrets.js';
import { serverAI, problemOf, resolveAI } from '../services/ai.js';
import { reindexStale } from '../services/ingest.js';
import { embed } from '../services/llm.js';

const router = Router();
router.use(requireAuth);

const PROVIDERS = ['gemini', 'openai'];

async function view(userId) {
  const { rows } = await query('SELECT provider, api_key_enc, chat_model FROM user_settings WHERE user_id = $1', [userId]);
  const row = rows[0];
  const server = serverAI();
  const serverFallback = !problemOf(server);
  return {
    provider: row?.provider || (server.provider === 'openai' ? 'openai' : 'gemini'),
    hasKey: !!row,
    keyHint: row ? maskKey(decrypt(row.api_key_enc)) : '', // never the key itself
    chatModel: row?.chat_model || '',
    serverFallback, // true = the server has its own key, so the app works even without a personal one
    aiReady: !!row || serverFallback,
  };
}

router.get('/', async (req, res, next) => {
  try {
    res.json(await view(req.userId));
  } catch (e) {
    next(e);
  }
});

router.put('/', async (req, res, next) => {
  try {
    const provider = String(req.body?.provider || '');
    const apiKey = String(req.body?.apiKey || '').trim();
    const chatModel = String(req.body?.chatModel || '').trim().slice(0, 80);
    if (!PROVIDERS.includes(provider)) return res.status(400).json({ error: 'Choose Gemini or OpenAI.' });
    if (!/^[\w\-.]*$/.test(chatModel)) return res.status(400).json({ error: 'Model name has invalid characters.' });

    const { rows } = await query('SELECT provider, api_key_enc FROM user_settings WHERE user_id = $1', [req.userId]);
    const existing = rows[0];
    if (!apiKey && !existing) return res.status(400).json({ error: 'Paste your API key.' });
    if (!apiKey && existing.provider !== provider) {
      return res.status(400).json({ error: 'You changed the provider, so paste the API key for it.' });
    }

    if (apiKey) {
      if (apiKey.length < 20 || apiKey.length > 300 || /\s/.test(apiKey)) {
        return res.status(400).json({ error: 'That does not look like a valid API key.' });
      }
      // verify the key with one tiny embedding call before saving it
      const probe = { ...serverAI(), provider, embedProvider: provider, geminiKey: provider === 'gemini' ? apiKey : '', openaiKey: provider === 'openai' ? apiKey : '', embedModel: '' };
      try {
        await embed(['key check'], 'query', probe);
      } catch (e) {
        const rate = e.status === 429;
        const msg = rate
          ? 'The key is valid but its quota is exhausted right now. Try again in a minute.'
          : e.status === 400 || e.status === 401 || e.status === 403
            ? `${provider === 'gemini' ? 'Gemini' : 'OpenAI'} rejected this key. Check that you copied it correctly.`
            : 'Could not verify the key with the provider. Try again.';
        if (!rate) return res.status(400).json({ error: msg });
        return res.status(429).json({ error: msg });
      }
      await query(
        `INSERT INTO user_settings (user_id, provider, api_key_enc, chat_model) VALUES ($1,$2,$3,$4)
         ON CONFLICT (user_id) DO UPDATE SET provider=$2, api_key_enc=$3, chat_model=$4, updated_at=now()`,
        [req.userId, provider, encrypt(apiKey), chatModel]
      );
    } else {
      await query('UPDATE user_settings SET chat_model=$2, updated_at=now() WHERE user_id=$1', [req.userId, chatModel]);
    }
    res.json({ ...(await view(req.userId)), reindexing: await reindexStale(req.userId, await resolveAI(req.userId)) });
  } catch (e) {
    next(e);
  }
});

router.delete('/key', async (req, res, next) => {
  try {
    await query('DELETE FROM user_settings WHERE user_id = $1', [req.userId]);
    res.json({ ...(await view(req.userId)), reindexing: await reindexStale(req.userId, await resolveAI(req.userId)) });
  } catch (e) {
    next(e);
  }
});

export default router;
