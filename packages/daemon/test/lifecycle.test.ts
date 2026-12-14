import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  isProcessAlive,
  readDaemonState,
  removeDaemonState,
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
