export interface ParsedFileReference {
  path: string;
  line?: number;
  endLine?: number;
}

const FILE_EXT_PATTERN =
  /\.(ts|tsx|js|jsx|mjs|cjs|json|md|mdx|css|scss|less|html|vue|svelte|py|go|rs|java|kt|swift|c|cc|cpp|h|hpp|rb|php|sh|zsh|bash|sql|yaml|yml|toml|ini|env|xml|svg)$/i;

const GLOB_OR_BRACE_PATTERN = /[*?]|(?:\{[^}]*,[^}]*\})/;

/**
 * Strips a `file://` prefix and percent-decodes the path if valid.
 */
export function normalizeFileUriPath(raw: string): string {
  const trimmed = raw.trim();
  let normalized = trimmed.startsWith('file://')
    ? trimmed.slice('file://'.length)
    : trimmed;
  try {
    normalized = decodeURIComponent(normalized);
  } catch {
    // Keep raw string if percent-encoding is malformed.
  }
  return normalized;
}

/**
 * Parses file paths & `file://` URLs with optional line / line-range suffixes:
 * - `file:///path/to/file.ts#L17-L34`
 * - `file:///path/to/file.ts#L17-34`
 * - `file:///path/to/file.ts#L17`
 * - `path/to/file.ts:17-34`
 * - `path/to/file.ts:17:5`
 * - `path/to/file.ts:17`
 */
export function parseFileReference(raw: string): ParsedFileReference | null {
  const trimmed = raw.trim();
  if (!trimmed || /^https?:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed)) {
    return null;
  }

  const normalized = normalizeFileUriPath(trimmed);

  // Handle `#L17-L34`, `#L17-34`, `#L17C5-L34C10`, `#L17`, `#17-34`, `#17`
  // or `:17-34`, `:17:5`, `:17`
  const match =
    /^(.+?)(?:#L?(\d+)(?:C\d+)?(?:-L?(\d+)(?:C\d+)?)?|:(\d+)(?:-(\d+)|:\d+)?)?$/i.exec(
      normalized
    );
  if (!match) {
    return null;
  }

  const filePath = match[1]?.trim();
  if (!filePath || /\s/.test(filePath) || GLOB_OR_BRACE_PATTERN.test(filePath)) {
    return null;
  }

  const looksLikeFile = filePath.includes('/') || FILE_EXT_PATTERN.test(filePath);
  if (!looksLikeFile) {
    return null;
  }

  const startRaw = match[2] ?? match[4];
  const endRaw = match[3] ?? match[5];
  const line = startRaw ? Number.parseInt(startRaw, 10) : undefined;
  const endLine = endRaw ? Number.parseInt(endRaw, 10) : undefined;

  return {
    path: filePath,
    line: line !== undefined && Number.isFinite(line) ? line : undefined,
    endLine: endLine !== undefined && Number.isFinite(endLine) ? endLine : undefined,
  };
}

const CODE_OR_FILE_LINK_PATTERN =
  /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`|\]\(\s*(file:\/\/(?:\([^)\s]*\)|[^)\s])+)\s*\))/gi;

function toRelativeFileUrlPath(rawHref: string, workspaceRoot: string): string | null {
  if (!/^file:\/\//i.test(rawHref)) {
    return null;
  }
  const hashIdx = rawHref.indexOf('#');
  const baseHref = hashIdx >= 0 ? rawHref.slice(0, hashIdx) : rawHref;
  const fragment = hashIdx >= 0 ? rawHref.slice(hashIdx) : '';

  const decodedPath = normalizeFileUriPath(baseHref).replace(/\\/g, '/');
  const normRoot = workspaceRoot.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (!normRoot) {
    return null;
  }

  // Normalize Windows drive URIs like file:///C:/repo/src/a.ts -> C:/repo/src/a.ts
  const candidate = /^\/[a-zA-Z]:\//.test(decodedPath)
    ? decodedPath.slice(1)
    : decodedPath;

  const isWindowsDrive = /^[a-zA-Z]:\//.test(normRoot) && /^[a-zA-Z]:\//.test(candidate);
  const rootCmp = isWindowsDrive ? normRoot.toLowerCase() : normRoot;
  const candCmp = isWindowsDrive ? candidate.toLowerCase() : candidate;

  if (candCmp === rootCmp) {
    return `.${fragment}`;
  }
  const prefix = `${rootCmp}/`;
  if (!candCmp.startsWith(prefix)) {
    return null;
  }
  const rel = candidate.slice(prefix.length);
  const encodedRel = rel
    .split('/')
    .map((seg) => seg.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29'))
    .join('/');
  return `./${encodedRel}${fragment}`;
}

/**
 * Rewrites Markdown `file://` link targets inside `workspaceRoot` to relative
 * paths (e.g. `./src/a.ts#L10`) so copied Markdown renders in VS Code preview.
 * Leaves fenced code blocks, inline code spans, and out-of-workspace links untouched.
 */
export function rewriteFileLinksToRelative(
  markdown: string,
  workspaceRoot: string | null | undefined
): string {
  const root = workspaceRoot?.trim();
  if (!root || !markdown.includes('file://')) {
    return markdown;
  }
  return markdown.replace(
    CODE_OR_FILE_LINK_PATTERN,
    (match, _full, href: string | undefined) => {
      if (!href) {
        return match;
      }
      const rel = toRelativeFileUrlPath(href, root);
      return rel ? `](${rel})` : match;
    }
  );
}

/**
 * Parses a GitHub `owner/repo` slug from an HTTPS or SSH git remote URL.
 */
export function parseGitHubRepoSlug(remoteUrl: string): string | null {
  const trimmed = remoteUrl.trim();
  if (!trimmed) {
    return null;
  }
  const match =
    /^(?:https?:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(
      trimmed
    );
  return match ? match[1] : null;
}

export type GitHubRefSegment =
  | { type: 'text'; value: string }
  | { type: 'ref'; raw: string; number: string };

const GITHUB_REF_PATTERN = /(^|[^A-Za-z0-9_#&/])#(\d{1,7})(?![A-Za-z0-9_])/g;

/**
 * Splits plain text into literal chunks and standalone GitHub `#<number>` references.
 */
export function splitGitHubRefSegments(text: string): GitHubRefSegment[] {
  if (!text || !text.includes('#')) {
    return [{ type: 'text', value: text }];
  }
  const segments: GitHubRefSegment[] = [];
  let lastIndex = 0;
  for (const match of text.matchAll(GITHUB_REF_PATTERN)) {
    const matchStart = match.index ?? 0;
    const prefix = match[1] ?? '';
    const num = match[2];
    if (!num || num === '0') {
      continue;
    }
    const refStart = matchStart + prefix.length;
    if (refStart > lastIndex) {
      segments.push({ type: 'text', value: text.slice(lastIndex, refStart) });
    }
    const raw = `#${num}`;
    segments.push({ type: 'ref', raw, number: num });
    lastIndex = refStart + raw.length;
  }
  if (segments.length === 0) {
    return [{ type: 'text', value: text }];
  }
  if (lastIndex < text.length) {
    segments.push({ type: 'text', value: text.slice(lastIndex) });
  }
  return segments;
}
