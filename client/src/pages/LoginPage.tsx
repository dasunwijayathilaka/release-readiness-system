import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorMessage } from '../api';
import { useAuth } from '../auth';
import { ErrorBanner, Field } from '../components/ui';

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await login(email.trim(), password);
      navigate('/', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="full-center" style={{ background: 'linear-gradient(160deg, #ffe4e6 0%, #ccfbf1 100%)' }}>
      <div className="card" style={{ width: '100%', maxWidth: 420, padding: 28 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
          <span className="brand-mark">R</span>
          <h1 style={{ margin: 0, fontSize: '1.25rem' }}>Release Readiness</h1>
        </div>
        <p className="muted" style={{ marginBottom: 18 }}>
          Plan releases, complete readiness checks, resolve blockers, and track deployments.
        </p>
        <ErrorBanner message={error} onDismiss={() => setError('')} />
        <form onSubmit={onSubmit} noValidate>
          <Field label="Email" htmlFor="email" required>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <Field label="Password" htmlFor="password" required>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
        <p className="muted" style={{ fontSize: '0.8rem', marginTop: 16 }}>
          Local development build. Accounts are created by the seed script described in the README.
        </p>
      </div>
    </div>
  );
}
