import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  DEFAULT_DAEMON_CONFIG,
  loadDaemonConfig,
  loadWorkspaceState,
  normalizeDaemonConfig,
  saveDaemonConfig,
  saveWorkspaceState,
  workspaceHash,
} from '../src/config.js';

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dune-config-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('daemon config', () => {
  it('returns defaults when config file does not exist or is invalid JSON', () => {
    const homeDir = makeTempDir();
    expect(loadDaemonConfig(homeDir)).toEqual(DEFAULT_DAEMON_CONFIG);

    fs.writeFileSync(path.join(homeDir, 'config.json'), '{not valid json', 'utf8');
    expect(loadDaemonConfig(homeDir)).toEqual(DEFAULT_DAEMON_CONFIG);
  });

  it('normalizes agent IDs and trims command/model fields', () => {
    const cfg = normalizeDaemonConfig({
      defaultAgent: 'pi',
      agyCommand: '  /opt/agy  ',
      piCommand: '   ',
      defaultModel: '  gpt-x ',
      defaultEffort: '  high ',
    });
    expect(cfg.defaultAgent).toBe('pi');
    expect(cfg.agyCommand).toBe('/opt/agy');
    expect(cfg.piCommand).toBe('pi');
    expect(cfg.defaultModel).toBe('gpt-x');
    expect(cfg.defaultEffort).toBe('high');

    const fallback = normalizeDaemonConfig({ defaultAgent: 'invalid' as 'agy' });
    expect(fallback.defaultAgent).toBe('agy');
  });

  it('persists patched daemon config atomically and merges with existing values', () => {
    const homeDir = makeTempDir();
    saveDaemonConfig({ defaultAgent: 'pi', defaultModel: 'model-a' }, homeDir);
    const updated = saveDaemonConfig({ defaultEffort: 'medium' }, homeDir);
    expect(updated.defaultAgent).toBe('pi');
    expect(updated.defaultModel).toBe('model-a');
    expect(updated.defaultEffort).toBe('medium');

    expect(loadDaemonConfig(homeDir)).toEqual(updated);
  });

  it('hashes workspace paths stably and round-trips workspace state', () => {
    const homeDir = makeTempDir();
    expect(workspaceHash('/repo/a/')).toBe(workspaceHash('/repo/a'));

    const state = {
      hiddenSessionIds: { agy: ['s-hidden'] },
      sessionSummaries: {
        agy: [{ id: 's-1', title: 'One', createdAt: 1, updatedAt: 2 }],
      },
      lastUsedConfig: { agy: { model: 'm1', effort: 'low' } },
    };
    saveWorkspaceState('/repo/a', state, homeDir);
    expect(loadWorkspaceState('/repo/a/', homeDir)).toEqual(state);
    expect(loadWorkspaceState('/repo/other', homeDir)).toEqual({
      hiddenSessionIds: {},
      sessionSummaries: {},
      lastUsedConfig: {},
    });
  });
});
