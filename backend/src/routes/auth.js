import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { query, isUuid } from '../db.js';
import { signToken, requireAuth } from '../middleware/auth.js';

const router = Router();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email });

router.post('/register', async (req, res, next) => {
  try {
    const { name = '', email = '', password = '' } = req.body || {};
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    const hash = await bcrypt.hash(password, 12);
    const { rows } = await query(
      `INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3)
       ON CONFLICT (email) DO NOTHING RETURNING id, name, email`,
      [String(name).slice(0, 60), email.trim().toLowerCase(), hash]
    );
    const user = rows[0];
    if (!user) return res.status(409).json({ error: 'An account with this email already exists.' });
    res.status(201).json({ token: signToken(user), user: publicUser(user) });
  } catch (e) {
    next(e);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const { email = '', password = '' } = req.body || {};
    const { rows } = await query('SELECT id, name, email, password_hash FROM users WHERE email = $1', [
      String(email).trim().toLowerCase(),
    ]);
    const user = rows[0];
    const ok = user && (await bcrypt.compare(String(password), user.password_hash));
    if (!ok) return res.status(401).json({ error: 'Incorrect email or password.' });
    res.json({ token: signToken(user), user: publicUser(user) });
  } catch (e) {
    next(e);
  }
});

router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const { rows } = isUuid(req.userId) ? await query('SELECT id, name, email FROM users WHERE id = $1', [req.userId]) : { rows: [] };
    const user = rows[0];
    if (!user) return res.status(401).json({ error: 'Account not found.' });
    res.json({ user: publicUser(user) });
  } catch (e) {
    next(e);
  }
});

export default router;
