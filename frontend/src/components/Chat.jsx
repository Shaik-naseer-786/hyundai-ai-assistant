import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { api } from '../api.js';

const SUGGESTIONS = [
  'List all the key features of the Hyundai Alcazar.',
  'Compare the Alcazar and the Creta on engine, safety, comfort and technology.',
  'Compare the different variants of the Alcazar.',
  'I drive mostly in the city with a small family. Should I pick the i20 or the Aura?',
];

function Sources({ sources }) {
  const [open, setOpen] = useState(false);
  if (!sources?.length) return null;
  return (
    <div className="sources">
      <button className="link" onClick={() => setOpen(!open)}>
        {open ? 'Hide' : 'Show'} sources ({sources.length})
      </button>
      {open && (
        <ul>
          {sources.map((s) => (
            <li key={s.id}>
              <span className="chip">{s.id}</span>
              <div>
                <strong>{s.vehicleModel}</strong> · {s.documentName} · page {s.page}
                <p>“{s.snippet}…”</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Bubble({ m }) {
  const [copied, setCopied] = useState(false);
  if (m.role === 'user') return <div className="msg user"><div className="bubble">{m.content}</div></div>;
  const copy = () => {
    navigator.clipboard?.writeText(m.content).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <div className="msg bot">
      <span className="avatar">H</span>
      <div className="bubble">
        <div className="md">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
        </div>
        <Sources sources={m.sources} />
        <div className="msg-foot">
          <button className="link-quiet" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
          {m.model && <span className="model-tag">Answered by {m.model}</span>}
        </div>
      </div>
    </div>
  );
}

export default function Chat({ readyCount, openDocs, aiReady, openSettings }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState(''); // answer text while it is still streaming in
  const [error, setError] = useState('');
  const endRef = useRef(null);
  const taRef = useRef(null);

  useEffect(() => {
    api.history().then((d) => setMessages(d.messages)).catch(() => {});
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, busy, live]);

  // grow the textarea with its content, like ChatGPT
  useEffect(() => {
    const t = taRef.current;
    if (!t) return;
    t.style.height = 'auto';
    t.style.height = `${Math.min(t.scrollHeight, 180)}px`;
  }, [input]);

  async function send(text) {
    const q = (text ?? input).trim();
    if (!q || busy) return;
    setError('');
    setInput('');
    const tmpId = `tmp-${Date.now()}`;
    setMessages((m) => [...m, { id: tmpId, role: 'user', content: q }]);
    setBusy(true);
    try {
      const message = await api.askStream(q, (t) => setLive((x) => x + t));
      setMessages((m) => [...m, message]);
    } catch (e) {
      // keep the app usable: take the unsent question back into the box so nothing is lost
      setMessages((m) => m.filter((x) => x.id !== tmpId));
      setInput(q);
      setError(e.message);
    } finally {
      setLive('');
      setBusy(false);
    }
  }

  async function clear() {
    if (!window.confirm('Clear the whole conversation?')) return;
    await api.clearHistory().catch(() => {});
    setMessages([]);
  }

  return (
    <section className="chat">
      <div className="chat-scroll">
        {messages.length === 0 && (
          <div className="welcome">
            <h2>What would you like to know?</h2>
            <p className="muted">
              {readyCount
                ? 'Ask about specifications, variants, comparisons or get a recommendation.'
                : 'Upload at least one Hyundai brochure to start asking questions.'}
            </p>
            {!aiReady && (
              <div className="notice">
                No AI key yet. Add your Gemini or OpenAI key in <button className="link" onClick={openSettings}>Settings</button>.
              </div>
            )}
            {!readyCount && (
              <button className="btn primary only-mobile" onClick={openDocs}>Upload a brochure</button>
            )}
            <div className="suggest">
              {SUGGESTIONS.map((s) => (
                <button key={s} className="suggest-card" disabled={!readyCount || busy} onClick={() => send(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) => (
          <Bubble key={m.id} m={m} />
        ))}
        {busy && (
          <div className="msg bot">
            <span className="avatar">H</span>
            {live ? (
              <div className="bubble">
                <div className="md"><ReactMarkdown remarkPlugins={[remarkGfm]}>{live}</ReactMarkdown></div>
              </div>
            ) : (
              <div className="bubble typing"><i /><i /><i /></div>
            )}
          </div>
        )}
        {error && <div className="notice inline" role="alert">{error}</div>}
        <div ref={endRef} />
      </div>

      <form className="composer" onSubmit={(e) => (e.preventDefault(), send())}>
        <div className="composer-box">
          <textarea
            ref={taRef}
            rows={1}
            value={input}
            placeholder={readyCount ? 'Ask about a Hyundai model…' : 'Upload a brochure first'}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            disabled={busy}
          />
          <button className="send" disabled={busy || !input.trim()} aria-label="Send">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
          </button>
        </div>
        <div className="composer-foot">
          {messages.length > 0 && <button type="button" className="link-quiet" onClick={clear}>Clear conversation</button>}
          <span>Answers come only from the uploaded brochures and may contain errors.</span>
        </div>
      </form>
    </section>
  );
}
