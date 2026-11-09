import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import {
  Badge,
  ErrorBanner,
  Field,
  LoadingBlock,
  Modal,
  SuccessBanner
} from '../components/ui';
import type { SafeUser } from '../types';

const ROLE_OPTIONS = ['engineer', 'manager', 'admin'] as const;

export default function UsersPage() {
  const { user: me } = useAuth();
  const [rows, setRows] = useState<SafeUser[] | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<SafeUser | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setRows(await api.get<SafeUser[]>('/api/auth/users'));
      setError('');
    } catch (err) {
      setError(errorMessage(err));
      setRows([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const onCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    try {
      await api.post<SafeUser>('/api/auth/users', {
        email: String(form.get('email')),
        password: String(form.get('password')),
        displayName: String(form.get('displayName')),
        role: String(form.get('role'))
      });
      setShowCreate(false);
      setSuccess('Account created.');
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const onEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editing) return;
    const form = new FormData(event.currentTarget);
    const body: Record<string, unknown> = {
      displayName: String(form.get('displayName')),
      role: String(form.get('role')),
      isActive: form.get('isActive') === 'on'
    };
    const password = String(form.get('password') ?? '');
    if (password) body.password = password;
    setBusy(true);
    try {
      await api.patch<SafeUser>(`/api/auth/users/${editing.id}`, body);
      setEditing(null);
      setSuccess('Account updated.');
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (rows === null) return <LoadingBlock label="Loading users" />;

  return (
    <>
      <div className="page-header">
        <div>
          <h1>Users</h1>
          <p className="muted">Accounts on this desk — roles decide what each person can do.</p>
        </div>
        <div className="page-actions">
          <button className="btn btn-primary" id="btn-new-user" onClick={() => setShowCreate(true)}>
            New account
          </button>
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />
      <SuccessBanner message={success} onDismiss={() => setSuccess('')} />

      <div className="card">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Status</th>
                <th className="row-actions">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className="cell-title">{row.displayName}</td>
                  <td>{row.email}</td>
                  <td>
                    <Badge kind={row.role === 'admin' ? 'danger' : row.role === 'manager' ? 'info' : 'muted'}>
                      {row.role}
                    </Badge>
                  </td>
                  <td>
                    <Badge kind={row.isActive ? 'success' : 'muted'}>
                      {row.isActive ? 'active' : 'disabled'}
                    </Badge>
                  </td>
                  <td>
                    <div className="row-actions">
                      <button
                        className="btn btn-ghost btn-sm"
                        id={`btn-edit-user-${row.id}`}
                        onClick={() => setEditing(row)}
                      >
                        Edit
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {showCreate && (
        <Modal title="New account" onClose={() => setShowCreate(false)}>
          <ErrorBanner message={error} onDismiss={() => setError('')} />
          <form onSubmit={onCreate} id="form-user">
            <Field label="Display name" htmlFor="displayName" required>
              <input id="displayName" name="displayName" required minLength={2} maxLength={120} />
            </Field>
            <Field label="Email" htmlFor="email" required>
              <input id="email" name="email" type="email" required autoComplete="off" />
            </Field>
            <Field label="Password" htmlFor="password" hint="At least 8 characters." required>
              <input
                id="password"
                name="password"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
              />
            </Field>
            <Field label="Role" htmlFor="role" required>
              <select id="role" name="role" defaultValue="engineer" required>
                {ROLE_OPTIONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </Field>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setShowCreate(false)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" id="btn-save-user" disabled={busy}>
                {busy ? 'Creating…' : 'Create account'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {editing && (
        <Modal title={`Edit ${editing.displayName}`} onClose={() => setEditing(null)}>
          <ErrorBanner message={error} onDismiss={() => setError('')} />
          <form onSubmit={onEdit} id="form-edit-user">
            <Field label="Display name" htmlFor="displayName" required>
              <input
                id="displayName"
                name="displayName"
                required
                minLength={2}
                maxLength={120}
                defaultValue={editing.displayName}
              />
            </Field>
            <Field label="Role" htmlFor="role" required>
              <select id="role" name="role" defaultValue={editing.role} required>
                {ROLE_OPTIONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="New password" htmlFor="password" hint="Leave blank to keep the current one.">
              <input
                id="password"
                name="password"
                type="password"
                minLength={8}
                autoComplete="new-password"
              />
            </Field>
            <div className="field">
              <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input
                  name="isActive"
                  type="checkbox"
                  style={{ width: 'auto' }}
                  defaultChecked={editing.isActive}
                  disabled={editing.id === me!.id}
                />
                Account active
                {editing.id === me!.id && (
                  <span className="muted" style={{ fontSize: '0.8rem' }}>(you cannot deactivate yourself)</span>
                )}
              </label>
            </div>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" id="btn-save-user-edit" disabled={busy}>
                {busy ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
