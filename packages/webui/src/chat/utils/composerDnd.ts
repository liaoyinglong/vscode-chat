export const URI_DRAG_TYPES = [
  'files',
  'text/uri-list',
  'application/vnd.code.uri-list',
  'resourceurls',
  'codefiles',
  'codeeditors',
] as const;

export interface DragTypeLike {
  types?: ArrayLike<string>;
}

export interface DroppedFileLike {
  type: string;
  path?: string;
}

export interface DataTransferLike extends DragTypeLike {
  getData(format: string): string;
  files?: ArrayLike<DroppedFileLike>;
}

export function hasDragType(dt: DragTypeLike | null, target: string): boolean {
  if (!dt) {
    return false;
  }
  const needle = target.toLowerCase();
  return Array.from(dt.types ?? []).some((type) => type.toLowerCase() === needle);
}

export function isFileOrUriDrag(dt: DragTypeLike | null): boolean {
  if (!dt) {
    return false;
  }
  return URI_DRAG_TYPES.some((type) => hasDragType(dt, type));
}

/**
 * Sets a dropEffect compatible with `dt.effectAllowed` so Chromium does not
 * reject drops (e.g. VS Code editor tab drags that only allow `move`/`link`).
 */
export function applySafeDropEffect(dt: DataTransfer | null): void {
  if (!dt) {
    return;
  }
  const allowed = (dt.effectAllowed || '').toLowerCase();
  if (!allowed || allowed === 'all' || allowed === 'uninitialized' || allowed.includes('copy')) {
    dt.dropEffect = 'copy';
  } else if (allowed.includes('link')) {
    dt.dropEffect = 'link';
  } else if (allowed.includes('move')) {
    dt.dropEffect = 'move';
  }
}

function getDragDataCaseInsensitive(dt: DataTransferLike, target: string): string {
  const needle = target.toLowerCase();
  const matched = Array.from(dt.types ?? []).find((type) => type.toLowerCase() === needle);
  if (!matched) {
    return '';
  }
  return dt.getData(matched);
}

export function looksLikePathOrUri(value: string): boolean {
  return (
    /^file:\/\//i.test(value) ||
    value.startsWith('/') ||
    /^[a-zA-Z]:[\\/]/.test(value)
  );
}

export function parseUriListPayload(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) {
    return [];
  }
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is string => typeof item === 'string');
      }
    } catch {
      // Fall through to line-based parsing.
    }
  }
  return trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));
}

function extractUriFromUnknown(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed || null;
  }
  if (!value || typeof value !== 'object') {
    return null;
  }
  const obj = value as Record<string, unknown>;
  for (const key of ['external', 'fsPath', 'path', 'uri']) {
    const candidate = obj[key];
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  }
  if (obj.resource) {
    return extractUriFromUnknown(obj.resource);
  }
  return null;
}

export function parseCodeEditorsPayload(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) {
    return [];
  }
  try {
    const parsed = JSON.parse(trimmed);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    const uris: string[] = [];
    for (const item of items) {
      if (typeof item === 'string') {
        const direct = item.trim();
        if (direct) {
          uris.push(direct);
        }
        continue;
      }
      if (!item || typeof item !== 'object') {
        continue;
      }
      const record = item as Record<string, unknown>;
      const primary =
        extractUriFromUnknown(record.resource) ??
        extractUriFromUnknown(record.uri) ??
        extractUriFromUnknown(record.modified) ??
        extractUriFromUnknown(record.original) ??
        extractUriFromUnknown(record.editor) ??
        extractUriFromUnknown(record.input);
      if (primary) {
        uris.push(primary);
      }
    }
    return uris;
  } catch {
    return [];
  }
}

export function extractDroppedUris(dt: DataTransferLike | null): string[] {
  if (!dt) {
    return [];
  }
  const seen = new Set<string>();
  const uris: string[] = [];
  const add = (value: string) => {
    const trimmed = value.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      uris.push(trimmed);
    }
  };

  for (const type of [
    'application/vnd.code.uri-list',
    'text/uri-list',
    'resourceurls',
    'codefiles',
  ]) {
    const raw = getDragDataCaseInsensitive(dt, type);
    if (raw) {
      for (const uri of parseUriListPayload(raw)) {
        add(uri);
      }
    }
  }

  const codeEditorsRaw = getDragDataCaseInsensitive(dt, 'codeeditors');
  if (codeEditorsRaw) {
    for (const uri of parseCodeEditorsPayload(codeEditorsRaw)) {
      add(uri);
    }
  }

  if (uris.length === 0) {
    const plain = getDragDataCaseInsensitive(dt, 'text/plain');
    if (plain) {
      for (const line of parseUriListPayload(plain)) {
        if (looksLikePathOrUri(line)) {
          add(line);
        }
      }
    }
  }

  for (const file of Array.from(dt.files ?? [])) {
    if (file.type.startsWith('image/')) {
      continue;
    }
    const localPath = file.path;
    if (typeof localPath === 'string' && localPath.trim()) {
      add(localPath);
    }
  }

  return uris;
}

export function hasMentionToken(text: string, file: string): boolean {
  const token = `@${file}`;
  let idx = text.indexOf(token);
  while (idx !== -1) {
    const after = text[idx + token.length];
    if (after === undefined || /[\s,;:!?)"'\]}>，。；：！？]/.test(after)) {
      return true;
    }
    idx = text.indexOf(token, idx + token.length);
  }
  return false;
}

export function syncMentionChips(prev: string[], text: string): string[] {
  const next = prev.filter((file) => hasMentionToken(text, file));
  return next.length === prev.length ? prev : next;
}

export function syncImageChips<T extends { token: string }>(prev: T[], text: string): T[] {
  const next = prev.filter((img) => text.includes(img.token));
  return next.length === prev.length ? prev : next;
}
