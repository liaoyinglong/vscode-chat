import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';
import {
  DaemonAuthError,
  DaemonBackendError,
  DaemonConfigError,
  DaemonRpcError,
  DaemonSessionMessagingError,
  DaemonStoreError,
  fromSendSessionError,
  toSendSessionError,
} from '../src/errors.js';
import { SendSessionError } from '../src/sessionMessaging.js';
import {
  makeDaemonFileLoggerLayer,
  makeMemoryLoggerLayer,
  withDaemonLogContext,
  type DaemonLogEntry,
} from '../src/telemetry.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duneagent-telemetry-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('telemetry logger', () => {
  it.effect('captures structured annotations and spans in memory without touching disk', () => {
    const mem = makeMemoryLoggerLayer();
    return withDaemonLogContext(
      Effect.log('rpc dispatched').pipe(Effect.withLogSpan('handleRpc')),
      {
        traceId: 'trace-1',
        workspaceKey: '/repo',
        sessionId: 'sess-1',
        agentId: 'agy',
        rpcMethod: 'prompt/send',
      }
    ).pipe(
      Effect.provide(mem.layer),
      Effect.tap(() =>
        Effect.sync(() => {
          expect(mem.entries).toHaveLength(1);
          const entry = mem.entries[0]!;
          expect(entry.level).toBe('Info');
          expect(entry.message).toBe('rpc dispatched');
          expect(entry.annotations).toMatchObject({
            traceId: 'trace-1',
            workspaceKey: '/repo',
            sessionId: 'sess-1',
            agentId: 'agy',
            rpcMethod: 'prompt/send',
          });
          expect(typeof entry.spans?.handleRpc).toBe('number');
        })
      )
    );
  });

  it('writes NDJSON entries, flushes on shutdown, and rotates safely on size limit', async () => {
    const dir = createTempDir();
    const logPath = path.join(dir, 'daemon.log');

    const program = Effect.gen(function* () {
      for (let i = 0; i < 12; i++) {
        yield* withDaemonLogContext(Effect.log(`entry-${i}-${'x'.repeat(40)}`), {
          traceId: `t-${i}`,
        });
      }
    }).pipe(
      Effect.provide(
        makeDaemonFileLoggerLayer({
          logPath,
          maxFileBytes: 450,
          maxTotalBytes: 2000,
          tty: false,
        })
      )
    );

    await Effect.runPromise(program);

    const files = fs.readdirSync(dir);
    const archives = files.filter((f) => f.startsWith('daemon.log.'));
    expect(archives.length).toBeGreaterThanOrEqual(1);
    expect(fs.existsSync(logPath)).toBe(true);

    const allLines = [
      ...archives.flatMap((name) =>
        fs
          .readFileSync(path.join(dir, name), 'utf8')
          .split('\n')
          .filter(Boolean)
      ),
      ...fs
        .readFileSync(logPath, 'utf8')
        .split('\n')
        .filter(Boolean),
    ];

    expect(allLines.length).toBe(12);
    const parsed = allLines.map((line) => JSON.parse(line) as DaemonLogEntry);
    expect(parsed.every((e) => typeof e.ts === 'string' && e.annotations.traceId)).toBe(true);
  });
});

describe('daemon tagged errors', () => {
  it('constructs tagged errors for all domains and maps SendSessionError cleanly', () => {
    expect(new DaemonConfigError({ message: 'bad config' })._tag).toBe('DaemonConfigError');
    expect(new DaemonStoreError({ message: 'db error' })._tag).toBe('DaemonStoreError');
    expect(new DaemonBackendError({ message: 'spawn failed' })._tag).toBe('DaemonBackendError');
    expect(new DaemonAuthError({ message: 'denied', statusCode: 403 })._tag).toBe(
      'DaemonAuthError'
    );
    expect(new DaemonRpcError({ message: 'unknown method' })._tag).toBe('DaemonRpcError');

    const original = new SendSessionError('busy', 409);
    const tagged = fromSendSessionError(original, 'sess-9');
    expect(tagged).toBeInstanceOf(DaemonSessionMessagingError);
    expect(tagged._tag).toBe('DaemonSessionMessagingError');
    expect(tagged.statusCode).toBe(409);
    expect(tagged.sessionId).toBe('sess-9');

    const restored = toSendSessionError(tagged);
    expect(restored).toBeInstanceOf(SendSessionError);
    expect(restored.message).toBe('busy');
    expect(restored.statusCode).toBe(409);
  });
});
