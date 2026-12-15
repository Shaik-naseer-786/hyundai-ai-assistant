import { useRef, useState } from 'react';
import { api } from '../api.js';

const fmtSize = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const fmtDate = (d) =>
  new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const STATUS = {
  processing: { label: 'Processing', cls: 'warn' },
  ready: { label: 'Ready', cls: 'ok' },
  failed: { label: 'Failed', cls: 'bad' },
};

export default function Documents({ docs, knownModels, reload, onClose, aiReady, openSettings }) {
  const inputRef = useRef(null);
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [drag, setDrag] = useState(false);

  async function upload(files) {
    if (!files?.length) return;
    setError('');
    setBusy(true);
    try {
      await api.uploadDocs(files, model);
      await reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  async function remove(d) {
    if (!window.confirm(`Delete "${d.name}"? Its indexed content will be removed too.`)) return;
    try {
      await api.deleteDoc(d.id);
      await reload();
    } catch (e) {
      setError(e.message);
    }
  }

  async function retry(d) {
    try {
      await api.reprocessDoc(d.id);
      await reload();
    } catch (e) {
      setError(e.message);
    }
  }

  async function open(d) {
    try {
      await api.openPdf(d.id);
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <div className="docs">
      <div className="docs-head">
        <h2>Documents</h2>
        <button className="icon-btn only-mobile" onClick={onClose} aria-label="Close">✕</button>
      </div>

      <div
        className={`drop ${drag ? 'drag' : ''}`}
        onDragOver={(e) => (e.preventDefault(), setDrag(true))}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => (e.preventDefault(), setDrag(false), upload(e.dataTransfer.files))}
      >
        <p>
          <strong>Drop PDF brochures here</strong>
          <br />
          <span className="muted">or choose files (max 40 MB each)</span>
        </p>
        <label className="field-inline">
          Vehicle model
          <select value={model} onChange={(e) => setModel(e.target.value)}>
            <option value="">Auto-detect</option>
            {knownModels.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
        <input ref={inputRef} type="file" accept="application/pdf,.pdf" multiple hidden onChange={(e) => upload(e.target.files)} />
        <button className="btn primary" disabled={busy} onClick={() => inputRef.current?.click()}>
          {busy ? 'Uploading…' : 'Upload PDF'}
        </button>
      </div>

      {!aiReady && (
        <div className="notice">
          Add your AI API key in <button className="link" onClick={openSettings}>Settings</button> to process brochures.
        </div>
      )}
      {error && <div className="alert" role="alert">{error}</div>}

      <ul className="doc-list">
        {docs.length === 0 && <li className="empty">No brochures yet. Upload your first one above.</li>}
        {docs.map((d) => {
          const s = STATUS[d.status];
          return (
            <li key={d.id} className="doc">
              <div className="doc-top">
                <span className="doc-name" title={d.name}>{d.name}</span>
                <span className={`badge ${s.cls}`}>
                  {d.status === 'processing' && <i className="spin" />}
                  {s.label}
                </span>
              </div>
              <dl className="doc-meta">
                <div><dt>Model</dt><dd>{d.vehicleModel}</dd></div>
                <div><dt>Uploaded</dt><dd>{fmtDate(d.uploadedAt)}</dd></div>
                <div><dt>Size</dt><dd>{fmtSize(d.size)}{d.pages ? ` · ${d.pages} pages` : ''}</dd></div>
              </dl>
              {d.status === 'failed' && <p className="doc-error">{d.error || 'Processing failed.'}</p>}
              <div className="doc-actions">
                <button className="btn small" onClick={() => open(d)}>View</button>
                {d.status === 'failed' && <button className="btn small" onClick={() => retry(d)}>Retry</button>}
                <button className="btn small danger" onClick={() => remove(d)}>Delete</button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
