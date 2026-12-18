import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildSessionConfigFromCache,
  loadCachedAgentModelConfig,
  saveCachedAgentModelConfig,
} from '../src/modelConfigCache.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dune-model-cache-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('modelConfigCache', () => {
  it('returns null when cache file is missing or malformed', () => {
    const homeDir = makeTempDir();
    expect(loadCachedAgentModelConfig('pi', homeDir)).toBeNull();

    fs.writeFileSync(path.join(homeDir, 'model-config-cache.json'), '{bad json', 'utf8');
    expect(loadCachedAgentModelConfig('pi', homeDir)).toBeNull();
  });

  it('ignores empty model and effort lists', () => {
    const homeDir = makeTempDir();
    const saved = saveCachedAgentModelConfig(
      'pi',
      {
        modelId: 'anthropic/claude-sonnet-4',
        availableModels: [],
        availableEfforts: [],
      },
      homeDir
    );
    expect(saved).toBe(false);
    expect(loadCachedAgentModelConfig('pi', homeDir)).toBeNull();
  });

  it('saves per-agent model options and skips duplicate writes', () => {
    const homeDir = makeTempDir();
    const piConfig = {
      modelId: 'anthropic/claude-sonnet-4',
      modelName: 'Claude Sonnet 4',
      modelConfigId: 'model',
      availableModels: [
        { value: 'anthropic/claude-sonnet-4', name: 'Claude Sonnet 4' },
        { value: 'openai/gpt-5', name: 'GPT-5' },
      ],
      effortId: 'medium',
      effortLabel: 'Medium',
      effortConfigId: 'thought_level',
      availableEfforts: [
        { value: 'low', name: 'Low' },
        { value: 'medium', name: 'Medium' },
        { value: 'high', name: 'High' },
      ],
    };

    expect(saveCachedAgentModelConfig('pi', piConfig, homeDir)).toBe(true);
    expect(saveCachedAgentModelConfig('pi', piConfig, homeDir)).toBe(false);

    const loadedPi = loadCachedAgentModelConfig('pi', homeDir);
    expect(loadedPi).not.toBeNull();
    expect(loadedPi!.availableModels).toEqual(piConfig.availableModels);
    expect(loadedPi!.availableEfforts).toEqual(piConfig.availableEfforts);
    expect(loadCachedAgentModelConfig('agy', homeDir)).toBeNull();

    expect(
      saveCachedAgentModelConfig(
        'agy',
        {
          modelId: 'gemini-3-pro',
          modelName: 'Gemini 3 Pro',
          availableModels: [{ value: 'gemini-3-pro', name: 'Gemini 3 Pro' }],
        },
        homeDir
      )
    ).toBe(true);
    expect(loadCachedAgentModelConfig('agy', homeDir)?.availableModels).toEqual([
      { value: 'gemini-3-pro', name: 'Gemini 3 Pro' },
    ]);
  });

  it('builds SessionConfigState with preferred workspace defaults', () => {
    const homeDir = makeTempDir();
    saveCachedAgentModelConfig(
      'pi',
      {
        modelId: 'anthropic/claude-sonnet-4',
        modelName: 'Claude Sonnet 4',
        modelConfigId: 'model',
        availableModels: [
          { value: 'anthropic/claude-sonnet-4', name: 'Claude Sonnet 4' },
          { value: 'openai/gpt-5', name: 'GPT-5' },
        ],
        effortId: 'medium',
        effortLabel: 'Medium',
        effortConfigId: 'thought_level',
        availableEfforts: [
          { value: 'low', name: 'Low' },
          { value: 'medium', name: 'Medium' },
          { value: 'high', name: 'High' },
        ],
      },
      homeDir
    );

    const cached = loadCachedAgentModelConfig('pi', homeDir)!;
    const resolved = buildSessionConfigFromCache(cached, {
      modelId: 'openai/gpt-5',
      effortId: 'high',
    });

    expect(resolved.modelId).toBe('openai/gpt-5');
    expect(resolved.modelName).toBe('GPT-5');
    expect(resolved.effortId).toBe('high');
    expect(resolved.effortLabel).toBe('High');
    expect(resolved.availableModels).toHaveLength(2);
    expect(resolved.availableEfforts).toHaveLength(3);
  });
});
