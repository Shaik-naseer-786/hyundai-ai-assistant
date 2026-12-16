import { query } from '../db.js';

// Reading every chunk vector from the database on each question is the slowest step after the AI call itself.
// Keep a user's ready chunks in memory and drop them whenever their documents change.
const TTL_MS = 10 * 60 * 1000;
const cache = new Map(); // userId -> { at, rows }

export const clearChunkCache = (userId) => cache.delete(userId);

export async function loadChunks(userId) {
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.rows;
  const { rows } = await query(
    `SELECT c.id, c.document_id, c.vehicle_model, c.page, c.text, c.embedding
       FROM chunks c JOIN documents d ON d.id = c.document_id
      WHERE c.user_id = $1 AND d.status = 'ready'`,
    [userId]
  );
  cache.set(userId, { at: Date.now(), rows });
  return rows;
}
