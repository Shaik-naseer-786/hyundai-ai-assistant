const TOKEN_KEY = 'hyundai_token';
// Empty = same origin (local dev proxy / single-service deploy). On Vercel set VITE_API_URL to the backend URL.
const BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

// The free Render backend sleeps when idle. Ping it as soon as the page opens so it is awake by the time you log in.
fetch(`${BASE}/api/health`).catch(() => {});

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => (onUnauthorized = fn);

// Called when the AI key/quota is the problem, so the app can show one clear popup instead of a raw error.
const POPUP_CODES = ['SERVER_QUOTA', 'USER_QUOTA', 'ALL_QUOTA', 'BAD_KEY', 'NO_KEY'];
let onAiProblem = () => {};
export const setAiProblemHandler = (fn) => (onAiProblem = fn);

async function request(path, { method = 'GET', body, form } = {}) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';

  let res;
  try {
    res = await fetch(`${BASE}/api${path}`, { method, headers, body: form || (body ? JSON.stringify(body) : undefined) });
  } catch {
    throw new Error('Cannot reach the server. Check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && token && !path.startsWith('/auth/login')) onUnauthorized();
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.code = data.code;
    if (POPUP_CODES.includes(data.code)) onAiProblem({ code: data.code, message: err.message });
    throw err;
  }
  return data;
}

export const api = {
  register: (b) => request('/auth/register', { method: 'POST', body: b }),
  login: (b) => request('/auth/login', { method: 'POST', body: b }),
  me: () => request('/auth/me'),
  listDocs: () => request('/documents'),
  uploadDocs: (files, vehicleModel) => {
    const form = new FormData();
    [...files].forEach((f) => form.append('files', f));
    if (vehicleModel) form.append('vehicleModel', vehicleModel);
    return request('/documents', { method: 'POST', form });
  },
  deleteDoc: (id) => request(`/documents/${id}`, { method: 'DELETE' }),
  reprocessDoc: (id) => request(`/documents/${id}/reprocess`, { method: 'POST' }),
  getSettings: () => request('/settings'),
  saveSettings: (b) => request('/settings', { method: 'PUT', body: b }),
  removeKey: () => request('/settings/key', { method: 'DELETE' }),
  history: () => request('/chat/history'),
  clearHistory: () => request('/chat/history', { method: 'DELETE' }),
  ask: (message) => request('/chat', { method: 'POST', body: { message } }),
  // Streams the answer: onToken(text) is called as words arrive; resolves with the final saved message.
  async askStream(message, onToken) {
    let res;
    try {
      res = await fetch(`${BASE}/api/chat/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({ message }),
      });
    } catch {
      throw new Error('Cannot reach the server. Check your connection and try again.');
    }
    if (res.status === 401) onUnauthorized();
    if (!res.ok || !res.body) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let final = null;
    const handle = (line) => {
      if (!line.startsWith('data:')) return;
      const evt = JSON.parse(line.slice(5));
      if (evt.t) onToken(evt.t);
      if (evt.done) final = evt.done;
      if (evt.error) {
        const err = new Error(evt.error);
        err.code = evt.code;
        if (POPUP_CODES.includes(evt.code)) onAiProblem({ code: evt.code, message: evt.error });
        throw err;
      }
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        handle(buf.slice(0, nl).trim());
        buf = buf.slice(nl + 1);
      }
    }
    if (buf.trim()) handle(buf.trim());
    if (!final) throw new Error('The answer was interrupted. Please try again.');
    return final;
  },
  async openPdf(id) {
    const res = await fetch(`${BASE}/api/documents/${id}/file`, { headers: { Authorization: `Bearer ${getToken()}` } });
    if (!res.ok) throw new Error('Could not open this PDF.');
    const url = URL.createObjectURL(await res.blob());
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  },
};
