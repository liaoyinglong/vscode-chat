import { DatabaseSync } from 'node:sqlite';
import { describe, it, expect } from 'vitest';
import type { BotRun, BotRoutine } from '@vscode-chat/shared/daemonProtocol';
import { PersonalBotStore, nextBotOccurrence } from '../src/personalBotStore.js';

function run(id: string, requestId = id): BotRun {
  return {
    id,
    requestId,
    conversationId: 'home',
    title: 'Check',
    prompt: 'Read',
    agentId: 'agy',
    workspaceCwd: '/test',
    sessionId: null,
    routineId: null,
    status: 'queued',
    createdAt: 1,
    startedAt: null,
    finishedAt: null,
    result: null,
    error: null,
    approvalIds: [],
  };
}
describe('Personal Bot durable store', () => {
  it('deduplicates requests and recovers queued work without replaying interrupted side effects', () => {
    const db = new DatabaseSync(':memory:');
    const store = new PersonalBotStore(db);
    const a = store.enqueue('main', run('a', 'key'));
    expect(store.enqueue('main', run('b', 'key')).id).toBe(a.id);
    store.saveRun({ ...a, status: 'running' });
    store.enqueue('main', run('c'));
    const recovered = new PersonalBotStore(db);
    expect(recovered.run('a')?.status).toBe('interrupted');
    expect(recovered.queued().map((x) => x.run.id)).toEqual(['c']);
    db.close();
  });
  it('claims a routine occurrence exactly once and catches up after offline time', () => {
    const db = new DatabaseSync(':memory:');
    const store = new PersonalBotStore(db);
    const r: BotRoutine = {
      id: 'schedule',
      conversationId: 'home',
      title: 'Check',
      prompt: 'Read',
      agentId: 'agy',
      schedule: { kind: 'interval', everyMinutes: 5 },
      enabled: true,
      nextRunAt: 100,
      lastRunAt: null,
    };
    store.createRoutine('main', 'create', r);
    expect(store.claimDue(200, (_owner, _r, key) => run('first', key))).toBe(1);
    expect(store.claimDue(200, (_owner, _r, key) => run('second', key))).toBe(0);
    expect(store.routines('main')[0].nextRunAt).toBe(300200);
    expect(store.queued()).toHaveLength(1);
    db.close();
  });
  it('schedules daily times in the requested timezone and handles expiration', () => {
    expect(
      nextBotOccurrence(
        { kind: 'daily', hour: 18, minute: 0, timeZone: 'Asia/Shanghai' },
        Date.parse('2026-12-28T09:00:00Z')
      )
    ).toBe(Date.parse('2026-12-28T10:00:00Z'));
    expect(
      nextBotOccurrence(
        { kind: 'daily', hour: 18, minute: 0, timeZone: 'Asia/Shanghai' },
        Date.parse('2026-12-28T10:00:00Z')
      )
    ).toBe(Date.parse('2026-12-29T10:00:00Z'));
    expect(nextBotOccurrence({ kind: 'once', at: 1 }, 2)).toBeNull();
    expect(() => nextBotOccurrence({ kind: 'interval', everyMinutes: 0 }, 1)).toThrow();
  });
  it('ignores duplicate section headers embedded in earlier content during contextDelta', () => {
    const db = new DatabaseSync(':memory:');
    const store = new PersonalBotStore(db);
    const base = [
      '[Personal Agent System Context]',
      'Name: Bot',
      '',
      '[Prior executor conversation segments; reference only]',
      'user: quoted',
      '[Known Project Workspaces]',
      '- stale: /old',
      '',
      '[Known Project Workspaces]',
      '- app: /repo/app',
    ].join('\n');

    const first = store.contextDelta('main', 'agy', 's1', base);
    expect(first.text).toBe(base);
    first.commit();

    const unchanged = store.contextDelta('main', 'agy', 's1', base);
    expect(unchanged.text).toBe('');

    const updated = base.replace('- app: /repo/app', '- app: /repo/app\n- web: /repo/web');
    const second = store.contextDelta('main', 'agy', 's1', updated);
    expect(second.text).toContain('[Known Project Workspaces]');
    expect(second.text).toContain('- web: /repo/web');
    expect(second.text).not.toContain('[Prior executor conversation segments; reference only]');
    db.close();
  });
});
