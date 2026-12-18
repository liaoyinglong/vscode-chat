import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  Cause,
  Effect,
  Fiber,
  Layer,
  Logger,
  Queue,
  References,
  type Scope,
} from 'effect';
import {
  DAEMON_LOG_MAX_AGE_MS,
  DAEMON_LOG_MAX_FILE_BYTES,
  DAEMON_LOG_MAX_TOTAL_BYTES,
  getDaemonLogPath,
  pruneDaemonLogs,
} from './lifecycle.js';

export interface DaemonLogAnnotations {
  readonly traceId?: string;
  readonly workspaceKey?: string;
  readonly sessionId?: string;
  readonly agentId?: string;
  readonly rpcMethod?: string;
  readonly [key: string]: unknown;
}

export interface DaemonLogEntry {
  readonly ts: string;
  readonly level: string;
  readonly message: string;
  readonly annotations: Record<string, unknown>;
  readonly spans?: Record<string, number>;
  readonly cause?: string;
}

export interface DaemonFileLoggerOptions {
  readonly homeDir?: string;
  readonly logPath?: string;
  readonly maxFileBytes?: number;
  readonly maxTotalBytes?: number;
  readonly maxAgeMs?: number;
  readonly tty?: boolean;
  readonly flushIntervalMs?: number;
}

function formatMessage(message: unknown): string {
  if (typeof message === 'string') {
    return message;
  }
  if (Array.isArray(message)) {
    return message
      .map((item) => (typeof item === 'string' ? item : safeJsonStringify(item)))
      .join(' ');
  }
  return safeJsonStringify(message);
}

function safeJsonStringify(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function formatArchiveTimestamp(nowMs: number): string {
  const iso = new Date(nowMs).toISOString();
  return iso.replace(/[-:]/g, '').replace('T', '-').replace('.', '-').replace('Z', '');
}

export function formatLogEntry(options: Logger.Options<unknown>): DaemonLogEntry {
  const rawAnnotations = options.fiber.getRef(References.CurrentLogAnnotations);
  const annotations: Record<string, unknown> = { ...rawAnnotations };
  const rawSpans = options.fiber.getRef(References.CurrentLogSpans);
  const nowMs = options.date.getTime();
  let spans: Record<string, number> | undefined;
  if (rawSpans.length > 0) {
    spans = {};
    for (const [label, startedAt] of rawSpans) {
      spans[label] = Math.max(0, nowMs - startedAt);
    }
  }
  const hasCause = options.cause.reasons.length > 0;
  return {
    ts: options.date.toISOString(),
    level: options.logLevel,
    message: formatMessage(options.message),
    annotations,
    ...(spans ? { spans } : {}),
    ...(hasCause ? { cause: Cause.pretty(options.cause) } : {}),
  };
}

export function formatNdjsonLine(entry: DaemonLogEntry): string {
  return `${safeJsonStringify(entry)}\n`;
}

export function formatTtyLine(entry: DaemonLogEntry): string {
  const ctxParts: string[] = [];
  for (const key of ['traceId', 'workspaceKey', 'sessionId', 'agentId', 'rpcMethod']) {
    const val = entry.annotations[key];
    if (val !== undefined && val !== null && val !== '') {
      ctxParts.push(`${key}=${String(val)}`);
    }
  }
  const ctx = ctxParts.length > 0 ? ` [${ctxParts.join(' ')}]` : '';
  const suffix = entry.cause ? `\n${entry.cause}` : '';
  return `${entry.ts} ${entry.level.toUpperCase()}${ctx} ${entry.message}${suffix}\n`;
}

/**
 * Single-writer file sink with Windows-safe rotation: closes the active file
 * descriptor before renaming so `fs.renameSync` does not fail with `EBUSY`/`EPERM`.
 */
class RotatingLogWriter {
  private fd: number | null = null;
  private activeBytes = 0;
  private readonly dir: string;
  private readonly logPath: string;
  private readonly maxFileBytes: number;
  private readonly maxTotalBytes: number;
  private readonly maxAgeMs: number;

  constructor(options: {
    logPath: string;
    maxFileBytes: number;
    maxTotalBytes: number;
    maxAgeMs: number;
  }) {
    this.logPath = options.logPath;
    this.dir = path.dirname(options.logPath);
    this.maxTotalBytes = options.maxTotalBytes;
    this.maxFileBytes = Math.min(options.maxFileBytes, options.maxTotalBytes);
    this.maxAgeMs = options.maxAgeMs;
  }

  private ensureOpen(): number {
    if (this.fd !== null) {
      return this.fd;
    }
    fs.mkdirSync(this.dir, { recursive: true });
    this.fd = fs.openSync(this.logPath, 'a');
    try {
      this.activeBytes = fs.fstatSync(this.fd).size;
    } catch {
      this.activeBytes = 0;
    }
    return this.fd;
  }

  private rotateLocked(nowMs: number): void {
    this.close();
    if (fs.existsSync(this.logPath)) {
      const stamp = formatArchiveTimestamp(nowMs);
      let archivePath = path.join(this.dir, `daemon.log.${stamp}`);
      let seq = 1;
      while (fs.existsSync(archivePath)) {
        archivePath = path.join(this.dir, `daemon.log.${stamp}-${seq++}`);
      }
      try {
        fs.renameSync(this.logPath, archivePath);
      } catch {
        // ignore rename race; prune still enforces quota
      }
    }
    pruneDaemonLogs(this.dir, {
      maxTotalBytes: this.maxTotalBytes,
      maxFileBytes: this.maxFileBytes,
      maxAgeMs: this.maxAgeMs,
      now: nowMs,
    });
  }

  public writeBatch(lines: ReadonlyArray<string>): void {
    if (lines.length === 0) {
      return;
    }
    let fd = this.ensureOpen();
    let pending: string[] = [];
    let pendingBytes = 0;

    const flushPending = () => {
      if (pending.length === 0) {
        return;
      }
      const chunk = pending.join('');
      fs.writeSync(fd, chunk, null, 'utf8');
      this.activeBytes += pendingBytes;
      pending = [];
      pendingBytes = 0;
    };

    for (const line of lines) {
      const lineBytes = Buffer.byteLength(line, 'utf8');
      if (this.activeBytes + pendingBytes > 0 && this.activeBytes + pendingBytes + lineBytes > this.maxFileBytes) {
        flushPending();
        this.rotateLocked(Date.now());
        fd = this.ensureOpen();
      }
      pending.push(line);
      pendingBytes += lineBytes;
    }
    flushPending();
  }

  public close(): void {
    if (this.fd !== null) {
      try {
        fs.closeSync(this.fd);
      } catch {
        // ignore close errors on shutdown
      }
      this.fd = null;
      this.activeBytes = 0;
    }
  }
}

export function makeDaemonFileLogger(
  options: DaemonFileLoggerOptions = {}
): Effect.Effect<Logger.Logger<unknown, void>, never, Scope.Scope> {
  const logPath = options.logPath ?? getDaemonLogPath(options.homeDir);
  const maxFileBytes = options.maxFileBytes ?? DAEMON_LOG_MAX_FILE_BYTES;
  const maxTotalBytes = options.maxTotalBytes ?? DAEMON_LOG_MAX_TOTAL_BYTES;
  const maxAgeMs = options.maxAgeMs ?? DAEMON_LOG_MAX_AGE_MS;
  const writeTty = options.tty ?? Boolean(process.stderr.isTTY);

  return Effect.gen(function* () {
    const queue = yield* Queue.unbounded<string>();
    const writer = new RotatingLogWriter({
      logPath,
      maxFileBytes,
      maxTotalBytes,
      maxAgeMs,
    });

    const flushQueued = (): Effect.Effect<void> =>
      Queue.clear(queue).pipe(
        Effect.tap((batch) =>
          Effect.sync(() => {
            if (batch.length > 0) {
              writer.writeBatch(batch);
            }
          })
        ),
        Effect.asVoid
      );

    const writerFiber = yield* Effect.forkScoped(
      Effect.forever(
        Effect.gen(function* () {
          const first = yield* Queue.take(queue);
          const rest = yield* Queue.clear(queue);
          yield* Effect.sync(() => {
            writer.writeBatch([first, ...rest]);
          });
        })
      )
    );

    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        yield* Fiber.interrupt(writerFiber);
        yield* flushQueued();
        yield* Effect.sync(() => writer.close());
      })
    );

    return Logger.make<unknown, void>((logOptions) => {
      const entry = formatLogEntry(logOptions);
      Queue.offerUnsafe(queue, formatNdjsonLine(entry));
      if (writeTty) {
        process.stderr.write(formatTtyLine(entry));
      }
    });
  });
}

export function makeDaemonFileLoggerLayer(
  options: DaemonFileLoggerOptions = {}
): Layer.Layer<never> {
  return Logger.layer([makeDaemonFileLogger(options)], { mergeWithExisting: false });
}

export function makeMemoryLoggerLayer(): {
  readonly layer: Layer.Layer<never>;
  readonly entries: DaemonLogEntry[];
} {
  const entries: DaemonLogEntry[] = [];
  const logger = Logger.make<unknown, void>((logOptions) => {
    entries.push(formatLogEntry(logOptions));
  });
  return {
    entries,
    layer: Logger.layer([logger], { mergeWithExisting: false }),
  };
}

export function withDaemonLogContext<A, E, R>(
  effect: Effect.Effect<A, E, R>,
  annotations: DaemonLogAnnotations
): Effect.Effect<A, E, R> {
  return Effect.annotateLogs(effect, annotations);
}
