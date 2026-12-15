import { useEffect, useState, useCallback } from 'react';
import { api, getToken, setToken, setUnauthorizedHandler, setAiProblemHandler } from './api.js';
import AuthPage from './components/AuthPage.jsx';
import Documents from './components/Documents.jsx';
import Chat from './components/Chat.jsx';
import Settings from './components/Settings.jsx';
import KeyProblem from './components/KeyProblem.jsx';

export default function App() {
  const [user, setUser] = useState(null);
  const [booting, setBooting] = useState(!!getToken());
  const [docs, setDocs] = useState([]);
  const [knownModels, setKnownModels] = useState([]);
  const [panelOpen, setPanelOpen] = useState(false);
  const [settings, setSettings] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [aiProblem, setAiProblem] = useState(null);

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
    setDocs([]);
    setSettings(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    setAiProblemHandler(setAiProblem);
    if (!getToken()) return;
    api
      .me()
      .then((d) => setUser(d.user))
      .catch(() => setToken(null))
      .finally(() => setBooting(false));
  }, [logout]);

  const loadDocs = useCallback(async () => {
    try {
      const d = await api.listDocs();
      setDocs(d.documents);
      setKnownModels(d.knownModels);
    } catch {
      /* surfaced elsewhere */
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    loadDocs();
    api.getSettings().then(setSettings).catch(() => {});
  }, [user, loadDocs]);

  // poll while any document is still being processed
  useEffect(() => {
    if (!docs.some((d) => d.status === 'processing')) return;
    const t = setInterval(loadDocs, 2500);
    return () => clearInterval(t);
  }, [docs, loadDocs]);

  if (booting) return <div className="boot">Loading…</div>;
  if (!user) return <AuthPage onAuth={(token, u) => (setToken(token), setUser(u))} />;

  const readyCount = docs.filter((d) => d.status === 'ready').length;

  return (
    <div className="app">
      <header className="topbar">
        <button className="icon-btn only-mobile" onClick={() => setPanelOpen(true)} aria-label="Open documents">
          <span className="burger" />
        </button>
        <div className="brand">
          <span className="logo">H</span>
          <div>
            <strong>Hyundai Automotive Assistant</strong>
            <small>{readyCount ? `${readyCount} brochure${readyCount > 1 ? 's' : ''} indexed` : 'Upload a brochure to begin'}</small>
          </div>
        </div>
        <div className="user">
          <span className="user-email">{user.name || user.email}</span>
          <button className="btn ghost" onClick={() => setSettingsOpen(true)}>
            Settings{settings && !settings.hasKey && !settings.serverFallback ? ' •' : ''}
          </button>
          <button className="btn ghost" onClick={logout}>
            Sign out
          </button>
        </div>
      </header>
      <div className="body">
        <aside className={`panel ${panelOpen ? 'open' : ''}`}>
          <Documents docs={docs} knownModels={knownModels} reload={loadDocs} onClose={() => setPanelOpen(false)} aiReady={settings ? settings.aiReady : true} openSettings={() => setSettingsOpen(true)} />
        </aside>
        {panelOpen && <div className="scrim" onClick={() => setPanelOpen(false)} />}
        <main className="main">
          <Chat docs={docs} readyCount={readyCount} openDocs={() => setPanelOpen(true)} aiReady={settings ? settings.aiReady : true} openSettings={() => setSettingsOpen(true)} />
        </main>
      </div>
      {aiProblem && (
        <KeyProblem
          problem={aiProblem}
          onClose={() => setAiProblem(null)}
          onAddKey={() => (setAiProblem(null), setSettingsOpen(true))}
        />
      )}
      {settingsOpen && (
        <Settings
          initial={settings}
          onClose={() => setSettingsOpen(false)}
          onChange={(s) => {
            setSettings(s);
            if (s.reindexing) loadDocs();
          }}
        />
      )}
    </div>
  );
}
