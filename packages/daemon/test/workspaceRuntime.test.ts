import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AgentEvent } from '../src/agentBackend.js';
import { DEFAULT_DAEMON_CONFIG } from '../src/config.js';
import { DuneSqliteStore } from '../src/sqliteStore.js';
import { WorkspaceRuntime } from '../src/workspaceRuntime.js';
import { createFakeBackendRegistry } from './helpers/fakeBackend.js';

const registry = createFakeBackendRegistry('sess');

const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dune-ws-rt-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  registry.clear();
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('WorkspaceRuntime', () => {
  it('creates sessions, persists prompt images to SQLite, and deletes session data', async () => {
    const homeDir = makeTempDir();
    const cwd = makeTempDir();
    const sqliteStore = new DuneSqliteStore({ homeDir, gcIntervalMs: 0 });
    const receivedEvents: AgentEvent[] = [];
    const runtime = new WorkspaceRuntime({
      cwd,
      homeDir,
      sqliteStore,
      getConfig: () => DEFAULT_DAEMON_CONFIG,
      createBackend: registry.createBackend,
      onEvent: ({ event }) => receivedEvents.push(event),
    });

    try {
      const session = await runtime.createSession('agy');
      expect(session.id).toBe('sess-sess-1');
      expect(runtime.getRuntime('agy').store.getSessions()).toHaveLength(1);

      await runtime.sendPrompt(
        'agy',
        session.id,
        [
          { type: 'text', text: 'check [#image1]' },
          { type: 'image', mimeType: 'image/png', data: PNG_1X1_BASE64 },
        ],
        'check [#image1]'
      );

      const agy = registry.byAgent.get('agy')!;
      expect(agy.sendPrompt).toHaveBeenCalledTimes(1);
      const savedImages = sqliteStore.getSessionImages(runtime.workspaceKey, 'agy', session.id);
      expect(savedImages.get(0)).toHaveLength(1);
      expect(savedImages.get(0)?.[0].token).toBe('[#image1]');

      agy.eventBus.emit({
        type: 'acp/agentMessageChunk',
        payload: { sessionId: session.id, text: 'Looks good' },
      });
      agy.eventBus.emit({
        type: 'acp/turnFinished',
        payload: { sessionId: session.id, stopReason: 'end_turn' },
      });

      expect(receivedEvents).toHaveLength(2);
      const asstTurn = runtime.getRuntime('agy').store.getSessions()[0].turns[1];
      expect(asstTurn.text).toBe('Looks good');
      expect(asstTurn.isStreaming).toBe(false);

      await runtime.deleteSession('agy', session.id);
      expect(agy.deleteSession).toHaveBeenCalledWith(session.id);
      expect(runtime.getRuntime('agy').store.getSessions()).toHaveLength(0);
      expect(sqliteStore.getSessionImages(runtime.workspaceKey, 'agy', session.id).size).toBe(0);
    } finally {
      runtime.dispose();
      sqliteStore.close();
    }
  });

  it('loads unloaded sessions before sendPrompt and disposes both backends', async () => {
    const homeDir = makeTempDir();
    const cwd = makeTempDir();
    const sqliteStore = new DuneSqliteStore({ homeDir, gcIntervalMs: 0 });
    const runtime = new WorkspaceRuntime({
      cwd,
      homeDir,
      sqliteStore,
      getConfig: () => DEFAULT_DAEMON_CONFIG,
      createBackend: registry.createBackend,
    });

    const agy = registry.byAgent.get('agy')!;
    const pi = registry.byAgent.get('pi')!;

    try {
      await runtime.sendPrompt('pi', 'remote-pi-1', 'hello', 'hello');
      expect(pi.loadSession).toHaveBeenCalledWith('remote-pi-1');
      expect(pi.sendPrompt).toHaveBeenCalledWith('remote-pi-1', 'hello');
    } finally {
      runtime.dispose();
      sqliteStore.close();
    }

    expect(agy.dispose).toHaveBeenCalledTimes(1);
    expect(pi.dispose).toHaveBeenCalledTimes(1);
  });

  it('merges agy and pi history sessions sorted by updatedAt and injects clean historyRefs on sendPrompt', async () => {
    const homeDir = makeTempDir();
    const cwd = makeTempDir();
    const sqliteStore = new DuneSqliteStore({ homeDir, gcIntervalMs: 0 });
    const runtime = new WorkspaceRuntime({
      cwd,
      homeDir,
      sqliteStore,
      getConfig: () => DEFAULT_DAEMON_CONFIG,
      createBackend: registry.createBackend,
    });

    const agy = registry.byAgent.get('agy')!;
    const pi = registry.byAgent.get('pi')!;

    try {
      agy.listSessions.mockResolvedValueOnce([
        { sessionId: 'agy-old', title: 'Agy Old', updatedAt: 100 },
      ]);
      pi.listSessions.mockResolvedValueOnce([
        { sessionId: 'pi-new', title: 'Pi New', updatedAt: 200 },
      ]);

      const merged = await runtime.listAllHistorySessions();
      expect(merged.map((s) => `${s.agentId}:${s.sessionId}`)).toEqual([
        'pi:pi-new',
        'agy:agy-old',
      ]);

      pi.loadSession.mockResolvedValueOnce([
        { id: 'u1', role: 'user', text: 'Earlier plan', createdAt: 10 },
        {
          id: 'a1',
          role: 'assistant',
          text: 'Agreed on approach X.',
          thought: 'secret thought',
          toolCalls: [{ sessionId: 'pi-new', toolCallId: 't1', title: 'Read', status: 'completed' }],
          createdAt: 11,
        },
      ]);

      await runtime.sendPrompt(
        'agy',
        'agy-old',
        'Continue implementing',
        'Continue implementing',
        false,
        undefined,
        [{ sessionId: 'pi-new', agentId: 'pi', title: 'Pi New' }]
      );

      const sentPrompt = agy.sendPrompt.mock.calls[0]?.[1] as string;
      expect(sentPrompt).toContain('<referenced_session title="Pi New" agent="pi">');
      expect(sentPrompt).toContain('User: Earlier plan');
      expect(sentPrompt).toContain('Assistant: Agreed on approach X.');
      expect(sentPrompt).not.toContain('secret thought');
      expect(sentPrompt).toContain('Continue implementing');

      const agySession = runtime.getRuntime('agy').store.getSessions().find((s) => s.id === 'agy-old');
      const lastUserTurn = agySession?.turns.find((t) => t.role === 'user');
      expect(lastUserTurn?.text).toBe('Continue implementing');
      expect(lastUserTurn?.historyRefs).toEqual([
        { sessionId: 'pi-new', agentId: 'pi', title: 'Pi New' },
      ]);
    } finally {
      runtime.dispose();
      sqliteStore.close();
    }
  });
});
