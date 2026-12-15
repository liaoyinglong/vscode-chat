export interface PastedImageItem {
  id: string;
  token: string;
  mimeType: string;
  data: string;
  dataUrl: string;
  name?: string;
}

/**
 * Returns the lowest unused `[#imageN]` placeholder label for current attachments.
 */
export function nextImageTokenLabel(attachments: ReadonlyArray<{ token: string }>): string {
  const used = new Set<number>();
  for (const item of attachments) {
    const match = /^\[#image(\d+)\]$/.exec(item.token);
    if (match) {
      used.add(Number(match[1]));
    }
  }
  let n = 1;
  while (used.has(n)) {
    n += 1;
  }
  return `[#image${n}]`;
}

/**
 * Inserts an inline `[#imageN]` placeholder at the cursor range with tidy spacing.
 */
export function insertImageTokenAtCursor(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  token: string
): { nextValue: string; nextCursor: number } {
  const before = value.slice(0, selectionStart);
  const after = value.slice(selectionEnd);
  const needsLeadingSpace = before.length > 0 && !/\s$/.test(before);
  const needsTrailingSpace = after.length === 0 || !/^\s/.test(after);
  const inserted = `${needsLeadingSpace ? ' ' : ''}${token}${needsTrailingSpace ? ' ' : ''}`;
  const nextValue = `${before}${inserted}${after}`;
  const nextCursor = before.length + inserted.length;
  return { nextValue, nextCursor };
}

/**
 * Removes an inline `[#imageN]` placeholder and collapses adjacent extra spaces.
 */
export function removeImageTokenFromText(value: string, token: string): string {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return value
    .replace(new RegExp(`[ \\t]*${escaped}[ \\t]*`, 'g'), (match, offset: number, full: string) => {
      const beforeChar = offset > 0 ? full[offset - 1] : '';
      const afterChar = full[offset + match.length] ?? '';
      if (beforeChar && afterChar && !/\s/.test(beforeChar) && !/\s/.test(afterChar)) {
        return ' ';
      }
      return '';
    })
    .replace(/^[ \t]+/, '');
}

/**
 * Reads an image File/Blob into a base64 payload + data URL for preview & ACP upload.
 */
export function readImageFile(file: File): Promise<{
  mimeType: string;
  data: string;
  dataUrl: string;
  name?: string;
}> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const commaIndex = dataUrl.indexOf(',');
      if (!dataUrl || commaIndex < 0) {
        reject(new Error('Failed to encode pasted image'));
        return;
      }
      const header = dataUrl.slice(0, commaIndex);
      const mimeMatch = /^data:([^;]+);base64$/i.exec(header);
      const mimeType = file.type || mimeMatch?.[1] || 'image/png';
      const data = dataUrl.slice(commaIndex + 1);
      resolve({
        mimeType,
        data,
        dataUrl,
        name: file.name || undefined,
      });
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error('Failed to read image file'));
    };
    reader.readAsDataURL(file);
  });
}
