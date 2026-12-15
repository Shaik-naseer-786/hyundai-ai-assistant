import { serverAI } from './ai.js';

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
const OPENAI = 'https://api.openai.com/v1';

// Google retires models regularly and the free tier gives Flash only ~20 requests/day but Flash-Lite ~500/day,
// so prefer the Lite models and fall back to the others. A user/.env chat model overrides this list.
const GEMINI_CHAT_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.5-flash', 'gemini-flash-latest'];
let workingGeminiModel = '';

const chatModel = (ai) =>
  ai.chatModel || (ai.provider === 'openai' ? 'gpt-4o-mini' : ai.provider === 'ollama' ? 'qwen2.5:1.5b' : '');
const embedModel = (ai) =>
  ai.embedModel ||
  { openai: 'text-embedding-3-small', ollama: 'nomic-embed-text', gemini: 'gemini-embedding-001' }[ai.embedProvider];

/** Identifies the vector space a document was indexed in. Same provider+model = vectors are interchangeable, whatever the API key. */
export const embedId = (ai) => `${ai.embedProvider}:${embedModel(ai)}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// opts.attempts / opts.maxWait / opts.timeout: chat uses short limits so a user never waits minutes;
// background indexing keeps the patient defaults.
async function postJson(url, headers, body, label, opts = {}) {
  const attempts = opts.attempts || 5;
  const maxWait = opts.maxWait || 65000;
  let lastErr;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeout || 120000),
    });
    if (res.ok) return res.json();
    const text = await res.text();
    lastErr = new Error(`${label} failed (${res.status}): ${text.slice(0, 300)}`);
    lastErr.status = res.status;
    // a *daily* quota will not reset in the next minute: fail fast so the caller can try another model
    lastErr.daily = res.status === 429 && /per\s?day|PerDay|daily/i.test(text);
    if (lastErr.daily) throw lastErr;
    // retry on rate limit / transient server errors
    if (![429, 500, 502, 503].includes(res.status)) break;
    // honour the server's "retry in Ns" hint when present (free-tier quotas reset per minute)
    const hint = text.match(/retry(?:Delay)?\D{0,12}(\d+(?:\.\d+)?)\s*s/i);
    const wait = hint ? Math.ceil(Number(hint[1]) * 1000) + 500 : 4000 * (attempt + 1);
    if (attempt === attempts - 1) break;
    await sleep(Math.min(wait, maxWait));
  }
  throw lastErr;
}

/** Embed an array of texts. taskType: 'doc' | 'query'. `ai` = resolved AI settings (see services/ai.js). */
export async function embed(texts, taskType = 'doc', ai = serverAI()) {
  if (!texts.length) return [];
  const opts = taskType === 'query' ? { attempts: 2, maxWait: 12000, timeout: 60000 } : {};
  const out = [];
  if (ai.embedProvider === 'ollama') {
    const data = await postJson(`${ai.ollamaUrl}/api/embed`, {}, { model: embedModel(ai), input: texts }, 'Ollama embeddings', opts);
    return data.embeddings;
  }
  if (ai.embedProvider === 'openai') {
    for (let i = 0; i < texts.length; i += 64) {
      const data = await postJson(
        `${OPENAI}/embeddings`,
        { Authorization: `Bearer ${ai.openaiKey}` },
        { model: embedModel(ai), input: texts.slice(i, i + 64) },
        'OpenAI embeddings',
        opts
      );
      out.push(...data.data.map((d) => d.embedding));
    }
    return out;
  }
  const model = embedModel(ai);
  for (let i = 0; i < texts.length; i += 25) {
    if (i > 0) await sleep(800);
    const batch = texts.slice(i, i + 25);
    const data = await postJson(
      `${GEMINI}/models/${model}:batchEmbedContents`,
      { 'x-goog-api-key': ai.geminiKey },
      {
        requests: batch.map((t) => ({
          model: `models/${model}`,
          content: { parts: [{ text: t }] },
          taskType: taskType === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT',
          outputDimensionality: 768,
        })),
      },
      'Gemini embeddings',
      opts
    );
    out.push(...data.embeddings.map((e) => e.values));
  }
  return out;
}

/** history: [{role:'user'|'assistant', content}] ; returns answer text */
export async function chat(system, history, ai = serverAI()) {
  if (ai.provider === 'ollama') {
    const data = await postJson(
      `${ai.ollamaUrl}/api/chat`,
      {},
      {
        model: chatModel(ai),
        stream: false,
        // default context (2048 tokens) would silently cut the brochure excerpts off
        options: { temperature: 0.1, num_ctx: 8192 },
        messages: [{ role: 'system', content: system }, ...history],
      },
      'Ollama chat',
      { attempts: 2, maxWait: 12000, timeout: 90000 }
    );
    return { text: data.message?.content || '', model: `ollama/${chatModel(ai)}` };
  }
  if (ai.provider === 'openai') {
    const data = await postJson(
      `${OPENAI}/chat/completions`,
      { Authorization: `Bearer ${ai.openaiKey}` },
      {
        model: chatModel(ai),
        temperature: 0.1,
        messages: [{ role: 'system', content: system }, ...history],
      },
      'OpenAI chat',
      { attempts: 2, maxWait: 12000, timeout: 90000 }
    );
    return { text: data.choices[0].message.content, model: `openai/${data.model || chatModel(ai)}` };
  }
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: history.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    })),
    generationConfig: { temperature: 0.1 },
  };
  const candidates = ai.chatModel
    ? [ai.chatModel]
    : [...new Set([workingGeminiModel, ...GEMINI_CHAT_MODELS].filter(Boolean))];
  let data;
  let usedModel = '';
  let lastErr;
  for (const model of candidates) {
    try {
      data = await postJson(`${GEMINI}/models/${model}:generateContent`, { 'x-goog-api-key': ai.geminiKey }, body, 'Gemini chat', { attempts: 2, maxWait: 12000, timeout: 90000 });
      workingGeminiModel = model;
      usedModel = data.modelVersion || model;
      break;
    } catch (e) {
      lastErr = e;
      // only move to the next model when this one is gone / unavailable
      if (![404, 400].includes(e.status) && !e.daily) throw e;
    }
  }
  if (!data) {
    if (lastErr?.daily) throw Object.assign(new Error('The free daily AI quota is used up. Try again tomorrow, or add your own API key in Settings.'), { status: 429 });
    throw lastErr;
  }
  const parts = data.candidates?.[0]?.content?.parts;
  if (!parts) throw new Error('Model returned no answer (possibly blocked).');
  return { text: parts.map((p) => p.text || '').join(''), model: `gemini/${usedModel}` };
}
