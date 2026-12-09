/**
 * Test data for the company logo tests: file headers of each image type (only the first bytes
 * matter to the API) and a `multipart/form-data` body builder for `app.inject()`. No test
 * framework imports.
 */

function image(header: readonly number[], filler: string): Buffer {
  return Buffer.concat([Buffer.from(header), Buffer.from(filler)]);
}

export const PNG = image([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'png-body');
export const JPEG = image([0xff, 0xd8, 0xff, 0xe0], 'jpeg-body');
export const WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0x10, 0x00, 0x00, 0x00]),
  Buffer.from('WEBPVP8 webp-body'),
]);
export const GIF = Buffer.from('GIF89a gif-body');
export const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
);

export interface MultipartPart {
  name: string;
  /** Present for a file part. */
  filename?: string;
  contentType?: string;
  data: Buffer | string;
}

/** A `multipart/form-data` body and its headers. */
export function multipartBody(parts: readonly MultipartPart[]): {
  payload: Buffer;
  headers: Record<string, string>;
} {
  const boundary = `----erp-test-${Math.random().toString(16).slice(2)}`;
  const chunks: Buffer[] = [];
  for (const part of parts) {
    const disposition =
      part.filename === undefined
        ? `form-data; name="${part.name}"`
        : `form-data; name="${part.name}"; filename="${part.filename}"`;
    const head = [`--${boundary}`, `Content-Disposition: ${disposition}`];
    if (part.contentType !== undefined) head.push(`Content-Type: ${part.contentType}`);
    chunks.push(Buffer.from(`${head.join('\r\n')}\r\n\r\n`));
    chunks.push(typeof part.data === 'string' ? Buffer.from(part.data) : part.data);
    chunks.push(Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(chunks),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
}

/** The usual upload: one file in the `logo` field. */
export function logoUpload(data: Buffer, filename = 'logo.png', contentType = 'image/png') {
  return multipartBody([{ name: 'logo', filename, contentType, data }]);
}
