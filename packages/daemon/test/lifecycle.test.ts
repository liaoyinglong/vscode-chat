import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  DAEMON_LOG_MAX_AGE_MS,
  DAEMON_LOG_MAX_TOTAL_BYTES,
  appendDaemonLog,
  getDaemonLogPath,
  isProcessAlive,
  pruneDaemonLogs,
  readDaemonState,
  removeDaemonState,
  rotateDaemonLog,
  writeDaemonState,
} from '../src/lifecycle.js';

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dune-lifecycle-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('daemon lifecycle state helpers', () => {
  it('writes, reads, and validates daemon.json state files', () => {
    const homeDir = makeTempDir();
    expect(readDaemonState(homeDir)).toBeNull();

    const state = {
      pid: process.pid,
      host: '127.0.0.1',
      port: 4321,
      token: 'abc',
      startedAt: 1000,
      version: '0.1.0',
    };
    writeDaemonState(state, homeDir);
    expect(readDaemonState(homeDir)).toEqual(state);

    fs.writeFileSync(path.join(homeDir, 'daemon.json'), JSON.stringify({ pid: 'bad' }), 'utf8');
    expect(readDaemonState(homeDir)).toBeNull();
  });

  it('removes daemon.json only when PID matches when onlyIfPid is supplied', () => {
    const homeDir = makeTempDir();
    writeDaemonState(
      { pid: 99999, host: '127.0.0.1', port: 1234, token: 't', startedAt: 1, version: '0.1.0' },
      homeDir
    );
    removeDaemonState(homeDir, 11111);
    expect(readDaemonState(homeDir)).not.toBeNull();

    removeDaemonState(homeDir, 99999);
    expect(readDaemonState(homeDir)).toBeNull();
  });

  it('checks process liveness accurately for current and invalid PIDs', () => {
    expect(isProcessAlive(process.pid)).toBe(true);
    expect(isProcessAlive(0)).toBe(false);
    expect(isProcessAlive(-1)).toBe(false);
  });
});

describe('daemon log rotation and retention', () => {
  it('uses 100 MB total cap and 15 day retention defaults', () => {
    expect(DAEMON_LOG_MAX_TOTAL_BYTES).toBe(100 * 1024 * 1024);
    expect(DAEMON_LOG_MAX_AGE_MS).toBe(15 * 24 * 60 * 60 * 1000);
  });

  it('rotates active daemon.log when appending past maxFileBytes', () => {
    const homeDir = makeTempDir();
    const opts = { maxFileBytes: 40, maxTotalBytes: 200, maxAgeMs: 10_000, now: 1_700_000_000_000 };

    appendDaemonLog(homeDir, 'a'.repeat(30), opts);
    appendDaemonLog(homeDir, 'b'.repeat(30), opts);

    const files = fs.readdirSync(homeDir).filter((name) => name.startsWith('daemon.log'));
    expect(files.some((name) => name === 'daemon.log')).toBe(true);
    expect(files.some((name) => name.startsWith('daemon.log.'))).toBe(true);
    expect(fs.readFileSync(getDaemonLogPath(homeDir), 'utf8')).toContain('b'.repeat(30));
  });

  it('prunes rotated logs older than maxAgeMs', () => {
    const homeDir = makeTempDir();
    const now = 1_700_000_000_000;
    const oldFile = path.join(homeDir, 'daemon.log.old');
    const freshFile = path.join(homeDir, 'daemon.log.fresh');
    fs.writeFileSync(oldFile, 'old', 'utf8');
    fs.writeFileSync(freshFile, 'fresh', 'utf8');

    const oldTime = new Date(now - 16 * 24 * 60 * 60 * 1000);
    const freshTime = new Date(now - 2 * 24 * 60 * 60 * 1000);
    fs.utimesSync(oldFile, oldTime, oldTime);
    fs.utimesSync(freshFile, freshTime, freshTime);

    pruneDaemonLogs(homeDir, { now });

    expect(fs.existsSync(oldFile)).toBe(false);
    expect(fs.existsSync(freshFile)).toBe(true);
  });

  it('prunes oldest rotated logs when total size exceeds maxTotalBytes', () => {
    const homeDir = makeTempDir();
    const now = 1_700_000_000_000;
    const active = getDaemonLogPath(homeDir);
    const arch1 = path.join(homeDir, 'daemon.log.1');
    const arch2 = path.join(homeDir, 'daemon.log.2');
    fs.writeFileSync(arch1, 'x'.repeat(50), 'utf8');
    fs.writeFileSync(arch2, 'y'.repeat(50), 'utf8');
    fs.writeFileSync(active, 'z'.repeat(60), 'utf8');

    fs.utimesSync(arch1, new Date(now - 3000), new Date(now - 3000));
    fs.utimesSync(arch2, new Date(now - 2000), new Date(now - 2000));

    pruneDaemonLogs(homeDir, { maxTotalBytes: 110, maxAgeMs: 60_000, now });

    expect(fs.existsSync(arch1)).toBe(false);
    expect(fs.existsSync(arch2)).toBe(true);
    expect(fs.existsSync(active)).toBe(true);
  });

  it('rotates and removes oversized active daemon.log on startup', () => {
    const homeDir = makeTempDir();
    const now = 1_700_000_000_000;
    fs.writeFileSync(getDaemonLogPath(homeDir), 'x'.repeat(200), 'utf8');

    rotateDaemonLog(homeDir, { maxFileBytes: 50, maxTotalBytes: 100, now });

    const files = fs.readdirSync(homeDir).filter((name) => name.startsWith('daemon.log'));
    expect(files).toEqual([]);
  });
});
