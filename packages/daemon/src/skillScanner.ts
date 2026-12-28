import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AgentId, SlashCommandItem } from '@vscode-chat/shared/protocol';

interface SkillRoot {
  dir: string;
  source: string;
}

function parseFrontmatter(text: string): { name: string; description: string } {
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
  if (!head) {
    return { name: '', description: '' };
  }
  const readField = (key: string): string => {
    const match = new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(head);
    if (!match) {
      return '';
    }
    let val = match[1].trim();
    if (/^[>|]-?$/.test(val)) {
      const rest = head.slice(match.index + match[0].length + 1).split(/\r?\n/);
      const end = rest.findIndex((line) => !/^\s/.test(line));
      val = rest
        .slice(0, end < 0 ? rest.length : end)
        .map((line) => line.trim())
        .join(' ');
    }
    return val.replace(/^(["'])(.*)\1$/, '$2').trim();
  };
  return {
    name: readField('name'),
    description: readField('description'),
  };
}

async function listPluginSkillRoots(pluginsDir: string): Promise<SkillRoot[]> {
  let entries;
  try {
    entries = await fs.readdir(pluginsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const roots: SkillRoot[] = [];
  for (const entry of entries) {
    if (entry.isDirectory() || entry.isSymbolicLink()) {
      roots.push({
        dir: path.join(pluginsDir, entry.name, 'skills'),
        source: 'plugin',
      });
    }
  }
  return roots;
}

async function getSkillRoots(agentId: AgentId, workspaceCwd: string): Promise<SkillRoot[]> {
  const home = os.homedir();
  if (agentId === 'pi' || agentId === 'omp') {
    const homeRoot = agentId === 'omp' ? '.omp' : '.pi';
    return [
      { dir: path.join(workspaceCwd, '.agents', 'skills'), source: 'workspace' },
      { dir: path.join(workspaceCwd, `${homeRoot}`, 'skills'), source: 'workspace' },
      { dir: path.join(home, homeRoot, 'agent', 'skills'), source: 'user' },
      { dir: path.join(home, '.agents', 'skills'), source: 'user' },
    ];
  }

  const pluginRoots = await listPluginSkillRoots(path.join(home, '.gemini', 'config', 'plugins'));
  return [
    { dir: path.join(workspaceCwd, '.agents', 'skills'), source: 'workspace' },
    { dir: path.join(workspaceCwd, '.agent', 'skills'), source: 'workspace' },
    { dir: path.join(workspaceCwd, '.gemini', 'skills'), source: 'workspace' },
    { dir: path.join(home, '.gemini', 'config', 'skills'), source: 'user' },
    { dir: path.join(home, '.gemini', 'antigravity-cli', 'skills'), source: 'user' },
    { dir: path.join(home, '.gemini', 'skills'), source: 'user' },
    ...pluginRoots,
    { dir: path.join(home, '.gemini', 'antigravity-cli', 'builtin', 'skills'), source: 'builtin' },
  ];
}

async function readSkillFile(dirPath: string): Promise<{ filePath: string; content: string } | null> {
  for (const fileName of ['SKILL.md', 'skill.md']) {
    const filePath = path.join(dirPath, fileName);
    try {
      const content = await fs.readFile(filePath, 'utf8');
      return { filePath, content: content.slice(0, 4096) };
    } catch {
      // Try next filename.
    }
  }
  return null;
}

export async function scanLocalSkills(
  agentId: AgentId,
  workspaceCwd: string
): Promise<SlashCommandItem[]> {
  const roots = await getSkillRoots(agentId, workspaceCwd);
  const seen = new Set<string>();
  const items: SlashCommandItem[] = [];

  for (const root of roots) {
    let entries;
    try {
      entries = await fs.readdir(root.dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) {
        continue;
      }
      const skillDir = path.join(root.dir, entry.name);
      const found = await readSkillFile(skillDir);
      if (!found) {
        continue;
      }
      const fm = parseFrontmatter(found.content);
      const name = (fm.name || entry.name).trim();
      if (!name) {
        continue;
      }
      const key = name.toLowerCase();
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      items.push({
        name,
        description: fm.description,
        kind: 'skill',
        insertText: name.startsWith('skill:') ? `/${name}` : `/skill:${name}`,
        source: root.source,
        filePath: found.filePath,
      });
    }
  }

  items.sort((a, b) => a.name.localeCompare(b.name));
  return items;
}

export function mergeSlashItems(
  backendItems: SlashCommandItem[],
  localSkills: SlashCommandItem[]
): SlashCommandItem[] {
  const merged: SlashCommandItem[] = [];
  const seen = new Set<string>();

  const normalizeName = (name: string): string =>
    name.replace(/^\/+/, '').replace(/^skill:/i, '').toLowerCase();

  const localSkillMap = new Map<string, SlashCommandItem>();
  for (const skill of localSkills) {
    const key = normalizeName(skill.name);
    if (!localSkillMap.has(key)) {
      localSkillMap.set(key, skill);
    }
  }

  for (const item of backendItems) {
    const key = normalizeName(item.name);
    if (seen.has(key)) continue;
    seen.add(key);

    // Some backends (e.g. agy ACP) report skills without a `skill:` prefix.
    // Reconcile against scanned local skills so they appear once as a skill.
    const matchedLocalSkill = localSkillMap.get(key);
    if (item.kind === 'command' && matchedLocalSkill) {
      merged.push({
        ...matchedLocalSkill,
        description: matchedLocalSkill.description || item.description,
      });
      continue;
    }

    if (item.kind === 'skill' && matchedLocalSkill?.filePath && !item.filePath) {
      merged.push({
        ...item,
        filePath: matchedLocalSkill.filePath,
      });
      continue;
    }

    merged.push(item);
  }

  for (const skill of localSkills) {
    const key = normalizeName(skill.name);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(skill);
  }

  return merged;
}

import { Context as _SkillCtx, Effect as _SkillEffect, Layer as _SkillLayer } from 'effect';

export interface SkillScannerServiceApi {
  readonly scanLocalSkills: (
    agentId: AgentId,
    workspaceCwd: string
  ) => _SkillEffect.Effect<SlashCommandItem[]>;
  readonly mergeSlashItems: (
    backendItems: SlashCommandItem[],
    localSkills: SlashCommandItem[]
  ) => SlashCommandItem[];
}

export class SkillScannerService extends _SkillCtx.Service<
  SkillScannerService,
  SkillScannerServiceApi
>()('duneagent/SkillScannerService') {}

export const SkillScannerLive: _SkillLayer.Layer<SkillScannerService> = _SkillLayer.succeed(
  SkillScannerService,
  {
    scanLocalSkills: (agentId, workspaceCwd) =>
      _SkillEffect.promise(() => scanLocalSkills(agentId, workspaceCwd)),
    mergeSlashItems,
  }
);
