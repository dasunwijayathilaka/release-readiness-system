import { describe, expect, it } from 'vitest';
import {
  addChecklist,
  approve,
  createRelease,
  createSession,
  deploy,
  req,
  toggleChecklist
} from './helpers';

describe('readiness gates', () => {
  it('blocks a production deployment until checklist, blockers and sign-offs are green', async () => {
    const manager = await createSession('manager', 'gate-prod');
    const release = await createRelease(manager.cookie, { name: 'Production Gate Probe' });
    await addChecklist(manager.cookie, release.id, { title: 'Required regression pass' });
    const blockerRes = await req(manager.cookie)
      .post(`/api/releases/${release.id}/blockers`)
      .send({ title: 'Latency spike in checkout', severity: 'high' });
    expect(blockerRes.status).toBe(201);

    const blocked = await deploy(manager.cookie, release.id, { environment: 'production' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.message).toContain('Production deployment blocked');
    const reasons = (blocked.body.error.details as { reasons: string[] }).reasons;
    expect(reasons).toHaveLength(3);
    expect(reasons.join(' ')).toContain('required checklist item');
    expect(reasons.join(' ')).toContain('open blocker');
    expect(reasons.join(' ')).toContain('missing sign-off');

    // Staging has no gates — an unready release may still be rolled out there.
    const staging = await deploy(manager.cookie, release.id, { environment: 'staging' });
    expect(staging.status).toBe(201);
  });

  it('toggles checklist items with attribution both ways', async () => {
    const manager = await createSession('manager', 'gate-toggle-owner');
    const engineer = await createSession('engineer', 'gate-toggle');
    const release = await createRelease(manager.cookie, { name: 'Toggle Probe' });
    const item = await addChecklist(manager.cookie, release.id, { title: 'Soak test completed' });

    const first = await toggleChecklist(engineer.cookie, release.id, item.id);
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ done: true, done_by: engineer.user.id });
    expect(first.body.data.done_at).not.toBeNull();
    expect(first.body.data.done_by_name).toBe(engineer.user.displayName);

    const second = await toggleChecklist(engineer.cookie, release.id, item.id);
    expect(second.status).toBe(200);
    expect(second.body.data).toMatchObject({ done: false, done_by: null });
    expect(second.body.data.done_at).toBeNull();
  });

  it('refuses toggles for unknown items, frozen releases and inactive assignees', async () => {
    const manager = await createSession('manager', 'gate-guard');
    const release = await createRelease(manager.cookie, { name: 'Toggle Guard' });
    const item = await addChecklist(manager.cookie, release.id, { title: 'Guarded item' });

    const missing = await req(manager.cookie)
      .patch(`/api/releases/${release.id}/checklist/00000000-0000-4000-8000-000000000000`)
      .send({});
    expect(missing.status).toBe(404);

    const foreignItem = await addChecklist(manager.cookie, release.id, { title: 'Other item' });
    const otherReleaseMissing = await req(manager.cookie)
      .patch(`/api/releases/${foreignItem.id}/checklist/${item.id}`)
      .send({});
    expect([404, 400]).toContain(otherReleaseMissing.status);

    const badAssignee = await req(manager.cookie).post(`/api/releases/${release.id}/checklist`).send({
      title: 'Assigned to a ghost',
      category: 'qa',
      required: true,
      assigneeId: '00000000-0000-4000-8000-000000000000'
    });
    expect(badAssignee.status).toBe(400);
    expect(badAssignee.body.error.message).toContain('active user');

    await req(manager.cookie).post(`/api/releases/${release.id}/transitions`).send({ to: 'cancelled' });
    const frozen = await toggleChecklist(manager.cookie, release.id, item.id);
    expect(frozen.status).toBe(409);
    expect(frozen.body.error.message).toContain('closed to changes');
  });

  it('enforces sign-off uniqueness and permission rules', async () => {
    const owner = await createSession('manager', 'gate-sign-owner');
    const signer = await createSession('manager', 'gate-sign');
    const other = await createSession('manager', 'gate-sign-other');
    const release = await createRelease(owner.cookie, { name: 'Sign-off Probe' });

    const granted = await approve(signer.cookie, release.id, 'qa', 'Regression pack is green.');
    expect(granted.status).toBe(201);
    expect(granted.body.data).toMatchObject({ area: 'qa', approver_name: signer.user.displayName });

    const duplicate = await approve(other.cookie, release.id, 'qa');
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.message).toContain('already has a sign-off');

    const badArea = await approve(other.cookie, release.id, 'legal');
    expect(badArea.status).toBe(400);

    const selfApproval = await approve(owner.cookie, release.id, 'ops');
    expect(selfApproval.status).toBe(403);

    const withdrawnByOther = await req(other.cookie).delete(`/api/releases/${release.id}/approvals/qa`);
    expect(withdrawnByOther.status).toBe(403);

    const withdrawn = await req(signer.cookie).delete(`/api/releases/${release.id}/approvals/qa`);
    expect(withdrawn.status).toBe(200);

    const missingArea = await req(signer.cookie).delete(`/api/releases/${release.id}/approvals/ops`);
    expect(missingArea.status).toBe(404);

    // After withdrawal the gate closes again.
    const detail = await req(owner.cookie).get(`/api/releases/${release.id}`);
    expect(detail.body.data.readiness.approvals).not.toContain('qa');
    expect(detail.body.data.readiness.ready).toBe(false);
  });

  it('walks the full chain: gates green → production deploy → ship, refusing shortcuts', async () => {
    const owner = await createSession('admin', 'gate-chain-owner');
    const signerA = await createSession('manager', 'gate-chain-sa');
    const signerB = await createSession('manager', 'gate-chain-sb');
    const release = await createRelease(owner.cookie, { name: 'Ship Chain Release' });
    const item = await addChecklist(owner.cookie, release.id, { title: 'Final acceptance pass' });
    const blocker = await req(owner.cookie)
      .post(`/api/releases/${release.id}/blockers`)
      .send({ title: 'Flaky end-to-end test', severity: 'medium' });
    expect(blocker.status).toBe(201);

    const start = await req(owner.cookie)
      .post(`/api/releases/${release.id}/transitions`)
      .send({ to: 'in_progress' });
    expect(start.status).toBe(200);

    // Green the checklist and clear the blocker.
    expect((await toggleChecklist(owner.cookie, release.id, item.id)).status).toBe(200);
    const resolved = await req(owner.cookie)
      .patch(`/api/blockers/${blocker.body.data.id}`)
      .send({ status: 'resolved', resolution: 'Quarantined the flaky spec and filed a follow-up.' });
    expect(resolved.status).toBe(200);

    // All three areas sign off (owner may not sign).
    expect((await approve(signerA.cookie, release.id, 'qa')).status).toBe(201);
    expect((await approve(signerA.cookie, release.id, 'security')).status).toBe(201);
    expect((await approve(signerB.cookie, release.id, 'ops')).status).toBe(201);

    // Production still has no succeeded attempt → ship is refused with the reason.
    const premature = await req(owner.cookie)
      .post(`/api/releases/${release.id}/transitions`)
      .send({ to: 'released' });
    expect(premature.status).toBe(409);
    expect(premature.body.error.message).toContain('not ready to ship');
    expect((premature.body.error.details as { reasons: string[] }).reasons.join(' ')).toContain(
      'no succeeded production deployment'
    );

    // A failed production attempt does not unlock shipping either.
    const failed = await deploy(owner.cookie, release.id, { environment: 'production', status: 'failed' });
    expect(failed.status).toBe(201);
    const stillPremature = await req(owner.cookie)
      .post(`/api/releases/${release.id}/transitions`)
      .send({ to: 'released' });
    expect(stillPremature.status).toBe(409);

    // The succeeded production cut makes the release shippable.
    const shipped = await deploy(owner.cookie, release.id, { environment: 'production' });
    expect(shipped.status).toBe(201);
    const ship = await req(owner.cookie)
      .post(`/api/releases/${release.id}/transitions`)
      .send({ to: 'released' });
    expect(ship.status).toBe(200);
    expect(ship.body.data).toMatchObject({ status: 'released' });
    expect(ship.body.data.released_at).not.toBeNull();
    expect(ship.body.data.readiness).toMatchObject({
      ready: true,
      productionDeployed: true,
      checklistComplete: true,
      blockersClear: true,
      approvalsComplete: true,
      reasons: []
    });

    // Released is frozen: content, sign-offs and deploys all stop.
    const frozenDeploy = await deploy(owner.cookie, release.id, { environment: 'staging' });
    expect(frozenDeploy.status).toBe(409);
    const frozenSign = await approve(signerB.cookie, release.id, 'qa');
    expect(frozenSign.status).toBe(409);
    const frozenToggle = await toggleChecklist(owner.cookie, release.id, item.id);
    expect(frozenToggle.status).toBe(409);
  });
});
