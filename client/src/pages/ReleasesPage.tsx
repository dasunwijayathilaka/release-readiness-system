import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, errorMessage, type PageMeta } from '../api';
import { useAuth } from '../auth';
import {
  Badge,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingBlock,
  Modal,
  Pagination,
  SuccessBanner
} from '../components/ui';
import { ProgressBar } from '../components/charts';
import { isOverdue, releaseBadge, type Release, type ReleaseStatus } from '../types';

const STATUS_FILTERS: Array<{ value: ReleaseStatus | ''; label: string }> = [
  { value: '', label: 'Any status' },
  { value: 'draft', label: 'Draft' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'released', label: 'Released' },
  { value: 'cancelled', label: 'Cancelled' }
];

const EMPTY_META: PageMeta = { page: 1, pageSize: 10, total: 0, totalPages: 1 };

function defaultTargetDate(): string {
  return new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
}

export default function ReleasesPage() {
  const { user } = useAuth();
  const manager = user!.role === 'manager' || user!.role === 'admin';
  const [rows, setRows] = useState<Release[] | null>(null);
  const [meta, setMeta] = useState<PageMeta>(EMPTY_META);
  // Deep links (?q=&status=) initialise the filters.
  const [searchParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState(() => searchParams.get('status') ?? '');
  const [q, setQ] = useState(() => searchParams.get('q') ?? '');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showCreate, setShowCreate] = useState(false);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: '10' });
      if (status) params.set('status', status);
      if (q.trim()) params.set('q', q.trim());
      const result = await api.list<Release>(`/api/releases?${params.toString()}`);
      setRows(result.data);
      setMeta(result.meta);
      setError('');
    } catch (err) {
      setError(errorMessage(err));
      setRows([]);
    }
  }, [page, status, q]);

  useEffect(() => {
    void load();
  }, [load]);

  const onCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      const created = await api.post<Release>('/api/releases', {
        name: String(form.get('name')),
        version: String(form.get('version')),
        description: String(form.get('description')),
        targetDate: String(form.get('targetDate'))
      });
      setShowCreate(false);
      setError('');
      setSuccess(`Release “${created.version}” created.`);
      setPage(1);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <>
      <div className="page-header">
        <div>
          <h1>Releases</h1>
          <p className="muted">
            Every release on the board with its live readiness — checklist, blockers, sign-offs and
            deploys.
          </p>
        </div>
        <div className="page-actions">
          {manager && (
            <button className="btn btn-primary" id="btn-new-release" onClick={() => setShowCreate(true)}>
              New release
            </button>
          )}
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />
      <SuccessBanner message={success} onDismiss={() => setSuccess('')} />

      <div className="card">
        <div className="card-header">
          <div className="filters">
            <input
              id="filter-q"
              placeholder="Search name or version…"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              aria-label="Search releases"
            />
            <select
              id="filter-status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by status"
            >
              {STATUS_FILTERS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {rows === null ? (
          <LoadingBlock label="Loading releases" />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No releases"
            hint={q || status ? 'Nothing matches these filters.' : 'Create the first release to get started.'}
            action={
              manager ? (
                <button className="btn btn-primary" onClick={() => setShowCreate(true)}>
                  New release
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Release</th>
                  <th>Target</th>
                  <th>Status</th>
                  <th>Readiness</th>
                  <th>Owner</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const readiness = row.readiness;
                  const pct =
                    readiness && readiness.requiredTotal > 0
                      ? readiness.requiredDone / readiness.requiredTotal
                      : readiness
                        ? 1
                        : 0;
                  return (
                    <tr key={row.id}>
                      <td>
                        <Link to={`/releases/${row.id}`}>{row.name}</Link>
                        <span className="cell-sub">{row.version}</span>
                      </td>
                      <td className={`cell-nowrap${isOverdue(row) ? ' text-danger' : ''}`}>{row.target_date}</td>
                      <td>
                        <Badge kind={releaseBadge(row.status)}>{row.status.replace('_', ' ')}</Badge>
                      </td>
                      <td>
                        {readiness ? (
                          <div className="readiness-cell">
                            <ProgressBar value={pct} label="Checklist" />
                            <Badge kind={readiness.ready ? 'success' : 'warning'}>
                              {readiness.ready ? 'ready' : 'not ready'}
                            </Badge>
                          </div>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td>{row.owner_name}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pagination meta={meta} onChange={setPage} />
      </div>

      {showCreate && (
        <Modal title="Plan a release" onClose={() => setShowCreate(false)}>
          <ErrorBanner message={error} onDismiss={() => setError('')} />
          <form onSubmit={onCreate} id="form-release">
            <Field label="Release name" htmlFor="name" required>
              <input id="name" name="name" required minLength={3} maxLength={120} placeholder="Payments Platform 2.5" />
            </Field>
            <Field label="Version" htmlFor="version" hint="Something like v2.4.0 — versions are unique." required>
              <input id="version" name="version" required minLength={3} maxLength={40} placeholder="v2.5.0" />
            </Field>
            <Field
              label="Description"
              htmlFor="description"
              hint="At least 10 characters — what is changing and why it matters."
              required
            >
              <textarea id="description" name="description" rows={3} required minLength={10} maxLength={2000} />
            </Field>
            <Field label="Target date" htmlFor="targetDate" hint="Today or later." required>
              <input
                id="targetDate"
                name="targetDate"
                type="date"
                required
                min={new Date().toISOString().slice(0, 10)}
                defaultValue={defaultTargetDate()}
              />
            </Field>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setShowCreate(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" id="btn-save-release">
                Create release
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
