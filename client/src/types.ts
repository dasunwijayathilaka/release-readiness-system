import type { PageMeta } from './api';

export type Role = 'admin' | 'manager' | 'engineer';
export type ReleaseStatus = 'draft' | 'in_progress' | 'released' | 'cancelled';
export type BlockerSeverity = 'low' | 'medium' | 'high' | 'critical';
export type BlockerStatus = 'open' | 'resolved';
export type Environment = 'staging' | 'uat' | 'production';
export type DeployStatus = 'succeeded' | 'failed';
export type ApprovalArea = 'qa' | 'security' | 'ops';
export type ChecklistCategory = 'qa' | 'docs' | 'security' | 'infra' | 'comms';

export const APPROVAL_AREAS: ApprovalArea[] = ['qa', 'security', 'ops'];

export interface Readiness {
  checklistTotal: number;
  checklistDone: number;
  requiredTotal: number;
  requiredDone: number;
  openBlockers: number;
  approvals: ApprovalArea[];
  approvalsComplete: boolean;
  productionDeployed: boolean;
  checklistComplete: boolean;
  blockersClear: boolean;
  ready: boolean;
  reasons: string[];
}

export interface Release {
  id: string;
  owner_id: string;
  owner_name?: string;
  name: string;
  version: string;
  description: string;
  target_date: string;
  status: ReleaseStatus;
  released_at: string | null;
  created_at: string;
  updated_at: string;
  readiness?: Readiness;
}

export interface ChecklistItem {
  id: string;
  release_id: string;
  title: string;
  category: ChecklistCategory;
  required: boolean;
  assignee_id: string | null;
  assignee_name?: string | null;
  done: boolean;
  done_by: string | null;
  done_by_name?: string | null;
  done_at: string | null;
  created_at: string;
}

export interface Blocker {
  id: string;
  release_id: string;
  reporter_id: string;
  reporter_name?: string;
  title: string;
  severity: BlockerSeverity;
  status: BlockerStatus;
  resolution: string | null;
  resolved_by: string | null;
  resolved_by_name?: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
  release_name?: string;
  release_version?: string;
  release_status?: ReleaseStatus;
}

export interface Deployment {
  id: string;
  release_id: string;
  environment: Environment;
  status: DeployStatus;
  commit_sha: string | null;
  notes: string | null;
  deployed_by: string | null;
  deployed_by_name?: string | null;
  deployed_at: string;
  release_name?: string;
  release_version?: string;
}

export interface Approval {
  id: string;
  release_id: string;
  area: ApprovalArea;
  approver_id: string;
  approver_name?: string;
  comment: string | null;
  created_at: string;
}

export interface TrailEvent {
  id: number;
  type: string;
  from_value: string | null;
  to_value: string | null;
  created_at: string;
  actor_id: string | null;
  actor_name: string | null;
  release_id?: string;
  release_name?: string;
  release_version?: string;
}

export interface ReleaseDetail extends Release {
  readiness: Readiness;
  checklist: ChecklistItem[];
  blockers: Blocker[];
  deployments: Deployment[];
  approvals: Approval[];
  events: TrailEvent[];
}

export interface DashboardStats {
  totalReleases: number;
  byStatus: Record<ReleaseStatus, number>;
  readyCount: number;
  atRiskCount: number;
  openBlockers: number;
  myOpenItems: number;
}

export interface DashboardData {
  stats: DashboardStats;
  severity: Array<{ severity: BlockerSeverity; count: number }>;
  atRisk: Release[];
  upcoming: Release[];
  chartStatus: Array<{ status: ReleaseStatus; count: number }>;
  recentEvents: TrailEvent[];
  today: string;
}

export interface ListResult<T> {
  data: T[];
  meta: PageMeta;
}

/** Directory row returned by GET /api/auth/users (managers and admins). */
export type SafeUser = {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  isActive: boolean;
};

export interface SafeUserLite {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  isActive: boolean;
}

/** Maps release/blocker/deploy statuses onto the shared badge palette. */
export function releaseBadge(status: ReleaseStatus | BlockerStatus | DeployStatus | Environment | string): string {
  const map: Record<string, string> = {
    draft: 'muted',
    in_progress: 'info',
    released: 'success',
    cancelled: 'danger',
    open: 'danger',
    resolved: 'success',
    succeeded: 'success',
    failed: 'danger',
    production: 'warning',
    staging: 'info',
    uat: 'info'
  };
  return map[status] ?? 'muted';
}

/** True when the target date has passed and the release has not shipped. */
export function isOverdue(release: Release): boolean {
  if (release.status !== 'draft' && release.status !== 'in_progress') return false;
  const today = new Date().toISOString().slice(0, 10);
  return release.target_date < today;
}

/** Renders trail rows as human sentences. */
export function describeEvent(event: TrailEvent): string {
  switch (event.type) {
    case 'created':
      return 'Release created';
    case 'status_changed':
      return `Status ${event.from_value} → ${event.to_value}`;
    case 'checklist_added':
      return `Checklist added: ${event.to_value}`;
    case 'checklist_toggled':
      return `Checklist ${event.from_value} → ${event.to_value}`;
    case 'checklist_removed':
      return `Checklist removed: ${event.from_value}`;
    case 'blocker_reported':
      return `Blocker reported: ${event.to_value}`;
    case 'blocker_resolved':
      return 'Blocker resolved';
    case 'blocker_reopened':
      return 'Blocker reopened';
    case 'deployed':
      return `Deployed to ${event.from_value} (${event.to_value})`;
    case 'approved':
      return `Signed off: ${event.from_value}`;
    case 'approval_revoked':
      return `Sign-off withdrawn: ${event.from_value}`;
    default:
      return event.type.replace(/_/g, ' ');
  }
}
