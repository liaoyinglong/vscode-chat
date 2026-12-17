import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { TypedEventBus, type AgentEvent } from '../src/agentBackend.js';
import { DEFAULT_DAEMON_CONFIG } from '../src/config.js';
import { DuneSqliteStore } from '../src/sqliteStore.js';

const mockBackends: Record<string, FakeBackend> = {};

class FakeBackend {
  public readonly eventBus = new TypedEventBus<AgentEvent>();
  public readonly liveSessions = new Set<string>();

  public onEvent(listener: (event: AgentEvent) => void): () => void {
    return this.eventBus.subscribe(listener);
  }
  public readonly createSession = vi.fn(async () => {
    const id = `sess-${this.liveSessions.size + 1}`;
    this.liveSessions.add(id);
    return id;
  });
  public readonly loadSession = vi.fn(async (id: string) => {
    this.liveSessions.add(id);
    return [];
  });
  public readonly deleteSession = vi.fn(async (id: string) => {
    this.liveSessions.delete(id);
  });
  public readonly listSessions = vi.fn(async () => []);
  public readonly sendPrompt = vi.fn(async () => {});
  public readonly cancelTurn = vi.fn(async () => {});
  public readonly setConfigOption = vi.fn(async () => null);
  public readonly setDefaultConfig = vi.fn();
  public readonly getSessionConfig = vi.fn(() => null);
  public readonly getSessionUsage = vi.fn(() => null);
  public readonly getAvailableCommands = vi.fn(() => []);
  public readonly hasLiveSession = vi.fn((id: string) => this.liveSessions.has(id));
  public readonly dispose = vi.fn();

  constructor(key: string) {
    mockBackends[key] = this;
  }
}

vi.mock('../src/acpClient.js', () => ({
  AgyAcpClient: class extends FakeBackend {
    constructor() {
      super('agy');
    }
  },
}));

vi.mock('../src/piBackend.js', () => ({
  PiBackend: class extends FakeBackend {
    constructor() {
      super('pi');
    }
  },
}));

const { WorkspaceRuntime } = await import('../src/workspaceRuntime.js');

const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dune-ws-rt-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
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
      onEvent: ({ event }) => receivedEvents.push(event),
    });

    try {
      const session = await runtime.createSession('agy');
      expect(session.id).toBe('sess-1');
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

      expect(mockBackends.agy.sendPrompt).toHaveBeenCalledTimes(1);
      const savedImages = sqliteStore.getSessionImages(runtime.workspaceKey, 'agy', session.id);
      expect(savedImages.get(0)).toHaveLength(1);
      expect(savedImages.get(0)?.[0].token).toBe('[#image1]');

      mockBackends.agy.eventBus.emit({
        type: 'acp/agentMessageChunk',
        payload: { sessionId: session.id, text: 'Looks good' },
      });
      mockBackends.agy.eventBus.emit({
        type: 'acp/turnFinished',
        payload: { sessionId: session.id, stopReason: 'end_turn' },
      });

      expect(receivedEvents).toHaveLength(2);
      const asstTurn = runtime.getRuntime('agy').store.getSessions()[0].turns[1];
      expect(asstTurn.text).toBe('Looks good');
      expect(asstTurn.isStreaming).toBe(false);

      await runtime.deleteSession('agy', session.id);
      expect(mockBackends.agy.deleteSession).toHaveBeenCalledWith(session.id);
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
    });

    try {
      await runtime.sendPrompt('pi', 'remote-pi-1', 'hello', 'hello');
      expect(mockBackends.pi.loadSession).toHaveBeenCalledWith('remote-pi-1');
      expect(mockBackends.pi.sendPrompt).toHaveBeenCalledWith('remote-pi-1', 'hello');
    } finally {
      runtime.dispose();
      sqliteStore.close();
    }

    expect(mockBackends.agy.dispose).toHaveBeenCalledTimes(1);
    expect(mockBackends.pi.dispose).toHaveBeenCalledTimes(1);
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
    });

    try {
      mockBackends.agy.listSessions.mockResolvedValueOnce([
        { sessionId: 'agy-old', title: 'Agy Old', updatedAt: 100 },
      ]);
      mockBackends.pi.listSessions.mockResolvedValueOnce([
        { sessionId: 'pi-new', title: 'Pi New', updatedAt: 200 },
      ]);

      const merged = await runtime.listAllHistorySessions();
      expect(merged.map((s) => `${s.agentId}:${s.sessionId}`)).toEqual([
        'pi:pi-new',
        'agy:agy-old',
      ]);

      mockBackends.pi.loadSession.mockResolvedValueOnce([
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

      const sentPrompt = mockBackends.agy.sendPrompt.mock.calls[0]?.[1] as string;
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
