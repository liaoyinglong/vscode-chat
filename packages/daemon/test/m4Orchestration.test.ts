import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from '@effect/vitest';
import { Effect, Exit, Layer } from 'effect';
import { DEFAULT_DAEMON_CONFIG } from '../src/config.js';
import { DaemonSessionMessagingError } from '../src/errors.js';
import { SendSessionError } from '../src/sessionMessaging.js';
import {
  SessionMessagingLive,
  SessionMessagingService,
} from '../src/sessionMessagingService.js';
import { makeSqliteStoreLayer } from '../src/sqliteStore.js';
import {
  makeWorkspaceRuntimeManagerLayer,
  WorkspaceRuntimeManagerService,
} from '../src/workspaceRuntimeService.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duneagent-m4-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('M4 orchestration services', () => {
  it.effect('wires WorkspaceRuntimeManagerService to :memory: SqliteStoreService', () => {
    const dir = createTempDir();
    const sqliteLayer = makeSqliteStoreLayer({
      homeDir: dir,
      dbPath: ':memory:',
      gcIntervalMs: 0,
    });
    const managerLayer = makeWorkspaceRuntimeManagerLayer({
      homeDir: dir,
      getConfig: () => DEFAULT_DAEMON_CONFIG,
    }).pipe(Layer.provide(sqliteLayer));

    return Effect.gen(function* () {
      const wsSvc = yield* WorkspaceRuntimeManagerService;
      const listBefore = yield* wsSvc.list;
      expect(listBefore).toEqual([]);
      expect(wsSvc.manager.getDailyUsageSummary().inputTokens).toBe(0);
    }).pipe(Effect.provide(managerLayer));
  });

  it.effect('maps SendSessionError to DaemonSessionMessagingError cleanly', () =>
    Effect.gen(function* () {
      const messaging = yield* SessionMessagingService;
      const envelope = messaging.formatEnvelope({
        targetSessionId: 'target-1',
        message: 'hello',
        fromSessionId: 'sender-1',
        hop: 1,
        maxHops: 6,
      });
      expect(envelope).toContain('[Agent Message]');
      expect(envelope).toContain('Target session: target-1');

      const exit = yield* Effect.exit(
        messaging.runSend(
          'target-1',
          { message: 'hello' },
          async () => {
            throw new SendSessionError('busy', 409);
          }
        )
      );
      expect(Exit.isFailure(exit)).toBe(true);
      if (Exit.isFailure(exit)) {
        const pretty = exit.cause.reasons[0];
        expect(pretty?._tag).toBe('Fail');
        if (pretty && pretty._tag === 'Fail') {
          expect(pretty.error).toBeInstanceOf(DaemonSessionMessagingError);
          expect(pretty.error.statusCode).toBe(409);
        }
      }
    }).pipe(Effect.provide(SessionMessagingLive))
  );
});
