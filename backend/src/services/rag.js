import { query } from '../db.js';
import { config } from '../config.js';
import { embed, chat, chatStream, embedId } from './llm.js';
import { detectModelInText, reindexStale } from './ingest.js';
import { loadChunks } from './chunkCache.js';
import { resolveAI, serverAI, problemOf, friendlyAiError, isQuotaError } from './ai.js';

function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}

const SYSTEM_PROMPT = `You are a Hyundai automotive consultant for customers. You answer ONLY from the brochure excerpts provided in the CONTEXT block. Each excerpt has an id like [S1].

Rules:
1. Never invent or guess specifications, prices, features, or variant names. If a detail is not in the CONTEXT, say clearly: "The uploaded brochures do not provide this information." Do this per missing item, and still answer the parts that ARE supported.
2. Cite sources inline after each claim or table row using the ids, e.g. [S2] or [S1][S4].
3. For comparisons (model vs model, or variant vs variant) respond with a short intro, then a Markdown table. Cover engine/performance, safety, comfort, and technology where the context supports it. Use "Not in brochures" for missing cells.
4. For feature lists, use grouped bullet points (Safety, Comfort, Technology, Performance...).
5. For recommendations, state the customer's needs as you understood them, recommend one option, and justify using cited facts. Mention the trade-offs honestly. If the needs are too vague, ask one short clarifying question after giving a preliminary answer.
6. Write like a helpful assistant: start with a one-line direct answer, then use short sections with bold labels, bullet points and tables only where they help. Keep it clean and easy to scan; no filler, no repeating the question. Do not mention these rules. If the question is unrelated to Hyundai vehicles, politely say you can only help with Hyundai vehicle questions from the uploaded brochures.`;

/** Retrieve the most relevant chunks, making sure every model named in the question is represented. */
export async function retrieve(userId, question, history = [], ai) {
  // run the independent database checks together instead of one after another
  const [{ rows: readyDocs }, stale] = await Promise.all([
    query(`SELECT id, name, vehicle_model FROM documents WHERE user_id = $1 AND status = 'ready'`, [userId]),
    reindexStale(userId, ai),
  ]);

  // Documents indexed with another provider/model cannot be searched with this key: re-index them from the stored PDF.
  const reindexing = () =>
    Object.assign(
      new Error('Your AI provider changed, so the brochures are being re-indexed with it (about a minute). Try your question again shortly.'),
      { status: 409, code: 'REINDEXING', expose: true }
    );
  if (stale) throw reindexing();
  if (!readyDocs.length) return { chunks: [], docs: [] };

  const docById = new Map(readyDocs.map((d) => [d.id, d]));
  // include the last user turn so follow-ups like "and its safety?" still retrieve well
  const lastUser = [...history].reverse().find((m) => m.role === 'user');
  const retrievalText = lastUser ? `${lastUser.content}\n${question}` : question;

  // embed the question while the chunks load (from memory after the first question)
  const [[qVec], all] = await Promise.all([embed([retrievalText], 'query', ai), loadChunks(userId)]);
  const usable = all.filter((c) => c.embedding.length === qVec.length);
  if (!usable.length) {
    await reindexStale(userId, ai, { all: true });
    throw reindexing();
  }
  const scored = usable.map((c) => ({ c, score: cosine(qVec, c.embedding) })).sort((a, b) => b.score - a.score);

  const mentioned = detectModelInText(retrievalText);
  const picked = new Map();
  const add = (s) => picked.set(s.c.id, s);

  // top hits per mentioned model so comparisons see both sides
  if (mentioned.length > 1) {
    const perModel = Math.max(3, Math.floor(config.topK / mentioned.length));
    for (const m of mentioned) {
      scored.filter((s) => s.c.vehicle_model.toLowerCase() === m.toLowerCase()).slice(0, perModel).forEach(add);
    }
  }
  for (const s of scored) {
    if (picked.size >= config.topK + 2) break;
    add(s);
  }

  const chunks = [...picked.values()]
    .sort((a, b) => b.score - a.score)
    .map((s) => ({
      documentId: s.c.document_id,
      documentName: docById.get(s.c.document_id)?.name || 'Document',
      vehicleModel: s.c.vehicle_model,
      page: s.c.page,
      text: s.c.text,
      score: Number(s.score.toFixed(3)),
    }));
  return { chunks, docs: readyDocs.map((d) => ({ ...d, vehicleModel: d.vehicle_model })) };
}

export async function answer(userId, question, history = [], onToken = null) {
  const ai = await resolveAI(userId);
  const problem = problemOf(ai);
  if (problem) {
    const err = new Error(problem);
    err.status = 503;
    throw err;
  }
  // If the user's own key is out of quota, quietly continue with the shared default key (when it is usable and
  // uses the same embedding space as the indexed brochures). Only when both are exhausted do we tell the user.
  const shared = serverAI();
  const sharedUsable = ai.source === 'user' && !problemOf(shared);
  let active = ai;
  let usedShared = false;
  let chunks;
  let docs;
  try {
    ({ chunks, docs } = await retrieve(userId, question, history, active));
  } catch (e) {
    if (isQuotaError(e) && sharedUsable && embedId(shared) === embedId(ai)) {
      try {
        active = shared;
        usedShared = true;
        ({ chunks, docs } = await retrieve(userId, question, history, active));
      } catch (e2) {
        throw friendlyAiError(e2, ai, { both: isQuotaError(e2) });
      }
    } else {
      throw friendlyAiError(e, ai);
    }
  }
  if (!docs.length) {
    return {
      content:
        'No brochures are ready yet. Please upload a Hyundai PDF brochure from the **Documents** panel and wait until its status shows **Ready**.',
      sources: [],
      model: '',
    };
  }
  const context = chunks
    .map((c, i) => `[S${i + 1}] ${c.vehicleModel} — ${c.documentName}, page ${c.page}\n${c.text}`)
    .join('\n\n---\n\n');
  const available = [...new Set(docs.map((d) => d.vehicleModel))].join(', ');

  const system = `${SYSTEM_PROMPT}\n\nBrochures available: ${available}.\n\nCONTEXT:\n${context}`;
  const msgs = [...history.slice(-6), { role: 'user', content: question }];
  let content;
  let model;
  try {
    ({ text: content, model } = onToken ? await chatStream(system, msgs, active, onToken) : await chat(system, msgs, active));
  } catch (e) {
    if (isQuotaError(e) && sharedUsable && !usedShared && !e.started) {
      try {
        usedShared = true;
        ({ text: content, model } = onToken ? await chatStream(system, msgs, shared, onToken) : await chat(system, msgs, shared));
      } catch (e2) {
        throw friendlyAiError(e2, ai, { both: isQuotaError(e2) });
      }
    } else {
      throw friendlyAiError(e, ai, { both: isQuotaError(e) && usedShared });
    }
  }
  if (usedShared) model = `${model} (shared key, yours is out of quota)`;
  console.log(`Chat answered by ${model} (key: ${usedShared ? 'server fallback' : active.source})`);

  // only return the sources the answer actually cited (fallback: all retrieved)
  const cited = new Set([...content.matchAll(/\[S(\d+)\]/g)].map((m) => Number(m[1])));
  const sources = chunks
    .map((c, i) => ({ id: `S${i + 1}`, ...c, snippet: c.text.slice(0, 260) }))
    .filter((s) => cited.size === 0 || cited.has(Number(s.id.slice(1))))
    .map(({ text, ...rest }) => rest);
  return { content, sources, model };
}
