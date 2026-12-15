import { useEffect } from 'react';

const TITLES = {
  SERVER_QUOTA: 'The shared demo key is out of quota',
  USER_QUOTA: 'Your API key is out of quota',
  BAD_KEY: 'Your API key was rejected',
  NO_KEY: 'An AI key is needed',
};

const HINTS = {
  SERVER_QUOTA:
    'The free production key used for this demo has reached its limit. Add your own key (Gemini has a free tier) and keep using the app right away. Your uploaded brochures stay as they are.',
  USER_QUOTA: 'Wait a little for the quota to reset, or paste a different key. Your uploaded brochures stay as they are.',
  BAD_KEY: 'Check that the key was copied fully and belongs to the selected provider.',
  NO_KEY: 'Add your own Gemini or OpenAI key to start. It is stored encrypted and never shown again.',
};

export default function KeyProblem({ problem, onClose, onAddKey }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-wrap" role="alertdialog" aria-modal="true" aria-label={TITLES[problem.code]} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal key-problem">
        <div className="kp-icon" aria-hidden="true">!</div>
        <h2>{TITLES[problem.code] || 'AI key problem'}</h2>
        <p>{HINTS[problem.code] || problem.message}</p>
        <div className="modal-actions">
          <button className="btn primary" autoFocus onClick={onAddKey}>Add my API key</button>
          <button className="btn ghost" onClick={onClose}>Not now</button>
        </div>
      </div>
    </div>
  );
}
