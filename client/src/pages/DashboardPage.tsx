import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { DonutChart, ProgressBar } from '../components/charts';
import { Badge, ErrorBanner, LoadingBlock, StatCard } from '../components/ui';
import {
  describeEvent,
  isOverdue,
  releaseBadge,
  type DashboardData,
  type Release
} from '../types';

const STATUS_COLORS: Record<string, string> = {
  draft: 'var(--muted, #8b93a7)',
  in_progress: 'var(--info, #3b82f6)',
  released: 'var(--success, #16a34a)',
  cancelled: 'var(--danger, #dc2626)'
};

const SEVERITY_COLORS: Record<string, string> = {
  critical: 'var(--danger, #dc2626)',
  high: 'var(--warning, #d97706)',
  medium: 'var(--info, #3b82f6)',
  low: 'var(--muted, #8b93a7)'
};

function readinessPct(release: Release): number {
  const r = release.readiness;
  if (!r) return 0;
  if (r.requiredTotal === 0) return 1;
  return r.requiredDone / r.requiredTotal;
}

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .get<DashboardData>('/api/dashboard')
      .then((result) => {
        setData(result);
        setError('');
      })
      .catch((err) => setError(errorMessage(err)));
  }, []);

  if (error && !data) return <ErrorBanner message={error} />;
  if (!data) return <LoadingBlock label="Loading dashboard" />;

  const { stats, severity, atRisk, upcoming, chartStatus, recentEvents } = data;

  return (
    <>
      <div className="page-header">
        <div>
          <h1>Release readiness overview</h1>
          <p className="muted">
            What is shipping, what is blocked and what still needs a sign-off.
          </p>
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      <div className="stat-grid">
        <StatCard label="Releases" value={stats.totalReleases} hint="on the board" />
        <StatCard
          label="Ready to ship"
          value={stats.readyCount}
          hint="all gates green"
          tone={stats.readyCount > 0 ? 'success' : 'default'}
        />
        <StatCard
          label="At risk"
          value={stats.atRiskCount}
          hint="due within 14 days, not ready"
          tone={stats.atRiskCount > 0 ? 'danger' : 'success'}
        />
        <StatCard
          label="Open blockers"
          value={stats.openBlockers}
          hint="across all releases"
          tone={stats.openBlockers > 0 ? 'warning' : 'success'}
        />
        <StatCard
          label="My open items"
          value={stats.myOpenItems}
          hint="checklist assigned to you"
          tone={stats.myOpenItems > 0 ? 'info' : 'default'}
        />
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h2>Releases by status</h2>
          </div>
          <DonutChart
            centerLabel="releases"
            slices={chartStatus.map((slice) => ({
              label: slice.status.replace('_', ' '),
              value: slice.count,
              color: STATUS_COLORS[slice.status] ?? '#8b93a7'
            }))}
          />
        </div>

        <div className="card">
          <div className="card-header">
            <h2>Open blockers by severity</h2>
          </div>
          {severity.length === 0 ? (
            <p className="muted" id="no-blockers">
              No open blockers — nothing is standing in the way.
            </p>
          ) : (
            <DonutChart
              centerLabel="blockers"
              slices={severity.map((slice) => ({
                label: slice.severity,
                value: slice.count,
                color: SEVERITY_COLORS[slice.severity] ?? '#8b93a7'
              }))}
            />
          )}
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h2>At risk</h2>
          </div>
          {atRisk.length === 0 ? (
            <p className="muted" id="at-risk-empty">
              Nothing is at risk right now.
            </p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Release</th>
                    <th>Target</th>
                    <th>Blocking</th>
                  </tr>
                </thead>
                <tbody id="at-risk-list">
                  {atRisk.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <Link to={`/releases/${row.id}`}>{row.name}</Link>
                        <span className="cell-sub">{row.version}</span>
                      </td>
                      <td className={`cell-nowrap${isOverdue(row) ? ' text-danger' : ''}`}>
                        {row.target_date}
                      </td>
                      <td className="cell-sub">
                        {row.readiness && row.readiness.reasons.length > 0
                          ? row.readiness.reasons.join(' · ')
                          : 'awaiting production deploy'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <h2>Upcoming</h2>
          </div>
          {upcoming.length === 0 ? (
            <p className="muted">No open releases.</p>
          ) : (
            <ul className="activity-list" id="upcoming-list">
              {upcoming.map((row) => (
                <li key={row.id}>
                  <span>
                    <Link to={`/releases/${row.id}`}>{row.name}</Link>{' '}
                    <Badge kind={releaseBadge(row.status)}>{row.status.replace('_', ' ')}</Badge>
                  </span>
                  <span className="muted" style={{ fontSize: '0.82rem' }}>
                    target {row.target_date}
                  </span>
                  <div className="readiness-cell" style={{ marginTop: 6 }}>
                    <ProgressBar value={readinessPct(row)} label="Checklist" />
                    <Badge kind={row.readiness?.ready ? 'success' : 'warning'}>
                      {row.readiness?.ready ? 'ready' : 'not ready'}
                    </Badge>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2>Recent activity</h2>
        </div>
        {recentEvents.length === 0 ? (
          <p className="muted">No activity yet.</p>
        ) : (
          <ul className="activity-list" id="recent-events">
            {recentEvents.map((event) => (
              <li key={event.id}>
                <span>
                  <Link to={`/releases/${event.release_id}`}>{event.release_name}</Link> —{' '}
                  {describeEvent(event)}
                </span>
                <span className="muted" style={{ fontSize: '0.82rem' }}>
                  {event.actor_name ?? 'system'} · {new Date(event.created_at).toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
