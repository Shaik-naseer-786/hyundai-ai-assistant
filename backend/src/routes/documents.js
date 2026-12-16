import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs/promises';
import { query, isUuid } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { enqueueProcessing, loadPdfBytes, KNOWN_MODELS } from '../services/ingest.js';
import { clearChunkCache } from '../services/chunkCache.js';
import { config } from '../config.js';
import { resolveAI, problemOf } from '../services/ai.js';

const router = Router();
router.use(requireAuth);

const uploadDir = path.resolve(config.uploadDir); // only used to read/clean up legacy files from older versions

// PDFs are kept in memory just long enough to be saved in PostgreSQL (documents.file_data).
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 40 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const isPdf = file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf');
    cb(isPdf ? null : new Error('Only PDF files are allowed.'), isPdf);
  },
});

const COLS = 'id, name, stored_name, vehicle_model, pages, chunk_count, size, status, error, created_at';
const view = (d) => ({
  id: d.id,
  name: d.name,
  vehicleModel: d.vehicle_model,
  pages: d.pages,
  chunkCount: d.chunk_count,
  size: Number(d.size),
  status: d.status,
  error: d.error,
  uploadedAt: d.created_at,
});

async function findOwned(req, res) {
  const { rows } = isUuid(req.params.id)
    ? await query(`SELECT ${COLS} FROM documents WHERE id = $1 AND user_id = $2`, [req.params.id, req.userId])
    : { rows: [] };
  if (!rows[0]) res.status(404).json({ error: 'Document not found.' });
  return rows[0];
}

router.get('/', async (req, res, next) => {
  try {
    const { rows } = await query(`SELECT ${COLS} FROM documents WHERE user_id = $1 ORDER BY created_at DESC`, [req.userId]);
    res.json({ documents: rows.map(view), knownModels: KNOWN_MODELS });
  } catch (e) {
    next(e);
  }
});

router.post('/', upload.array('files', 10), async (req, res, next) => {
  try {
    const problem = problemOf(await resolveAI(req.userId));
    if (problem) return res.status(503).json({ error: problem, code: 'NO_KEY' });
    if (!req.files?.length) return res.status(400).json({ error: 'Choose at least one PDF file.' });
    const modelOverride = KNOWN_MODELS.find((m) => m.toLowerCase() === String(req.body.vehicleModel || '').toLowerCase());
    const created = [];
    for (const f of req.files) {
      const { rows } = await query(
        `INSERT INTO documents (user_id, name, stored_name, size, vehicle_model, file_data) VALUES ($1,$2,'in-db',$3,$4,$5) RETURNING ${COLS}`,
        [req.userId, Buffer.from(f.originalname, 'latin1').toString('utf8'), f.size, modelOverride || 'Detecting…', f.buffer]
      );
      created.push(rows[0]);
      // fire and forget: status moves processing -> ready / failed
      enqueueProcessing(rows[0].id, modelOverride);
    }
    res.status(201).json({ documents: created.map(view) });
  } catch (e) {
    next(e);
  }
});

router.get('/:id/file', async (req, res, next) => {
  try {
    const doc = await findOwned(req, res);
    if (!doc) return;
    const { rows } = await query('SELECT file_data FROM documents WHERE id = $1', [doc.id]);
    let bytes;
    try {
      bytes = await loadPdfBytes({ file_data: rows[0]?.file_data, stored_name: doc.stored_name });
    } catch {
      return res.status(404).json({ error: 'The original PDF is no longer stored. Delete it and upload it again to view it.' });
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(doc.name)}"`);
    res.send(bytes);
  } catch (e) {
    next(e);
  }
});

router.post('/:id/reprocess', async (req, res, next) => {
  try {
    const doc = await findOwned(req, res);
    if (!doc) return;
    const { rows } = await query(`UPDATE documents SET status='processing', error='' WHERE id=$1 RETURNING ${COLS}`, [doc.id]);
    clearChunkCache(req.userId);
    enqueueProcessing(doc.id);
    res.json({ document: view(rows[0]) });
  } catch (e) {
    next(e);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const doc = await findOwned(req, res);
    if (!doc) return;
    await query('DELETE FROM documents WHERE id = $1', [doc.id]); // chunks go with it (ON DELETE CASCADE)
    clearChunkCache(req.userId);
    if (doc.stored_name !== 'in-db') await fs.unlink(path.join(uploadDir, doc.stored_name)).catch(() => {}); // legacy disk file
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

export default router;
