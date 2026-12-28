import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Matches dropped browser `File.name` values against candidate OS paths from the
 * macOS drag pasteboard so stale pasteboard entries are never accepted.
 */
export function matchPasteboardPathsByFileNames(
  pasteboardPaths: string[],
  fileNames: string[]
): string[] {
  const expected = fileNames.map((name) => path.basename(name.trim())).filter(Boolean);
  if (expected.length === 0 || pasteboardPaths.length === 0) {
    return [];
  }

  const remaining = pasteboardPaths.map((p) => p.trim()).filter(Boolean);
  const matched: string[] = [];

  for (const name of expected) {
    const idx = remaining.findIndex((candidate) => path.basename(candidate) === name);
    if (idx === -1) {
      return [];
    }
    const [hit] = remaining.splice(idx, 1);
    matched.push(hit);
  }

  return matched;
}

export type MacPasteboardSource = 'drag' | 'clipboard';

/**
 * Reads file paths from macOS `NSPasteboard.Name.drag` (default) or
 * `NSPasteboard.general` (`'clipboard'`) via the precompiled native helper.
 * Returns `[]` on non-macOS platforms or if unavailable.
 */
export async function readMacDragPasteboardPaths(
  extensionPath: string,
  source: MacPasteboardSource = 'drag'
): Promise<string[]> {
  if (process.platform !== 'darwin') {
    return [];
  }
  const binPath = path.join(extensionPath, 'dist', 'native', 'read-drag-pasteboard');
  if (!fs.existsSync(binPath)) {
    return [];
  }

  try {
    const args = source === 'clipboard' ? ['general'] : [];
    const { stdout } = await execFileAsync(binPath, args, { timeout: 1500 });
    const parsed: unknown = JSON.parse(stdout.trim() || '[]');
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
  } catch {
    return [];
  }
}
