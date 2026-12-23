/**
 * The HTTP side of one uploaded picture: read it from a multipart request, send it back.
 *
 *   export const itemPhotoRoutes: FastifyPluginAsync = async (app) => {
 *     await registerImageUpload(app);
 *     routes.put(URL, …, async (request) => save(await readImageUpload(request, PHOTO_FIELD)));
 *   };
 *
 * `@fastify/multipart` is registered inside the calling plugin's own context, so only its routes
 * accept `multipart/form-data`; every other route keeps refusing it. The limits (one part, one
 * file, no text fields, 1 MB) are enforced while the body streams in, and the access check runs
 * before any of it is read (preParsing), so a user without the permission never uploads a byte.
 * Every upload problem, including the plugin's own errors, answers the same `validation_failed`
 * field error on the file field.
 */
import multipart from '@fastify/multipart';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { fieldErrors, type AppError } from '../http/app-error.js';
import type { StoredImage, UploadedImage } from './image-store.js';
import { detectImage, IMAGE_MAX_BYTES, IMAGE_RULE_MESSAGE } from './image-type.js';

/** Room for the multipart boundaries and part headers around a 1 MB file. */
const MULTIPART_OVERHEAD_BYTES = 16 * 1024;

/** Busboy limits: exactly one part, which must be the file; no text fields. */
const UPLOAD_LIMITS = {
  fileSize: IMAGE_MAX_BYTES,
  files: 1,
  fields: 0,
  parts: 1,
  headerPairs: 20,
};

/** Browsers may keep an image 5 minutes; the web app adds `?v=<updated at>` to bust it. */
const IMAGE_CACHE_CONTROL = 'private, max-age=300';

/** The one file field a route takes. */
export interface ImageField {
  /** The multipart field name, also the path of its field errors (`logo`). */
  name: string;
  /** Shown when the request carries no file. */
  missingMessage: string;
  /** What the picture is, for the log (`company logo`). */
  what: string;
}

type UploadErrorCode = 'required' | 'invalid_type' | 'too_large' | 'too_many_files' | 'unreadable';

function uploadError(field: ImageField, code: UploadErrorCode): AppError {
  const message = code === 'required' ? field.missingMessage : IMAGE_RULE_MESSAGE;
  return fieldErrors([{ path: field.name, code, message }]);
}

/** The multipart plugin's error codes (`@fastify/multipart` index.js), as our field error code. */
function uploadErrorCode(error: unknown): UploadErrorCode {
  const code =
    typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  switch (code) {
    case 'FST_REQ_FILE_TOO_LARGE':
      return 'too_large';
    case 'FST_FILES_LIMIT':
    case 'FST_PARTS_LIMIT':
    case 'FST_FIELDS_LIMIT':
      return 'too_many_files';
    case 'FST_INVALID_MULTIPART_CONTENT_TYPE':
      return 'required';
    default:
      // Malformed multipart data (busboy), a prototype field name, an aborted upload.
      return 'unreadable';
  }
}

/** Lets the routes of `app` (one encapsulated plugin) read one image upload. */
export async function registerImageUpload(app: FastifyInstance): Promise<void> {
  await app.register(multipart, { limits: UPLOAD_LIMITS });
}

/**
 * Reads the one file of the request into memory (at most 1 MB). The whole body is consumed, so a
 * second part or a text field is seen and refused, not silently ignored.
 */
async function readFileField(request: FastifyRequest, field: ImageField): Promise<Buffer> {
  const declared = Number(request.headers['content-length']);
  if (Number.isFinite(declared) && declared > IMAGE_MAX_BYTES + MULTIPART_OVERHEAD_BYTES) {
    throw uploadError(field, 'too_large');
  }

  let upload: { fieldname: string; bytes: Buffer } | null = null;
  try {
    for await (const part of request.parts({ limits: UPLOAD_LIMITS })) {
      if (part.type === 'file') {
        upload = { fieldname: part.fieldname, bytes: await part.toBuffer() };
      }
    }
  } catch (error) {
    request.log.info({ err: error }, `${field.what}: upload refused while reading`);
    throw uploadError(field, uploadErrorCode(error));
  }

  if (upload?.fieldname !== field.name) throw uploadError(field, 'required');
  return upload.bytes;
}

/** The uploaded image of the request, its type read from its bytes; else a field error. */
export async function readImageUpload(
  request: FastifyRequest,
  field: ImageField,
): Promise<UploadedImage> {
  const bytes = await readFileField(request, field);
  const type = detectImage(bytes);
  if (type === null) {
    throw uploadError(field, bytes.length > IMAGE_MAX_BYTES ? 'too_large' : 'invalid_type');
  }
  return { bytes, type };
}

/** Sends a stored image inline with safe headers; `name` is the download name without extension. */
export function sendImage(reply: FastifyReply, image: StoredImage, name: string): FastifyReply {
  return reply
    .type(image.type.contentType)
    .header('cache-control', IMAGE_CACHE_CONTROL)
    .header('x-content-type-options', 'nosniff')
    .header('content-disposition', `inline; filename="${name}.${image.type.extension}"`)
    .send(image.bytes);
}
