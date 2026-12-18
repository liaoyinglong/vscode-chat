import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DaemonHealthResponse, DaemonStateFile } from '@vscode-chat/shared/daemonProtocol';
import { getDaemonHomeDir, getDaemonStatePath } from './config.js';

export const DAEMON_LOG_MAX_TOTAL_BYTES = 100 * 1024 * 1024;
export const DAEMON_LOG_MAX_FILE_BYTES = 10 * 1024 * 1024;
export const DAEMON_LOG_MAX_AGE_MS = 15 * 24 * 60 * 60 * 1000;

export interface DaemonLogRotationOptions {
  maxTotalBytes?: number;
  maxFileBytes?: number;
  maxAgeMs?: number;
  now?: number;
}

export function getDaemonLogPath(homeDir?: string): string {
  return path.join(getDaemonHomeDir(homeDir), 'daemon.log');
}

function formatLogArchiveTimestamp(nowMs: number): string {
  const iso = new Date(nowMs).toISOString(); // 2026-12-14T09:20:35.123Z
  return iso.replace(/[-:]/g, '').replace('T', '-').replace('.', '-').replace('Z', '');
}

function listRotatedDaemonLogs(dir: string): Array<{ filePath: string; size: number; mtimeMs: number }> {
  let entries: string[];
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const archives: Array<{ filePath: string; size: number; mtimeMs: number }> = [];
  for (const name of entries) {
    if (!name.startsWith('daemon.log.')) {
      continue;
    }
    const filePath = path.join(dir, name);
    try {
      const stat = fs.statSync(filePath);
      if (stat.isFile()) {
        archives.push({ filePath, size: stat.size, mtimeMs: stat.mtimeMs });
      }
    } catch {
      // ignore files removed concurrently
    }
  }
  return archives.sort((a, b) => a.mtimeMs - b.mtimeMs || a.filePath.localeCompare(b.filePath));
}

export function pruneDaemonLogs(homeDir?: string, options: DaemonLogRotationOptions = {}): void {
  const dir = getDaemonHomeDir(homeDir);
  const maxTotalBytes = options.maxTotalBytes ?? DAEMON_LOG_MAX_TOTAL_BYTES;
  const maxAgeMs = options.maxAgeMs ?? DAEMON_LOG_MAX_AGE_MS;
  const now = options.now ?? Date.now();
  const activeLogPath = getDaemonLogPath(homeDir);

  let activeSize = 0;
  try {
    activeSize = fs.statSync(activeLogPath).size;
  } catch {
    activeSize = 0;
  }

  const remaining: Array<{ filePath: string; size: number; mtimeMs: number }> = [];
  for (const archive of listRotatedDaemonLogs(dir)) {
    if (now - archive.mtimeMs > maxAgeMs) {
      try {
        fs.unlinkSync(archive.filePath);
      } catch {
        // ignore
      }
      continue;
    }
    remaining.push(archive);
  }

  let totalBytes = activeSize + remaining.reduce((sum, item) => sum + item.size, 0);
  while (totalBytes > maxTotalBytes && remaining.length > 0) {
    const oldest = remaining.shift()!;
    try {
      fs.unlinkSync(oldest.filePath);
    } catch {
      // ignore
    }
    totalBytes -= oldest.size;
  }
}

export function rotateDaemonLog(
  homeDir?: string,
  options: DaemonLogRotationOptions & { force?: boolean } = {}
): void {
  const dir = getDaemonHomeDir(homeDir);
  const maxTotalBytes = options.maxTotalBytes ?? DAEMON_LOG_MAX_TOTAL_BYTES;
  const maxFileBytes = Math.min(options.maxFileBytes ?? DAEMON_LOG_MAX_FILE_BYTES, maxTotalBytes);
  const now = options.now ?? Date.now();
  const activeLogPath = getDaemonLogPath(homeDir);

  let activeSize = 0;
  try {
    activeSize = fs.statSync(activeLogPath).size;
  } catch {
    activeSize = 0;
  }

  if (activeSize > 0 && (options.force || activeSize >= maxFileBytes)) {
    const stamp = formatLogArchiveTimestamp(now);
    let archivePath = path.join(dir, `daemon.log.${stamp}`);
    let seq = 1;
    while (fs.existsSync(archivePath)) {
      archivePath = path.join(dir, `daemon.log.${stamp}-${seq++}`);
    }
    try {
      fs.renameSync(activeLogPath, archivePath);
    } catch {
      // ignore rename races; prune still runs below
    }
  }

  pruneDaemonLogs(homeDir, options);
}

export function appendDaemonLog(
  homeDir: string | undefined,
  line: string,
  options: DaemonLogRotationOptions = {}
): void {
  const dir = getDaemonHomeDir(homeDir);
  fs.mkdirSync(dir, { recursive: true });
  const logPath = getDaemonLogPath(homeDir);
  const text = line.endsWith('\n') ? line : `${line}\n`;
  const byteLength = Buffer.byteLength(text, 'utf8');
  const maxTotalBytes = options.maxTotalBytes ?? DAEMON_LOG_MAX_TOTAL_BYTES;
  const maxFileBytes = Math.min(options.maxFileBytes ?? DAEMON_LOG_MAX_FILE_BYTES, maxTotalBytes);

  let activeSize = 0;
  try {
    activeSize = fs.statSync(logPath).size;
  } catch {
    activeSize = 0;
  }
  if (activeSize > 0 && activeSize + byteLength > maxFileBytes) {
    rotateDaemonLog(homeDir, { ...options, force: true });
  }
  fs.appendFileSync(logPath, text, 'utf8');
}

export function getDaemonCliEntryPath(): string {
  if (typeof import.meta?.url === 'string' && import.meta.url.startsWith('file:')) {
    return fileURLToPath(new URL('./cli.js', import.meta.url));
  }
  return path.resolve(process.argv[1] ?? 'duneagent');
}

export function readDaemonState(homeDir?: string): DaemonStateFile | null {
  const statePath = getDaemonStatePath(homeDir);
  try {
    if (!fs.existsSync(statePath)) {
      return null;
    }
    const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8')) as Partial<DaemonStateFile>;
    if (
      typeof parsed.pid !== 'number' ||
      typeof parsed.port !== 'number' ||
      typeof parsed.host !== 'string' ||
      typeof parsed.token !== 'string'
    ) {
      return null;
    }
    return {
      pid: parsed.pid,
      host: parsed.host,
      port: parsed.port,
      token: parsed.token,
      startedAt: typeof parsed.startedAt === 'number' ? parsed.startedAt : Date.now(),
      version: typeof parsed.version === 'string' ? parsed.version : '0.1.0',
    };
  } catch {
    return null;
  }
}

export function writeDaemonState(state: DaemonStateFile, homeDir?: string): void {
  const statePath = getDaemonStatePath(homeDir);
  const dir = path.dirname(statePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${statePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(state, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(tmpPath, statePath);
}

export function removeDaemonState(homeDir?: string, onlyIfPid?: number): void {
  const statePath = getDaemonStatePath(homeDir);
  try {
    if (!fs.existsSync(statePath)) {
      return;
    }
    if (typeof onlyIfPid === 'number') {
      const existing = readDaemonState(homeDir);
      if (existing && existing.pid !== onlyIfPid) {
        return;
      }
    }
    fs.unlinkSync(statePath);
  } catch {
    // ignore
  }
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'EPERM';
  }
}

export function toClientHost(host: string): string {
  if (host === '0.0.0.0') return '127.0.0.1';
  if (host === '::') return '::1';
  return host;
}

export async function probeDaemonHealth(
  state: Pick<DaemonStateFile, 'host' | 'port' | 'pid'>,
  timeoutMs = 1500
): Promise<DaemonHealthResponse | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`http://${toClientHost(state.host)}:${state.port}/health`, {
      signal: controller.signal,
    });
    if (!res.ok) {
      return null;
    }
    const body = (await res.json()) as Partial<DaemonHealthResponse>;
    if (body.ok !== true || body.pid !== state.pid) {
      return null;
    }
    return body as DaemonHealthResponse;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function getRunningDaemon(
  homeDir?: string
): Promise<{ state: DaemonStateFile; health: DaemonHealthResponse } | null> {
  const state = readDaemonState(homeDir);
  if (!state) {
    return null;
  }
  if (!isProcessAlive(state.pid)) {
    removeDaemonState(homeDir, state.pid);
    return null;
  }
  const health = await probeDaemonHealth(state);
  if (!health) {
    if (!isProcessAlive(state.pid)) {
      removeDaemonState(homeDir, state.pid);
    }
    return null;
  }
  return { state, health };
}

async function waitForExit(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) {
      return true;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return !isProcessAlive(pid);
}

export async function requestDaemonShutdown(
  state: DaemonStateFile,
  homeDir?: string
): Promise<boolean> {
  try {
    await fetch(`http://${toClientHost(state.host)}:${state.port}/api/shutdown`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${state.token}` },
      signal: AbortSignal.timeout(2000),
    });
  } catch {
    // fallback to signal below
  }

  let exited = await waitForExit(state.pid, 3000);
  if (!exited && isProcessAlive(state.pid)) {
    try {
      process.kill(state.pid, 'SIGTERM');
    } catch {
      // ignore
    }
    exited = await waitForExit(state.pid, 2000);
  }
  if (exited) {
    removeDaemonState(homeDir, state.pid);
  }
  return exited;
}

export interface SpawnDaemonOptions {
  cliEntryPath?: string;
  homeDir?: string;
  host?: string;
  port?: number;
  timeoutMs?: number;
}

const START_LOCK_STALE_MS = 15_000;

export function getDaemonStartLockPath(homeDir?: string): string {
  return path.join(getDaemonHomeDir(homeDir), 'daemon.start.lock');
}

function tryAcquireStartLock(lockPath: string): boolean {
  try {
    const fd = fs.openSync(lockPath, 'wx', 0o600);
    try {
      fs.writeFileSync(
        fd,
        JSON.stringify({ pid: process.pid, startedAt: Date.now() }),
        'utf8'
      );
    } finally {
      fs.closeSync(fd);
    }
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== 'EEXIST') {
      throw err;
    }
    try {
      const raw = fs.readFileSync(lockPath, 'utf8');
      const parsed = JSON.parse(raw) as { pid?: number; startedAt?: number };
      const isStaleAge =
        typeof parsed.startedAt === 'number' && Date.now() - parsed.startedAt > START_LOCK_STALE_MS;
      const isOwnerDead = typeof parsed.pid === 'number' && !isProcessAlive(parsed.pid);
      if (isStaleAge || isOwnerDead) {
        fs.unlinkSync(lockPath);
      }
    } catch {
      // Lock may have been released concurrently or is unreadable; retry on next poll.
      try {
        const stat = fs.statSync(lockPath);
        if (Date.now() - stat.mtimeMs > START_LOCK_STALE_MS) {
          fs.unlinkSync(lockPath);
        }
      } catch {
        // ignore
      }
    }
    return false;
  }
}

function releaseStartLock(lockPath: string): void {
  try {
    const raw = fs.readFileSync(lockPath, 'utf8');
    const parsed = JSON.parse(raw) as { pid?: number };
    if (parsed.pid === process.pid) {
      fs.unlinkSync(lockPath);
    }
  } catch {
    // ignore already removed lock
  }
}

export async function ensureDaemonRunning(
  options: SpawnDaemonOptions = {}
): Promise<DaemonStateFile> {
  const homeDir = getDaemonHomeDir(options.homeDir);
  const existing = await getRunningDaemon(homeDir);
  if (existing) {
    return existing.state;
  }

  fs.mkdirSync(homeDir, { recursive: true });
  const lockPath = getDaemonStartLockPath(homeDir);
  const logPath = getDaemonLogPath(homeDir);
  const deadline = Date.now() + (options.timeoutMs ?? 8000);

  while (Date.now() < deadline) {
    const runningBeforeLock = await getRunningDaemon(homeDir);
    if (runningBeforeLock) {
      return runningBeforeLock.state;
    }

    if (!tryAcquireStartLock(lockPath)) {
      await new Promise((r) => setTimeout(r, 120));
      continue;
    }

    try {
      const runningAfterLock = await getRunningDaemon(homeDir);
      if (runningAfterLock) {
        return runningAfterLock.state;
      }

      const cliEntryPath = options.cliEntryPath ?? getDaemonCliEntryPath();
      const bootLogPath = path.join(homeDir, 'daemon.boot.log');
      const bootLogFd = fs.openSync(bootLogPath, 'a');

      const args = [cliEntryPath, 'daemon', 'start', '--foreground', '--home', homeDir];
      if (options.host) {
        args.push('--host', options.host);
      }
      if (typeof options.port === 'number' && options.port > 0) {
        args.push('--port', String(options.port));
      }

      const child = spawn(process.execPath, args, {
        detached: true,
        stdio: ['ignore', bootLogFd, bootLogFd],
        env: {
          ...process.env,
          DUNEAGENT_HOME: homeDir,
        },
      });
      child.unref();
      fs.closeSync(bootLogFd);

      while (Date.now() < deadline) {
        const running = await getRunningDaemon(homeDir);
        if (running) {
          return running.state;
        }
        await new Promise((r) => setTimeout(r, 120));
      }
    } finally {
      releaseStartLock(lockPath);
    }
  }

  throw new Error(`Daemon failed to start within ${options.timeoutMs ?? 8000}ms (see ${logPath})`);
}
