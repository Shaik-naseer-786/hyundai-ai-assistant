const TOKEN_KEY = 'hyundai_token';
// Empty = same origin (local dev proxy / single-service deploy). On Vercel set VITE_API_URL to the backend URL.
const BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => (onUnauthorized = fn);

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
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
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
  async openPdf(id) {
    const res = await fetch(`${BASE}/api/documents/${id}/file`, { headers: { Authorization: `Bearer ${getToken()}` } });
    if (!res.ok) throw new Error('Could not open this PDF.');
    const url = URL.createObjectURL(await res.blob());
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  },
};
