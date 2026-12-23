/**
 * What an uploaded picture (company logo, item photo) may be: PNG, JPEG or WebP, at most 1 MB. The
 * type is decided by the file's own first bytes (magic numbers), never by its name or the browser's
 * Content-Type, both of which the client controls. SVG is refused on purpose: it is XML that can
 * carry script.
 *
 * Pure, so it is unit-tested without a server.
 */

/** The largest image accepted, in bytes (1 MB). */
export const IMAGE_MAX_BYTES = 1024 * 1024;

/** The one message for a wrong, too large or unreadable file. */
export const IMAGE_RULE_MESSAGE = 'Use a PNG, JPEG or WebP image up to 1 MB.';

export type ImageExtension = 'png' | 'jpg' | 'webp';

export interface ImageType {
  extension: ImageExtension;
  contentType: 'image/png' | 'image/jpeg' | 'image/webp';
}

export const IMAGE_TYPES: Readonly<Record<ImageExtension, ImageType>> = Object.freeze({
  png: { extension: 'png', contentType: 'image/png' },
  jpg: { extension: 'jpg', contentType: 'image/jpeg' },
  webp: { extension: 'webp', contentType: 'image/webp' },
});

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff] as const;
const RIFF = [0x52, 0x49, 0x46, 0x46] as const; // "RIFF"
const WEBP = [0x57, 0x45, 0x42, 0x50] as const; // "WEBP"

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false;
  return signature.every((byte, index) => bytes[offset + index] === byte);
}

/** The image type of `bytes`, or null when it is not an allowed image (or is empty / too large). */
export function detectImage(bytes: Uint8Array): ImageType | null {
  if (bytes.length === 0 || bytes.length > IMAGE_MAX_BYTES) return null;
  if (startsWith(bytes, PNG_SIGNATURE)) return IMAGE_TYPES.png;
  if (startsWith(bytes, JPEG_SIGNATURE)) return IMAGE_TYPES.jpg;
  // RIFF container: "RIFF" <4-byte size> "WEBP".
  if (startsWith(bytes, RIFF) && startsWith(bytes, WEBP, 8)) return IMAGE_TYPES.webp;
  return null;
}
