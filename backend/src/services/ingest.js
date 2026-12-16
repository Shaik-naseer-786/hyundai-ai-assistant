import fs from 'fs/promises';
import path from 'path';
import { config } from '../config.js';
import pdfParse from 'pdf-parse/lib/pdf-parse.js';
import { query, withTransaction } from '../db.js';
import { embed, embedId } from './llm.js';
import { clearChunkCache } from './chunkCache.js';
import { resolveAI, problemOf, friendlyAiError } from './ai.js';

// Hyundai models we recognise. Longer / more specific names first.
export const KNOWN_MODELS = [
  'Grand i10 Nios',
  'Ioniq 5',
  'Alcazar',
  'Creta',
  'Venue',
  'Verna',
  'Exter',
  'Tucson',
  'Aura',
  'i20',
  'Kona',
];

export function detectModelInText(text) {
  const lower = text.toLowerCase();
  const hits = KNOWN_MODELS.filter((m) => new RegExp(`\\b${m.toLowerCase()}\\b`).test(lower));
  return hits;
}

function detectDocumentModel(fileName, pages) {
  const fromName = detectModelInText(fileName.replace(/[_\-.]/g, ' '));
  if (fromName.length) return fromName[0];
  // fall back to the most frequently mentioned model in the first pages
  const sample = pages.slice(0, 6).join('\n').toLowerCase();
  let best = 'Unknown';
  let bestCount = 0;
  for (const m of KNOWN_MODELS) {
    const count = (sample.match(new RegExp(`\\b${m.toLowerCase()}\\b`, 'g')) || []).length;
    if (count > bestCount) {
      best = m;
      bestCount = count;
    }
  }
  return best;
}

/** Split page text into overlapping chunks, keeping the page number. */
export function chunkPage(text, page, size = 1000, overlap = 180) {
  const clean = text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (clean.length < 40) return [];
  if (clean.length <= size) return [{ page, text: clean }];
  const out = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(start + size, clean.length);
    if (end < clean.length) {
      // prefer to cut at a line / sentence boundary
      const cut = Math.max(clean.lastIndexOf('\n', end), clean.lastIndexOf('. ', end));
      if (cut > start + size * 0.6) end = cut + 1;
    }
    out.push({ page, text: clean.slice(start, end).trim() });
    if (end >= clean.length) break;
    start = end - overlap;
  }
  return out.filter((c) => c.text.length >= 40);
}

async function extractPages(buffer) {
  const pages = [];
  await pdfParse(buffer, {
    pagerender: async (pageData) => {
      const content = await pageData.getTextContent({ normalizeWhitespace: false });
      let lastY;
      let text = '';
      for (const item of content.items) {
        if (lastY === item.transform[5] || lastY === undefined) text += item.str + ' ';
        else text += '\n' + item.str + ' ';
        lastY = item.transform[5];
      }
      pages.push(text);
      return text;
    },
  });
  return pages;
}

/** Runs in the background after upload. Updates the document status. */
/** PDF bytes live in the database (documents.file_data). Older rows may still have a file on disk. */
export async function loadPdfBytes(doc) {
  if (doc.file_data) return doc.file_data;
  if (doc.stored_name && doc.stored_name !== 'in-db') {
    return fs.readFile(path.join(path.resolve(config.uploadDir), doc.stored_name));
  }
  throw new Error('The original PDF is no longer stored. Delete this document and upload it again.');
}

export async function processDocument(docId, userModelOverride) {
  let ownerId;
  try {
    const { rows } = await query('SELECT id, user_id, name, stored_name, file_data FROM documents WHERE id = $1', [docId]);
    const doc = rows[0];
    if (!doc) return;
    ownerId = doc.user_id;
    const ai = await resolveAI(doc.user_id);
    const problem = problemOf(ai);
    if (problem) throw new Error(problem);
    const buffer = await loadPdfBytes(doc);
    const pages = await extractPages(buffer);
    const totalText = pages.join('').trim();
    if (totalText.length < 100) {
      throw new Error('No readable text found in this PDF (it may be a scanned image).');
    }
    const model = userModelOverride || detectDocumentModel(doc.name, pages);
    const chunks = pages.flatMap((p, i) => chunkPage(p, i + 1));
    let vectors;
    try {
      vectors = await embed(
      chunks.map((c) => `Hyundai ${model} brochure, page ${c.page}:\n${c.text}`),
        'doc',
        ai
      );
    } catch (e) {
      e.__ai = ai;
      throw e;
    }
    await withTransaction(async (db) => {
      await db.query('DELETE FROM chunks WHERE document_id = $1', [doc.id]);
      for (let i = 0; i < chunks.length; i += 100) {
        const batch = chunks.slice(i, i + 100);
        const params = [];
        const values = batch.map((c, j) => {
          const k = params.length;
          params.push(doc.user_id, doc.id, model, c.page, i + j, c.text, vectors[i + j]);
          return `($${k + 1},$${k + 2},$${k + 3},$${k + 4},$${k + 5},$${k + 6},$${k + 7})`;
        });
        await db.query(
          `INSERT INTO chunks (user_id, document_id, vehicle_model, page, idx, text, embedding) VALUES ${values.join(',')}`,
          params
        );
      }
      await db.query(
        `UPDATE documents SET vehicle_model=$2, pages=$3, chunk_count=$4, status='ready', error='', embed_id=$5 WHERE id=$1`,
        [doc.id, model, pages.length, chunks.length, embedId(ai)]
      );
    });
  } catch (err) {
    console.error('Processing failed:', err.message);
    const shown = err.status ? friendlyAiError(err, err.__ai).message : err.message;
    await query(`UPDATE documents SET status='failed', error=$2 WHERE id=$1`, [docId, shown.slice(0, 300)]).catch(() => {});
  } finally {
    if (ownerId) clearChunkCache(ownerId);
  }
}

// Process one document at a time so several uploads do not hit the AI provider's rate limits together.
let queue = Promise.resolve();
export function enqueueProcessing(docId, userModelOverride) {
  queue = queue.then(() => processDocument(docId, userModelOverride)).catch(() => {});
}

/**
 * Brochures are embedded once, in one "vector space" (provider + embedding model). Changing only the API key keeps the
 * same space, so nothing is redone. Switching provider (e.g. Gemini -> OpenAI) means old vectors cannot be compared with
 * new questions, so those documents are re-indexed automatically in the background from the PDF stored in the database.
 * Returns how many documents were queued.
 */
export async function reindexStale(userId, ai, { all = false } = {}) {
  const { rows } = await query(
    `SELECT id FROM documents WHERE user_id = $1 AND status = 'ready' ${all ? '' : 'AND embed_id IS NOT NULL AND embed_id <> $2'}`,
    all ? [userId] : [userId, embedId(ai)]
  );
  for (const r of rows) {
    await query(`UPDATE documents SET status='processing', error='' WHERE id=$1`, [r.id]);
    enqueueProcessing(r.id);
  }
  if (rows.length) clearChunkCache(userId);
  return rows.length;
}
