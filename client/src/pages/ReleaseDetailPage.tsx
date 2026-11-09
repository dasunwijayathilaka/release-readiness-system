import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError, api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { ProgressBar } from '../components/charts';
import {
  Badge,
  ConfirmDialog,
  ErrorBanner,
  Field,
  LoadingBlock,
  Modal,
  SuccessBanner
} from '../components/ui';
import {
  APPROVAL_AREAS,
  describeEvent,
  isOverdue,
  releaseBadge,
  type ApprovalArea,
  type Blocker,
  type ChecklistCategory,
  type ChecklistItem,
  type Environment,
  type ReleaseDetail,
  type SafeUserLite,
  type TrailEvent
} from '../types';

const CHECKLIST_CATEGORIES: ChecklistCategory[] = ['qa', 'docs', 'security', 'infra', 'comms'];
const ENVIRONMENTS: Environment[] = ['staging', 'uat', 'production'];

/** Gate failures carry a `reasons` array — surface it verbatim. */
function gateMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const details = error.details as { reasons?: string[] } | undefined;
    if (details?.reasons?.length) return `${error.message}: ${details.reasons.join(' · ')}`;
    return error.message;
  }
  return errorMessage(error);
}

export default function ReleaseDetailPage() {
  const { releaseId } = useParams<{ releaseId: string }>();
  const { user } = useAuth();
  const navigate = useNavigate();
  const manager = user!.role === 'manager' || user!.role === 'admin';
  const [release, setRelease] = useState<ReleaseDetail | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);
  const [users, setUsers] = useState<SafeUserLite[]>([]);
  const [showEdit, setShowEdit] = useState(false);
  const [showAddItem, setShowAddItem] = useState(false);
  const [showDeploy, setShowDeploy] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [approveArea, setApproveArea] = useState<ApprovalArea | null>(null);
  const [confirmItem, setConfirmItem] = useState<ChecklistItem | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const load = useCallback(async () => {
    try {
      setRelease(await api.get<ReleaseDetail>(`/api/releases/${releaseId}`));
      setError('');
    } catch (err) {
      setError(gateMessage(err));
    }
  }, [releaseId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Assignee picker for the checklist modal (manager/admin only).
  useEffect(() => {
    if (!showAddItem || !manager) return;
    api
      .get<SafeUserLite[]>('/api/auth/users')
      .then(setUsers)
      .catch(() => setUsers([]));
  }, [showAddItem, manager]);

  /** Every mutation re-reads the release so gates/badges never go stale. */
  const mutate = async (action: () => Promise<unknown>, doneMessage: string) => {
    setBusy(true);
    try {
      await action();
      setError('');
      setSuccess(doneMessage);
      setShowEdit(false);
      setShowAddItem(false);
      setShowDeploy(false);
      setShowReport(false);
      setApproveArea(null);
      setConfirmItem(null);
      await load();
    } catch (err) {
      setError(gateMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const transition = (to: string, label: string) =>
    mutate(() => api.post(`/api/releases/${releaseId}/transitions`, { to }), label);

  const toggleItem = async (item: ChecklistItem) => {
    setBusy(true);
    try {
      await api.patch(`/api/releases/${releaseId}/checklist/${item.id}`, {});
      setError('');
      await load();
    } catch (err) {
      setError(gateMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const onEdit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void mutate(
      () =>
        api.patch(`/api/releases/${releaseId}`, {
          name: String(form.get('name')),
          description: String(form.get('description')),
          targetDate: String(form.get('targetDate'))
        }),
      'Release updated.'
    );
  };

  const onAddItem = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const assigneeId = String(form.get('assigneeId') ?? '');
    void mutate(
      () =>
        api.post(`/api/releases/${releaseId}/checklist`, {
          title: String(form.get('title')),
          category: String(form.get('category')),
          required: form.get('required') === 'on',
          ...(assigneeId ? { assigneeId } : {})
        }),
      'Checklist item added.'
    );
  };

  const onDeploy = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const commitSha = String(form.get('commitSha') ?? '').trim();
    const notes = String(form.get('notes') ?? '').trim();
    void mutate(
      () =>
        api.post(`/api/releases/${releaseId}/deployments`, {
          environment: String(form.get('environment')),
          status: String(form.get('status')),
          ...(commitSha ? { commitSha } : {}),
          ...(notes ? { notes } : {})
        }),
      'Deployment recorded.'
    );
  };

  const onReport = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void mutate(
      () =>
        api.post(`/api/releases/${releaseId}/blockers`, {
          title: String(form.get('title')),
          severity: String(form.get('severity'))
        }),
      'Blocker reported.'
    );
  };

  const onApprove = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!approveArea) return;
    const form = new FormData(event.currentTarget);
    const comment = String(form.get('comment') ?? '').trim();
    void mutate(
      () =>
        api.post(`/api/releases/${releaseId}/approvals`, {
          area: approveArea,
          ...(comment ? { comment } : {})
        }),
      'Sign-off recorded.'
    );
  };

  const onRevoke = (area: ApprovalArea) =>
    void mutate(() => api.delete(`/api/releases/${releaseId}/approvals/${area}`), 'Sign-off withdrawn.');

  if (error && !release) {
    return (
      <>
        <ErrorBanner message={error} />
        <Link className="btn btn-ghost" to="/releases">
          ← Back to releases
        </Link>
      </>
    );
  }
  if (!release) return <LoadingBlock label="Loading release" />;

  const readiness = release.readiness;
  const frozen = release.status === 'released' || release.status === 'cancelled';
  const events: TrailEvent[] = release.events ?? [];
  const checklistPct = readiness.requiredTotal > 0 ? readiness.requiredDone / readiness.requiredTotal : 1;

  const gates: Array<{ label: string; ok: boolean; detail: string }> = [
    {
      label: 'Required checklist',
      ok: readiness.checklistComplete,
      detail: `${readiness.requiredDone}/${readiness.requiredTotal} done`
    },
    {
      label: 'Blockers',
      ok: readiness.blockersClear,
      detail: readiness.openBlockers === 0 ? 'none open' : `${readiness.openBlockers} open`
    },
    {
      label: 'Sign-offs',
      ok: readiness.approvalsComplete,
      detail: `${readiness.approvals.length}/3 areas`
    },
    {
      label: 'Production deploy',
      ok: readiness.productionDeployed,
      detail: readiness.productionDeployed ? 'succeeded' : 'not deployed yet'
    }
  ];

  return (
    <>
      <div className="page-header">
        <div>
          <p className="muted" style={{ marginBottom: 4 }}>
            <Link to="/releases">Releases</Link> / detail
          </p>
          <h1>
            {release.name} <span className="muted">{release.version}</span>
          </h1>
          <p className="muted">
            Owned by {release.owner_name} · target{' '}
            <span className={isOverdue(release) ? 'text-danger' : undefined}>{release.target_date}</span>{' '}
            <Badge kind={releaseBadge(release.status)}>{release.status.replace('_', ' ')}</Badge>
          </p>
        </div>
        <div className="page-actions">
          {manager && !frozen && (
            <button className="btn btn-ghost" id="btn-edit-release" onClick={() => setShowEdit(true)}>
              Edit
            </button>
          )}
          {manager && release.status === 'draft' && (
            <button className="btn btn-primary" id="btn-start" onClick={() => void transition('in_progress', 'Readiness started.')} disabled={busy}>
              Start readiness
            </button>
          )}
          {manager && release.status === 'in_progress' && (
            <button className="btn btn-ghost" id="btn-back-draft" onClick={() => void transition('draft', 'Release moved back to draft.')} disabled={busy}>
              Back to draft
            </button>
          )}
          {manager && (release.status === 'draft' || release.status === 'in_progress') && (
            <button className="btn btn-danger" id="btn-cancel-release" onClick={() => void transition('cancelled', 'Release cancelled.')} disabled={busy}>
              Cancel
            </button>
          )}
          {manager && release.status === 'in_progress' && (
            <button className="btn btn-primary" id="btn-ship" onClick={() => void transition('released', 'Release shipped!')} disabled={busy}>
              Ship release
            </button>
          )}
          {manager && release.status === 'cancelled' && (
            <button className="btn btn-ghost" id="btn-reopen-release" onClick={() => void transition('draft', 'Release reopened.')} disabled={busy}>
              Reopen as draft
            </button>
          )}
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />
      <SuccessBanner message={success} onDismiss={() => setSuccess('')} />

      <div className="card" id="readiness-card">
        <div className="card-header">
          <h2>Readiness</h2>
          <Badge kind={readiness.ready && readiness.productionDeployed ? 'success' : 'warning'}>
            {readiness.ready && readiness.productionDeployed ? 'shippable' : 'not shippable'}
          </Badge>
        </div>
        <div className="stat-grid">
          {gates.map((gate) => (
            <div key={gate.label} className={`stat-card tone-${gate.ok ? 'success' : 'warning'}`}>
              <span className="stat-label">{gate.label}</span>
              <span className="stat-value">{gate.ok ? '✓' : '✗'}</span>
              <span className="stat-hint">{gate.detail}</span>
            </div>
          ))}
        </div>
        <div className="readiness-cell" style={{ marginTop: 12 }}>
          <ProgressBar value={checklistPct} label="Required checklist" />
          <span className="muted" style={{ fontSize: '0.85rem' }}>
            {readiness.checklistDone}/{readiness.checklistTotal} checklist items done
          </span>
        </div>
        {release.status !== 'released' && readiness.reasons.length > 0 && (
          <ul className="reason-list" id="readiness-reasons">
            {readiness.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        )}
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h2>Checklist</h2>
            {manager && !frozen && (
              <button className="btn btn-ghost btn-sm" id="btn-add-item" onClick={() => setShowAddItem(true)}>
                Add item
              </button>
            )}
          </div>
          {release.checklist.length === 0 ? (
            <p className="muted">No checklist items yet.</p>
          ) : (
            <ul className="check-list" id="checklist">
              {release.checklist.map((item) => (
                <li key={item.id} className={item.done ? 'done' : ''}>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      id={`cb-${item.id}`}
                      checked={item.done}
                      disabled={frozen || busy}
                      onChange={() => void toggleItem(item)}
                    />
                    <span>
                      {item.title}
                      <span className="cell-sub">
                        {item.category} · {item.required ? 'required' : 'optional'}
                        {item.assignee_name ? ` · ${item.assignee_name}` : ''}
                        {item.done && item.done_by_name ? ` · done by ${item.done_by_name}` : ''}
                      </span>
                    </span>
                  </label>
                  {manager && !frozen && (
                    <button
                      className="btn btn-ghost btn-sm"
                      id={`btn-remove-${item.id}`}
                      onClick={() => setConfirmItem(item)}
                      aria-label={`Remove ${item.title}`}
                    >
                      Remove
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <h2>Blockers</h2>
            {!frozen && (
              <button className="btn btn-ghost btn-sm" id="btn-report-blocker" onClick={() => setShowReport(true)}>
                Report blocker
              </button>
            )}
          </div>
          {release.blockers.length === 0 ? (
            <p className="muted">No blockers reported.</p>
          ) : (
            <ul className="activity-list" id="blocker-list">
              {release.blockers.map((blocker: Blocker) => (
                <li key={blocker.id}>
                  <span>
                    <Badge kind={blocker.severity === 'critical' || blocker.severity === 'high' ? (blocker.severity === 'critical' ? 'danger' : 'warning') : blocker.severity === 'medium' ? 'info' : 'muted'}>
                      {blocker.severity}
                    </Badge>{' '}
                    {blocker.title}
                  </span>
                  <span className="muted" style={{ fontSize: '0.82rem' }}>
                    <Badge kind={releaseBadge(blocker.status)}>{blocker.status}</Badge>{' '}
                    {blocker.reporter_name} · {new Date(blocker.created_at).toLocaleDateString()}
                    {blocker.resolved_by_name ? ` · cleared by ${blocker.resolved_by_name}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="muted" style={{ fontSize: '0.85rem', marginTop: 10 }}>
            Resolve or reopen blockers on the <Link to="/blockers">blocker board</Link>.
          </p>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h2>Sign-offs</h2>
          </div>
          <ul className="activity-list" id="approval-list">
            {APPROVAL_AREAS.map((area) => {
              const approval = release.approvals.find((a) => a.area === area);
              const canRevoke =
                approval && (approval.approver_id === user!.id || user!.role === 'admin');
              return (
                <li key={area}>
                  <span>
                    <strong className="cap">{area}</strong>{' '}
                    {approval ? (
                      <>
                        approved by {approval.approver_name}
                        {approval.comment ? <span className="cell-sub">{approval.comment}</span> : null}
                      </>
                    ) : (
                      <span className="muted">awaiting sign-off</span>
                    )}
                  </span>
                  <span>
                    {manager && !frozen && !approval && (
                      <button
                        className="btn btn-ghost btn-sm"
                        id={`btn-approve-${area}`}
                        onClick={() => setApproveArea(area)}
                        disabled={busy}
                      >
                        Approve
                      </button>
                    )}
                    {manager && !frozen && approval && canRevoke && (
                      <button
                        className="btn btn-ghost btn-sm"
                        id={`btn-revoke-${area}`}
                        onClick={() => onRevoke(area)}
                        disabled={busy}
                      >
                        Withdraw
                      </button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="muted" style={{ fontSize: '0.85rem' }}>
            All three areas must sign off. You cannot approve a release you own.
          </p>
        </div>

        <div className="card">
          <div className="card-header">
            <h2>Deployments</h2>
            {manager && !frozen && (
              <button className="btn btn-ghost btn-sm" id="btn-record-deploy" onClick={() => setShowDeploy(true)}>
                Record deployment
              </button>
            )}
          </div>
          {release.deployments.length === 0 ? (
            <p className="muted">Nothing deployed yet.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Environment</th>
                    <th>Outcome</th>
                    <th>Commit</th>
                    <th>When</th>
                  </tr>
                </thead>
                <tbody id="deploy-list">
                  {release.deployments.map((deployment) => (
                    <tr key={deployment.id}>
                      <td>
                        <Badge kind={releaseBadge(deployment.environment)}>{deployment.environment}</Badge>
                      </td>
                      <td>
                        <Badge kind={releaseBadge(deployment.status)}>{deployment.status}</Badge>
                      </td>
                      <td className="cell-sub">{deployment.commit_sha ?? '—'}</td>
                      <td className="cell-sub">
                        {deployment.deployed_by_name ?? '—'} ·{' '}
                        {new Date(deployment.deployed_at).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2>Activity trail</h2>
        </div>
        {events.length === 0 ? (
          <p className="muted">No events recorded yet.</p>
        ) : (
          <ul className="activity-list" id="event-trail">
            {events.map((event) => (
              <li key={event.id}>
                <span>{describeEvent(event)}</span>
                <span className="muted" style={{ fontSize: '0.82rem' }}>
                  {event.actor_name ?? 'system'} · {new Date(event.created_at).toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="page-actions" style={{ marginTop: 16 }}>
        <button className="btn btn-ghost" onClick={() => navigate('/releases')}>
          ← Back to releases
        </button>
        {manager && (
          <button className="btn btn-danger" id="btn-delete-release" onClick={() => setConfirmDelete(true)}>
            Delete release
          </button>
        )}
      </div>

      {showEdit && (
        <Modal title="Edit release" onClose={() => setShowEdit(false)}>
          <ErrorBanner message={error} onDismiss={() => setError('')} />
          <form onSubmit={onEdit} id="form-edit-release">
            <Field label="Release name" htmlFor="name" required>
              <input id="name" name="name" required minLength={3} maxLength={120} defaultValue={release.name} />
            </Field>
            <Field label="Description" htmlFor="description" required>
              <textarea
                id="description"
                name="description"
                rows={3}
                required
                minLength={10}
                maxLength={2000}
                defaultValue={release.description}
              />
            </Field>
            <Field label="Target date" htmlFor="targetDate" required>
              <input
                id="targetDate"
                name="targetDate"
                type="date"
                required
                min={new Date().toISOString().slice(0, 10)}
                defaultValue={release.target_date}
              />
            </Field>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setShowEdit(false)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" id="btn-save-edit" disabled={busy}>
                {busy ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {showAddItem && (
        <Modal title="Add checklist item" onClose={() => setShowAddItem(false)}>
          <ErrorBanner message={error} onDismiss={() => setError('')} />
          <form onSubmit={onAddItem} id="form-item">
            <Field label="Item" htmlFor="title" required>
              <input id="title" name="title" required minLength={3} maxLength={160} placeholder="Rollback runbook rehearsed" />
            </Field>
            <Field label="Category" htmlFor="category" required>
              <select id="category" name="category" defaultValue="qa" required>
                {CHECKLIST_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Assignee" htmlFor="assigneeId" hint="Optional — active users only.">
              <select id="assigneeId" name="assigneeId" defaultValue="">
                <option value="">Unassigned</option>
                {users.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.displayName} ({person.role})
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Required to ship" htmlFor="required" hint="Required items block readiness until done.">
              <input type="checkbox" id="required" name="required" defaultChecked />
            </Field>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setShowAddItem(false)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" id="btn-save-item" disabled={busy}>
                Add item
              </button>
            </div>
          </form>
        </Modal>
      )}

      {showDeploy && (
        <Modal title="Record deployment" onClose={() => setShowDeploy(false)}>
          <ErrorBanner message={error} onDismiss={() => setError('')} />
          <form onSubmit={onDeploy} id="form-deploy">
            <Field label="Environment" htmlFor="environment" hint="Production requires every gate to be green." required>
              <select id="deploy-environment" name="environment" defaultValue="staging" required>
                {ENVIRONMENTS.map((env) => (
                  <option key={env} value={env}>
                    {env}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Outcome" htmlFor="status" required>
              <select id="deploy-status" name="status" defaultValue="succeeded" required>
                <option value="succeeded">succeeded</option>
                <option value="failed">failed</option>
              </select>
            </Field>
            <Field label="Commit" htmlFor="commitSha" hint="Optional, 7-40 characters.">
              <input id="commitSha" name="commitSha" maxLength={40} placeholder="a1b2c3d" />
            </Field>
            <Field label="Notes" htmlFor="notes" hint="Optional.">
              <textarea id="notes" name="notes" rows={2} maxLength={500} />
            </Field>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setShowDeploy(false)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" id="btn-save-deploy" disabled={busy}>
                {busy ? 'Recording…' : 'Record deployment'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {showReport && (
        <Modal title="Report a blocker" onClose={() => setShowReport(false)}>
          <ErrorBanner message={error} onDismiss={() => setError('')} />
          <form onSubmit={onReport} id="form-blocker">
            <Field label="What is in the way?" htmlFor="title" required>
              <input id="title" name="title" required minLength={3} maxLength={160} />
            </Field>
            <Field label="Severity" htmlFor="severity" required>
              <select id="severity" name="severity" defaultValue="high" required>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </Field>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setShowReport(false)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" id="btn-save-blocker" disabled={busy}>
                Report blocker
              </button>
            </div>
          </form>
        </Modal>
      )}

      {approveArea && (
        <Modal title={`Sign off “${approveArea}”`} onClose={() => setApproveArea(null)}>
          <ErrorBanner message={error} onDismiss={() => setError('')} />
          <form onSubmit={onApprove} id="form-approval">
            <Field label="Comment" htmlFor="comment" hint="Optional — 3 characters if you write one.">
              <textarea id="comment" name="comment" rows={2} minLength={3} maxLength={500} />
            </Field>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setApproveArea(null)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" id="btn-save-approval" disabled={busy}>
                Sign off
              </button>
            </div>
          </form>
        </Modal>
      )}

      {confirmItem && (
        <ConfirmDialog
          title="Remove checklist item?"
          message={
            <>
              “{confirmItem.title}” will be removed from the release. You can add it again later.
            </>
          }
          confirmLabel="Remove item"
          busy={busy}
          onConfirm={() =>
            void mutate(
              () => api.delete(`/api/releases/${releaseId}/checklist/${confirmItem.id}`),
              'Checklist item removed.'
            )
          }
          onCancel={() => setConfirmItem(null)}
        />
      )}

      {confirmDelete && (
        <ConfirmDialog
          title="Delete this release?"
          message={
            <>
              “{release.name}” and everything attached to it — checklist, blockers, deployments,
              sign-offs and trail — will be permanently deleted.
            </>
          }
          confirmLabel="Delete release"
          busy={busy}
          onConfirm={() =>
            void mutate(() => api.delete(`/api/releases/${releaseId}`), 'Release deleted.')
              .then(() => navigate('/releases'))
          }
          onCancel={() => setConfirmDelete(false)}
        />
      )}
    </>
  );
}
