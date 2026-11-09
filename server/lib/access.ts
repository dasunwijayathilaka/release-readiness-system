import type { Role } from '../modules/auth/types';

export type ReleaseStatus = 'draft' | 'in_progress' | 'released' | 'cancelled';
export type BlockerSeverity = 'low' | 'medium' | 'high' | 'critical';
export type BlockerStatus = 'open' | 'resolved';
export type Environment = 'staging' | 'uat' | 'production';
export type DeployStatus = 'succeeded' | 'failed';
export type ApprovalArea = 'qa' | 'security' | 'ops';
export type ChecklistCategory = 'qa' | 'docs' | 'security' | 'infra' | 'comms';

export const RELEASE_STATUSES = ['draft', 'in_progress', 'released', 'cancelled'] as const;
export const BLOCKER_SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export const BLOCKER_STATUSES = ['open', 'resolved'] as const;
export const ENVIRONMENTS = ['staging', 'uat', 'production'] as const;
export const DEPLOY_STATUSES = ['succeeded', 'failed'] as const;
export const CHECKLIST_CATEGORIES = ['qa', 'docs', 'security', 'infra', 'comms'] as const;

/** Every area must carry an approval before a release can ship. */
export const APPROVAL_AREAS = ['qa', 'security', 'ops'] as const;

/**
 * Legal release moves. Anything else (incl. same-status) is a 409.
 * `released` is terminal; `cancelled` can only be reopened to `draft`.
 */
export const ALLOWED_RELEASE_TRANSITIONS: Record<ReleaseStatus, ReleaseStatus[]> = {
  draft: ['in_progress', 'cancelled'],
  in_progress: ['draft', 'released', 'cancelled'],
  released: [],
  cancelled: ['draft']
};

/** A closed release accepts no further content changes (only reopen is legal). */
export function isFrozen(status: ReleaseStatus): boolean {
  return status === 'released' || status === 'cancelled';
}

export function isManagerRole(role: Role): boolean {
  return role === 'manager' || role === 'admin';
}

/** Today's date as YYYY-MM-DD (server clock), for "not in the past" rules. */
export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}
