import { describe, expect, it } from 'vitest';
import {
  addChecklist,
  createRelease,
  createSession,
  daysAhead,
  req,
  toggleChecklist
} from './helpers';

describe('dashboard', () => {
  it('returns an internally consistent envelope', async () => {
    const { cookie } = await createSession('engineer', 'dash-envelope');
    const res = await req(cookie).get('/api/dashboard');
    expect(res.status).toBe(200);

    const { stats, severity, atRisk, upcoming, chartStatus, recentEvents, today } = res.body.data;
    expect(typeof stats.totalReleases).toBe('number');
    const byStatusSum = Object.values(stats.byStatus as Record<string, number>).reduce((a, b) => a + b, 0);
    expect(byStatusSum).toBe(stats.totalReleases);

    expect(chartStatus).toHaveLength(4);
    const chartSum = (chartStatus as Array<{ count: number }>).reduce((sum, row) => sum + row.count, 0);
    expect(chartSum).toBe(stats.totalReleases);

    const severitySum = (severity as Array<{ count: number }>).reduce((sum, row) => sum + row.count, 0);
    expect(severitySum).toBe(stats.openBlockers);

    expect(Array.isArray(atRisk)).toBe(true);
    expect(Array.isArray(upcoming)).toBe(true);
    expect(Array.isArray(recentEvents)).toBe(true);
    expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('counts only checklist work assigned to the asking user', async () => {
    const manager = await createSession('manager', 'dash-mine-owner');
    const engineer = await createSession('engineer', 'dash-mine');
    const bystander = await createSession('engineer', 'dash-bystander');
    const release = await createRelease(manager.cookie, { name: 'My Work Release' });

    const doneItem = await addChecklist(manager.cookie, release.id, {
      title: 'Already finished item',
      assigneeId: engineer.user.id
    });
    await addChecklist(manager.cookie, release.id, {
      title: 'Still waiting item',
      assigneeId: engineer.user.id
    });
    await addChecklist(manager.cookie, release.id, { title: 'Unowned item' });
    expect((await toggleChecklist(engineer.cookie, release.id, doneItem.id)).status).toBe(200);

    const mine = await req(engineer.cookie).get('/api/dashboard');
    expect(mine.status).toBe(200);
    expect(mine.body.data.stats.myOpenItems).toBe(1);

    const theirs = await req(bystander.cookie).get('/api/dashboard');
    expect(theirs.body.data.stats.myOpenItems).toBe(0);
  });

  it('lists a fresh release among the upcoming open work', async () => {
    const manager = await createSession('manager', 'dash-upcoming');
    const release = await createRelease(manager.cookie, {
      name: 'Upcoming Probe Release',
      targetDate: daysAhead(1)
    });

    const res = await req(manager.cookie).get('/api/dashboard');
    const upcomingIds = (res.body.data.upcoming as Array<{ id: string }>).map((row) => row.id);
    expect(upcomingIds).toContain(release.id);
    expect(res.body.data.stats.byStatus.draft).toBeGreaterThanOrEqual(1);
  });

  it('only reports genuinely at-risk releases and never truncates its lists', async () => {
    const { cookie } = await createSession('engineer', 'dash-risk');
    const res = await req(cookie).get('/api/dashboard');
    const { atRisk, upcoming, recentEvents } = res.body.data;
    const horizon = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);

    expect(atRisk.length).toBeLessThanOrEqual(6);
    for (const row of atRisk) {
      expect(['draft', 'in_progress']).toContain(row.status);
      expect(row.target_date <= horizon).toBe(true);
      expect(row.readiness.ready).toBe(false);
    }
    expect(upcoming.length).toBeLessThanOrEqual(6);
    expect(recentEvents.length).toBeLessThanOrEqual(8);
    for (const event of recentEvents) {
      expect(event.type).toBeTruthy();
      expect(event.release_name).toBeTruthy();
      expect(event.created_at).toBeTruthy();
    }
  });
});
