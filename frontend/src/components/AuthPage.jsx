import { useState } from 'react';
import { api } from '../api.js';

export default function AuthPage({ onAuth }) {
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const fn = mode === 'login' ? api.login : api.register;
      const data = await fn(form);
      onAuth(data.token, data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-wrap">
      <div className="auth-hero">
        <span className="logo big">H</span>
        <h1>Hyundai Automotive Assistant</h1>
        <p>
          Upload Hyundai brochures and ask anything: full feature lists, variant differences, model
          comparisons and recommendations. Every answer is grounded in your documents, with page references.
        </p>
        <ul>
          <li>Retrieval-augmented answers with sources</li>
          <li>Side-by-side comparison tables</li>
          <li>Clear "not in the brochure" answers, no guessing</li>
        </ul>
      </div>
      <form className="auth-card" onSubmit={submit}>
        <h2>{mode === 'login' ? 'Welcome back' : 'Create your account'}</h2>
        <p className="muted">{mode === 'login' ? 'Sign in to continue.' : 'It only takes a moment.'}</p>
        {mode === 'register' && (
          <label>
            Name
            <input value={form.name} onChange={set('name')} placeholder="Your name" autoComplete="name" />
          </label>
        )}
        <label>
          Email
          <input type="email" required value={form.email} onChange={set('email')} placeholder="you@example.com" autoComplete="email" />
        </label>
        <label>
          Password
          <input
            type="password"
            required
            minLength={mode === 'register' ? 8 : undefined}
            value={form.password}
            onChange={set('password')}
            placeholder={mode === 'register' ? 'At least 8 characters' : 'Your password'}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          />
        </label>
        {error && <div className="alert" role="alert">{error}</div>}
        <button className="btn primary full" disabled={busy}>
          {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
        </button>
        <p className="switch">
          {mode === 'login' ? "Don't have an account?" : 'Already registered?'}{' '}
          <button type="button" className="link" onClick={() => (setMode(mode === 'login' ? 'register' : 'login'), setError(''))}>
            {mode === 'login' ? 'Create one' : 'Sign in'}
          </button>
        </p>
      </form>
    </div>
  );
}
