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
