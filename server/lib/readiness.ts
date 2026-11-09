import { query } from '../db/pool';
import { APPROVAL_AREAS, type ApprovalArea } from './access';

/**
 * Readiness of releases, computed from the database every time it is asked
 * for — never cached, never trusted from the client.
 *
 * Gates:
 *  1. checklist — every *required* item is done
 *  2. blockers  — nothing is still open
 *  3. approvals — qa, security and ops have all signed off
 * `ready` (gates 1–3) is what a production deployment demands; the `released`
 * transition additionally requires a succeeded production deployment.
 */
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

interface CountRow {
  release_id: string;
  checklist_total: number;
  checklist_done: number;
  required_total: number;
  required_done: number;
  open_blockers: number;
  approvals: string[] | null;
  production_deployed: boolean;
}

function evaluate(row: Partial<CountRow>): Readiness {
  const checklistTotal = Number(row.checklist_total ?? 0);
  const checklistDone = Number(row.checklist_done ?? 0);
  const requiredTotal = Number(row.required_total ?? 0);
  const requiredDone = Number(row.required_done ?? 0);
  const openBlockers = Number(row.open_blockers ?? 0);
  const approvals = (row.approvals ?? []) as ApprovalArea[];
  const productionDeployed = Boolean(row.production_deployed);
  const checklistComplete = requiredDone >= requiredTotal;
  const blockersClear = openBlockers === 0;
  const approvalsComplete = APPROVAL_AREAS.every((area) => approvals.includes(area));
  const ready = checklistComplete && blockersClear && approvalsComplete;

  const reasons: string[] = [];
  if (!checklistComplete) reasons.push(`${requiredTotal - requiredDone} required checklist item(s) outstanding`);
  if (!blockersClear) reasons.push(`${openBlockers} open blocker(s)`);
  if (!approvalsComplete) {
    const missing = APPROVAL_AREAS.filter((area) => !approvals.includes(area));
    reasons.push(`missing sign-off: ${missing.join(', ')}`);
  }

  return {
    checklistTotal,
    checklistDone,
    requiredTotal,
    requiredDone,
    openBlockers,
    approvals,
    approvalsComplete,
    productionDeployed,
    checklistComplete,
    blockersClear,
    ready,
    reasons
  };
}

const AGGREGATE_SQL = `
  SELECT r.id AS release_id,
         (SELECT count(*) FROM checklist_items c WHERE c.release_id = r.id)::int AS checklist_total,
         (SELECT count(*) FROM checklist_items c WHERE c.release_id = r.id AND c.done)::int AS checklist_done,
         (SELECT count(*) FROM checklist_items c WHERE c.release_id = r.id AND c.required)::int AS required_total,
         (SELECT count(*) FROM checklist_items c WHERE c.release_id = r.id AND c.required AND c.done)::int AS required_done,
         (SELECT count(*) FROM blockers b WHERE b.release_id = r.id AND b.status = 'open')::int AS open_blockers,
         (SELECT array_agg(a.area ORDER BY a.area) FROM approvals a WHERE a.release_id = r.id) AS approvals,
         EXISTS (SELECT 1 FROM deployments d
                  WHERE d.release_id = r.id AND d.environment = 'production' AND d.status = 'succeeded')
           AS production_deployed
    FROM releases r
   WHERE r.id = ANY($1::uuid[])`;

/** Readiness of one release (used by detail, transition and deploy gates). */
export async function readinessFor(releaseId: string): Promise<Readiness> {
  const result = await query<CountRow>(AGGREGATE_SQL, [[releaseId]]);
  return evaluate(result.rows[0] ?? { release_id: releaseId });
}

/** Readiness for a page of releases (one query, no N+1). */
export async function readinessForMany(releaseIds: string[]): Promise<Map<string, Readiness>> {
  const map = new Map<string, Readiness>();
  if (releaseIds.length === 0) return map;
  const result = await query<CountRow>(AGGREGATE_SQL, [releaseIds]);
  for (const row of result.rows) map.set(row.release_id, evaluate(row));
  return map;
}

/** Extra gate for the `released` transition only. */
export function releaseReasons(readiness: Readiness): string[] {
  const reasons = [...readiness.reasons];
  if (!readiness.productionDeployed) reasons.push('no succeeded production deployment');
  return reasons;
}
