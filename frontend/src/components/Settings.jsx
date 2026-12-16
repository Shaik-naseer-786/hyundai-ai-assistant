import { useState } from 'react';
import { api } from '../api.js';

const HELP = {
  gemini: { label: 'Google Gemini', url: 'https://aistudio.google.com/app/apikey', ph: 'AIza…', note: 'Free tier available.' },
  openai: { label: 'OpenAI', url: 'https://platform.openai.com/api-keys', ph: 'sk-…', note: 'Paid usage.' },
};

export default function Settings({ initial, onClose, onChange }) {
  const [provider, setProvider] = useState(initial?.provider || 'gemini');
  const [apiKey, setApiKey] = useState('');
  const [chatModel, setChatModel] = useState(initial?.chatModel || '');
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const help = HELP[provider];

  async function save(e) {
    e.preventDefault();
    setError('');
    setOk('');
    setBusy(true);
    try {
      const s = await api.saveSettings({ provider, apiKey, chatModel });
      setState(s);
      onChange(s);
      setApiKey('');
      setOk(
        s.reindexing
          ? `Saved. Because the provider changed, ${s.reindexing} brochure(s) are being re-indexed automatically. No need to upload again.`
          : 'Saved. Your key was verified and stored encrypted. Your uploaded brochures keep working as they are.'
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm('Remove your key and go back to the shared default key?')) return;
    setBusy(true);
    setError('');
    setOk('');
    try {
      const s = await api.removeKey();
      setState(s);
      onChange(s);
      setOk(
        s.reindexing
          ? `Key removed. Using the shared default key. ${s.reindexing} brochure(s) are being re-indexed automatically.`
          : s.serverFallback
            ? 'Key removed. The app now uses the shared default key.'
            : 'Key removed.'
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-wrap" role="dialog" aria-modal="true" aria-label="Settings" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal" onSubmit={save}>
        <div className="docs-head">
          <h2>AI settings</h2>
          <button type="button" className="icon-btn dark" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <p className="muted">
          Add your own API key if you like. It is used first. If you have no key, or you remove it, the app uses the shared default key.
          {state?.hasKey ? ' You are using your own key now.' : state?.serverFallback ? ' You are using the shared default key now.' : ''}
        </p>

        <label>
          Provider
          <select value={provider} onChange={(e) => setProvider(e.target.value)}>
            {Object.entries(HELP).map(([k, v]) => (
              <option key={k} value={k}>{v.label}</option>
            ))}
          </select>
        </label>

        <label>
          API key
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={state?.hasKey && state.provider === provider ? `Saved ${state.keyHint} (leave empty to keep)` : help.ph}
          />
          <small className="muted">
            Get a key at{' '}
            <a href={help.url} target="_blank" rel="noopener noreferrer">{help.url.replace('https://', '')}</a>. {help.note}
          </small>
        </label>

        <label>
          Chat model <span className="muted">(optional)</span>
          <input value={chatModel} onChange={(e) => setChatModel(e.target.value)} placeholder="Leave empty for the default" />
        </label>

        <div className="secure">
          Your key is verified, then stored <strong>encrypted</strong> on the server. It is never shown again or sent back to the
          browser. Changing the key keeps your brochures. If you switch provider, they are re-indexed automatically.
        </div>

        {error && <div className="alert" role="alert">{error}</div>}
        {ok && <div className="success" role="status">{ok}</div>}

        <div className="modal-actions">
          {state?.hasKey && (
            <button type="button" className="btn danger" onClick={remove} disabled={busy}>Remove my key</button>
          )}
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>Close</button>
          <button className="btn primary" disabled={busy || (!apiKey && !state?.hasKey)}>
            {busy ? 'Checking key…' : 'Save'}
          </button>
        </div>
      </form>
    </div>
  );
}
