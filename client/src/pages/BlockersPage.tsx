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
import { releaseBadge, type Blocker, type Release } from '../types';

const EMPTY_META: PageMeta = { page: 1, pageSize: 10, total: 0, totalPages: 1 };

export default function BlockersPage() {
  const { user } = useAuth();
  const manager = user!.role === 'manager' || user!.role === 'admin';
  const [rows, setRows] = useState<Blocker[] | null>(null);
  const [meta, setMeta] = useState<PageMeta>(EMPTY_META);
  // Deep links (?status=&severity=&release=) initialise the filters.
  const [searchParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState(() => searchParams.get('status') ?? '');
  const [severity, setSeverity] = useState(() => searchParams.get('severity') ?? '');
  const [releaseId, setReleaseId] = useState(() => searchParams.get('release') ?? '');
  const [releases, setReleases] = useState<Release[]>([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showReport, setShowReport] = useState(false);
  const [resolveTarget, setResolveTarget] = useState<Blocker | null>(null);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: '10' });
      if (status) params.set('status', status);
      if (severity) params.set('severity', severity);
      if (releaseId) params.set('releaseId', releaseId);
      const result = await api.list<Blocker>(`/api/blockers?${params.toString()}`);
      setRows(result.data);
      setMeta(result.meta);
      setError('');
    } catch (err) {
      setError(errorMessage(err));
      setRows([]);
    }
  }, [page, status, severity, releaseId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Release picker for the report modal (any user may report a blocker).
  useEffect(() => {
    if (!showReport && releases.length > 0) return;
    api
      .list<Release>('/api/releases?pageSize=100')
      .then((result) => setReleases(result.data))
      .catch((err) => setError(errorMessage(err)));
  }, [showReport, releases.length]);

  const onReport = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      const created = await api.post<Blocker>(`/api/releases/${String(form.get('releaseId'))}/blockers`, {
        title: String(form.get('title')),
        severity: String(form.get('severity'))
      });
      setShowReport(false);
      setError('');
      setSuccess(`Blocker “${created.title}” reported.`);
      setPage(1);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const onResolve = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!resolveTarget) return;
    const form = new FormData(event.currentTarget);
    try {
      await api.patch<Blocker>(`/api/blockers/${resolveTarget.id}`, {
        status: 'resolved',
        resolution: String(form.get('resolution'))
      });
      setResolveTarget(null);
      setError('');
      setSuccess('Blocker resolved.');
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const onReopen = async (blocker: Blocker) => {
    try {
      await api.patch<Blocker>(`/api/blockers/${blocker.id}`, { status: 'open' });
      setError('');
      setSuccess('Blocker reopened.');
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <>
      <div className="page-header">
        <div>
          <h1>Blockers</h1>
          <p className="muted">
            Everything standing between a release and its ship date — anyone can raise one, managers
            clear them.
          </p>
        </div>
        <div className="page-actions">
          <button className="btn btn-primary" id="btn-report-blocker" onClick={() => setShowReport(true)}>
            Report blocker
          </button>
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />
      <SuccessBanner message={success} onDismiss={() => setSuccess('')} />

      <div className="card">
        <div className="card-header">
          <div className="filters">
            <select
              id="filter-status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by status"
            >
              <option value="">Any status</option>
              <option value="open">Open</option>
              <option value="resolved">Resolved</option>
            </select>
            <select
              id="filter-severity"
              value={severity}
              onChange={(e) => {
                setSeverity(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by severity"
            >
              <option value="">Any severity</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
            <select
              id="filter-release"
              value={releaseId}
              onChange={(e) => {
                setReleaseId(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by release"
            >
              <option value="">Any release</option>
              {releases.map((release) => (
                <option key={release.id} value={release.id}>
                  {release.name} ({release.version})
                </option>
              ))}
            </select>
          </div>
        </div>

        {rows === null ? (
          <LoadingBlock label="Loading blockers" />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No blockers"
            hint={status || severity || releaseId ? 'Nothing matches these filters.' : 'Raise one if something is in the way.'}
            action={
              <button className="btn btn-primary" onClick={() => setShowReport(true)}>
                Report blocker
              </button>
            }
          />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Blocker</th>
                  <th>Release</th>
                  <th>Severity</th>
                  <th>Status</th>
                  <th>Raised by</th>
                  {manager && <th>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      {row.title}
                      {row.status === 'resolved' && row.resolution && (
                        <span className="cell-sub">Resolved: {row.resolution}</span>
                      )}
                    </td>
                    <td>
                      <Link to={`/releases/${row.release_id}`}>
                        {row.release_name} {row.release_version}
                      </Link>
                    </td>
                    <td>
                      <Badge kind={row.severity === 'critical' ? 'danger' : row.severity === 'high' ? 'warning' : row.severity === 'medium' ? 'info' : 'muted'}>
                        {row.severity}
                      </Badge>
                    </td>
                    <td>
                      <Badge kind={releaseBadge(row.status)}>{row.status}</Badge>
                    </td>
                    <td className="cell-sub">{row.reporter_name}</td>
                    {manager && (
                      <td>
                        {row.status === 'open' ? (
                          <button
                            className="btn btn-ghost btn-sm"
                            id={`btn-resolve-${row.id}`}
                            onClick={() => setResolveTarget(row)}
                          >
                            Resolve
                          </button>
                        ) : (
                          <button
                            className="btn btn-ghost btn-sm"
                            id={`btn-reopen-${row.id}`}
                            onClick={() => void onReopen(row)}
                          >
                            Reopen
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination meta={meta} onChange={setPage} />
      </div>

      {showReport && (
        <Modal title="Report a blocker" onClose={() => setShowReport(false)}>
          <ErrorBanner message={error} onDismiss={() => setError('')} />
          <form onSubmit={onReport} id="form-blocker">
            <Field label="Release" htmlFor="releaseId" required>
              <select id="releaseId" name="releaseId" required defaultValue={releaseId}>
                <option value="" disabled>
                  Choose a release…
                </option>
                {releases
                  .filter((release) => release.status === 'draft' || release.status === 'in_progress')
                  .map((release) => (
                    <option key={release.id} value={release.id}>
                      {release.name} ({release.version})
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="What is in the way?" htmlFor="title" required>
              <input id="title" name="title" required minLength={3} maxLength={160} />
            </Field>
            <Field label="Severity" htmlFor="severity" required>
              <select id="severity" name="severity" defaultValue="medium" required>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </Field>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setShowReport(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" id="btn-save-blocker">
                Report blocker
              </button>
            </div>
          </form>
        </Modal>
      )}

      {resolveTarget && (
        <Modal title="Resolve blocker" onClose={() => setResolveTarget(null)}>
          <ErrorBanner message={error} onDismiss={() => setError('')} />
          <form onSubmit={onResolve} id="form-resolve">
            <p className="muted">
              {resolveTarget.title} · {resolveTarget.severity}
            </p>
            <Field
              label="Resolution"
              htmlFor="resolution"
              hint="How was it cleared? At least 3 characters."
              required
            >
              <textarea id="resolution" name="resolution" rows={3} required minLength={3} maxLength={1000} />
            </Field>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setResolveTarget(null)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" id="btn-save-resolution">
                Mark resolved
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
