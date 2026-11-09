import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, errorMessage, type PageMeta } from '../api';
import {
  Badge,
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  Pagination
} from '../components/ui';
import { releaseBadge, type Deployment, type Environment } from '../types';

const EMPTY_META: PageMeta = { page: 1, pageSize: 10, total: 0, totalPages: 1 };

const ENVS: Environment[] = ['staging', 'uat', 'production'];

export default function DeploymentsPage() {
  const [rows, setRows] = useState<Deployment[] | null>(null);
  const [meta, setMeta] = useState<PageMeta>(EMPTY_META);
  // Deep links (?environment=&status=) initialise the filters.
  const [searchParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const [environment, setEnvironment] = useState(() => searchParams.get('environment') ?? '');
  const [status, setStatus] = useState(() => searchParams.get('status') ?? '');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: '10' });
      if (environment) params.set('environment', environment);
      if (status) params.set('status', status);
      const result = await api.list<Deployment>(`/api/deployments?${params.toString()}`);
      setRows(result.data);
      setMeta(result.meta);
      setError('');
    } catch (err) {
      setError(errorMessage(err));
      setRows([]);
    }
  }, [page, environment, status]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <div className="page-header">
        <div>
          <h1>Deployments</h1>
          <p className="muted">
            Rollout history across environments. Record new deployments from a release page — a
            production cut requires every gate to be green.
          </p>
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      <div className="card">
        <div className="card-header">
          <div className="filters">
            <select
              id="filter-environment"
              value={environment}
              onChange={(e) => {
                setEnvironment(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by environment"
            >
              <option value="">Any environment</option>
              {ENVS.map((env) => (
                <option key={env} value={env}>
                  {env}
                </option>
              ))}
            </select>
            <select
              id="filter-status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by outcome"
            >
              <option value="">Any outcome</option>
              <option value="succeeded">Succeeded</option>
              <option value="failed">Failed</option>
            </select>
          </div>
        </div>

        {rows === null ? (
          <LoadingBlock label="Loading deployments" />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No deployments"
            hint={environment || status ? 'Nothing matches these filters.' : 'Record one from a release page.'}
          />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Release</th>
                  <th>Environment</th>
                  <th>Outcome</th>
                  <th>Commit</th>
                  <th>By</th>
                  <th>When</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <Link to={`/releases/${row.release_id}`}>
                        {row.release_name} {row.release_version}
                      </Link>
                    </td>
                    <td>
                      <Badge kind={releaseBadge(row.environment)}>{row.environment}</Badge>
                    </td>
                    <td>
                      <Badge kind={releaseBadge(row.status)}>{row.status}</Badge>
                    </td>
                    <td className="cell-sub">{row.commit_sha ?? '—'}</td>
                    <td className="cell-sub">{row.deployed_by_name ?? '—'}</td>
                    <td className="cell-sub">{new Date(row.deployed_at).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination meta={meta} onChange={setPage} />
      </div>
    </>
  );
}
