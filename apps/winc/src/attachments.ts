// Explicit user-supplied files only. Ordinary paths are never read into the prompt.
import { createHash, randomUUID } from 'node:crypto';
import { open, stat } from 'node:fs/promises';
import { basename, isAbsolute } from 'node:path';
import type { ImageAttachment, PersistedTurnImage } from '@vscode-chat/shared/protocol';

export const MAX_IMAGE_BYTES = 2_800_000; // Fits Winc's 4 MiB framed image message.
export const MAX_IMAGES = 8;
export const MAX_IMAGE_TOTAL = 12_000_000;

export type SupportedImageMime = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

export interface ValidatedImage {
  id: string;
  mimeType: SupportedImageMime;
  data: string;
  name: string;
  size: number;
}

export interface WincImageAttachment extends ImageAttachment {
  mimeType: SupportedImageMime;
  name: string;
  size: number;
}

export type PromptContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: SupportedImageMime };

export function imageMime(bytes: Buffer): SupportedImageMime | null {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (/^GIF8[79]a$/.test(bytes.subarray(0, 6).toString('ascii'))) return 'image/gif';
  if (bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

export function validatedImage(data: unknown, hint?: string, name?: string): ValidatedImage {
  if (
    typeof data !== 'string' ||
    data.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(data) ||
    data.length % 4 !== 0
  ) {
    throw new Error('Image is too large or invalid (maximum 2.8 MB per image).');
  }
  const bytes = Buffer.from(data, 'base64');
  const mime = imageMime(bytes);
  if (!mime || (hint && hint !== mime) || bytes.length > MAX_IMAGE_BYTES) {
    throw new Error('Unsupported or invalid image. Use PNG, JPEG, GIF or WebP.');
  }
  return { id: randomUUID(), mimeType: mime, data, name: name || 'Pasted image', size: bytes.length };
}

export async function inspectAttachment(path: string): Promise<{ path: string; image?: undefined } | { image: ValidatedImage; path?: undefined }> {
  if (typeof path !== 'string' || !isAbsolute(path) || path.includes('\0')) {
    throw new Error('Expected a local absolute file path.');
  }
  let fd: Awaited<ReturnType<typeof open>> | undefined;
  try {
    const info = await stat(path);
    if (!info.isFile()) return { path };
    fd = await open(path, 'r');
    const head = Buffer.alloc(12);
    const { bytesRead } = await fd.read(head, 0, 12, 0);
    const mime = imageMime(head.subarray(0, bytesRead));
    if (!mime) return { path };
    if (info.size > MAX_IMAGE_BYTES) throw new Error('Image exceeds 2.8 MB: ' + basename(path));
    const buffer = Buffer.alloc(MAX_IMAGE_BYTES + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const chunk = await fd.read(buffer, offset, buffer.length - offset, offset);
      if (!chunk.bytesRead) break;
      offset += chunk.bytesRead;
    }
    if (offset > MAX_IMAGE_BYTES) throw new Error('Image exceeds 2.8 MB: ' + basename(path));
    return { image: validatedImage(buffer.subarray(0, offset).toString('base64'), mime, basename(path)) };
  } catch (err) {
    // An unavailable ordinary path is still a useful explicit reference; do not
    // quietly turn a known image that could not be opened into a path.
    const code = (err as { code?: unknown } | null)?.code;
    if (code && !/\.(png|jpe?g|gif|webp)$/i.test(path)) return { path };
    throw err;
  } finally {
    await fd?.close();
  }
}

export function appendReference(draft: string, value: string): string {
  return draft + (draft && !/\s$/.test(draft) ? ' ' : '') + value + ' ';
}

export const formatPath = (path: string): string => (/[\s"]/u.test(path) ? JSON.stringify(path) : path);

export const removeReference = (draft: string, token: string): string =>
  draft.split(token).join('').replace(/^[ \t]+/, '');

export function attachImage(
  images: WincImageAttachment[],
  draft: string,
  image: ValidatedImage
): WincImageAttachment {
  if (
    images.length >= MAX_IMAGES ||
    images.reduce((n, i) => n + i.size, 0) + image.size > MAX_IMAGE_TOTAL
  ) {
    throw new Error('Too many image attachments (8 images / 12 MB total).');
  }
  let n = 1;
  while (images.some((i) => i.token === `[#image${n}]`) || draft.includes(`[#image${n}]`)) n++;
  const token = `[#image${n}]`;
  return { ...image, token };
}

export function imageBlocks(draft: string, images: WincImageAttachment[]): WincImageAttachment[] {
  const byToken = new Map(images.map((i) => [i.token, i]));
  return [...new Set(draft.match(/\[#image\d+\]/g) || [])]
    .map((t) => byToken.get(t))
    .filter((i): i is WincImageAttachment => Boolean(i));
}

export function makePrompt(
  text: string,
  images: WincImageAttachment[],
  extraText: string = text
): string | PromptContentBlock[] {
  const selected = imageBlocks(text, images);
  return selected.length
    ? [
        { type: 'text', text: extraText },
        ...selected.map((i) => ({ type: 'image' as const, data: i.data, mimeType: i.mimeType })),
      ]
    : extraText;
}

export function fromStoredImage(item: PersistedTurnImage | null | undefined): WincImageAttachment | null {
  const match = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(item?.dataUrl ?? '');
  if (!match || !item?.token) return null;
  try {
    return { ...validatedImage(match[2], match[1].toLowerCase(), item.name), token: item.token };
  } catch {
    return null;
  }
}

export const assetKey = (image: Pick<WincImageAttachment, 'mimeType' | 'data'>): string =>
  'chat-' + createHash('sha256').update(image.mimeType).update(image.data).digest('hex').slice(0, 32);
