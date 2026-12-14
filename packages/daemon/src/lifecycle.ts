import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DaemonHealthResponse, DaemonStateFile } from '@vscode-chat/shared/daemonProtocol';
import { getDaemonHomeDir, getDaemonStatePath } from './config.js';

export function getDaemonLogPath(homeDir?: string): string {
  return path.join(getDaemonHomeDir(homeDir), 'daemon.log');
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

export async function probeDaemonHealth(
  state: Pick<DaemonStateFile, 'host' | 'port' | 'pid'>,
  timeoutMs = 1500
): Promise<DaemonHealthResponse | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`http://${state.host}:${state.port}/health`, {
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
    await fetch(`http://${state.host}:${state.port}/api/shutdown`, {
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

export async function ensureDaemonRunning(
  options: SpawnDaemonOptions = {}
): Promise<DaemonStateFile> {
  const existing = await getRunningDaemon(options.homeDir);
  if (existing) {
    return existing.state;
  }

  const cliEntryPath = options.cliEntryPath ?? getDaemonCliEntryPath();
  const homeDir = getDaemonHomeDir(options.homeDir);
  fs.mkdirSync(homeDir, { recursive: true });
  const logPath = getDaemonLogPath(homeDir);
  const logFd = fs.openSync(logPath, 'a');

  const args = [cliEntryPath, 'daemon', 'start', '--foreground', '--home', homeDir];
  if (options.host) {
    args.push('--host', options.host);
  }
  if (typeof options.port === 'number' && options.port > 0) {
    args.push('--port', String(options.port));
  }

  const child = spawn(process.execPath, args, {
    detached: true,
    stdio: ['ignore', logFd, logFd],
    env: {
      ...process.env,
      DUNEAGENT_HOME: homeDir,
    },
  });
  child.unref();
  fs.closeSync(logFd);

  const deadline = Date.now() + (options.timeoutMs ?? 8000);
  while (Date.now() < deadline) {
    const running = await getRunningDaemon(homeDir);
    if (running) {
      return running.state;
    }
    await new Promise((r) => setTimeout(r, 120));
  }

  throw new Error(`Daemon failed to start within ${options.timeoutMs ?? 8000}ms (see ${logPath})`);
}
