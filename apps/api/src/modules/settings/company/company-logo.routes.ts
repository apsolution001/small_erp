/**
 * Company logo routes. There is no id in the URL: the logo is always the signed-in user's own
 * company's (multi-tenant-rules skill).
 *
 *   PUT    /api/settings/company/logo   multipart, one file field `logo`     masters.company.edit
 *   DELETE /api/settings/company/logo   remove the logo                      masters.company.edit
 *   GET    /api/settings/company/logo   the image bytes (app header, PDFs)   any signed-in user
 *
 * `@fastify/multipart` is registered HERE, inside this plugin's own context, so only these routes
 * accept `multipart/form-data`; every other route keeps refusing it. Its limits (one part, one
 * file, no text fields, 1 MB) are enforced while the body streams in, and the access check runs
 * before any of it is read (preParsing), so a user without the permission never uploads a byte.
 * Every upload problem, including the plugin's own errors, answers the same `validation_failed`
 * field error on `logo`.
 */
import multipart from '@fastify/multipart';
import { API_BASE_PATH, companySettingsSchema } from '@erp/shared';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { AppError, fieldErrors } from '../../../core/http/app-error.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import {
  detectLogoImage,
  LOGO_FIELD,
  LOGO_MAX_BYTES,
  LOGO_MISSING_MESSAGE,
  LOGO_RULE_MESSAGE,
} from './company-logo.image.js';
import {
  getCompanyLogo,
  removeCompanyLogo,
  uploadCompanyLogo,
  type LogoFiles,
} from './company-logo.service.js';
import { requireStorageRoot } from './company-logo.storage.js';

export const LOGO_URL = `${API_BASE_PATH}/settings/company/logo`;

/** Room for the multipart boundaries and part headers around a 1 MB file. */
const MULTIPART_OVERHEAD_BYTES = 16 * 1024;

/** Busboy limits: exactly one part, which must be the file; no text fields. */
const UPLOAD_LIMITS = {
  fileSize: LOGO_MAX_BYTES,
  files: 1,
  fields: 0,
  parts: 1,
  headerPairs: 20,
};

/** Browsers may keep the image 5 minutes; the web app adds `?v=<logoUpdatedAt>` to bust it. */
const LOGO_CACHE_CONTROL = 'private, max-age=300';

type LogoErrorCode = 'required' | 'invalid_type' | 'too_large' | 'too_many_files' | 'unreadable';

function logoError(code: LogoErrorCode): AppError {
  return fieldErrors([
    {
      path: LOGO_FIELD,
      code,
      message: code === 'required' ? LOGO_MISSING_MESSAGE : LOGO_RULE_MESSAGE,
    },
  ]);
}

/** The multipart plugin's error codes (`@fastify/multipart` index.js), as a logo field error. */
function uploadErrorCode(error: unknown): LogoErrorCode {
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

function logoFilesOf(request: FastifyRequest): LogoFiles {
  return { root: requireStorageRoot(request.server.fileStorageDir), log: request.log };
}

/**
 * Reads the one file of the request into memory (at most 1 MB). The whole body is consumed, so a
 * second part or a text field is seen and refused, not silently ignored.
 */
async function readLogoUpload(request: FastifyRequest): Promise<Buffer> {
  const declared = Number(request.headers['content-length']);
  if (Number.isFinite(declared) && declared > LOGO_MAX_BYTES + MULTIPART_OVERHEAD_BYTES) {
    throw logoError('too_large');
  }

  let upload: { fieldname: string; bytes: Buffer } | null = null;
  try {
    for await (const part of request.parts({ limits: UPLOAD_LIMITS })) {
      if (part.type === 'file') {
        upload = { fieldname: part.fieldname, bytes: await part.toBuffer() };
      }
    }
  } catch (error) {
    request.log.info({ err: error }, 'company logo: upload refused while reading');
    throw logoError(uploadErrorCode(error));
  }

  if (upload?.fieldname !== LOGO_FIELD) throw logoError('required');
  return upload.bytes;
}

export const companyLogoRoutes: FastifyPluginAsync = async (app) => {
  await app.register(multipart, { limits: UPLOAD_LIMITS });
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.put(
    LOGO_URL,
    {
      config: { access: { permission: 'masters.company.edit' } },
      schema: { response: { 200: companySettingsSchema } },
    },
    async (request) => {
      const files = logoFilesOf(request);
      const bytes = await readLogoUpload(request);
      const type = detectLogoImage(bytes);
      if (type === null) {
        throw logoError(bytes.length > LOGO_MAX_BYTES ? 'too_large' : 'invalid_type');
      }
      return uploadCompanyLogo(serviceContext(request), files, bytes, type);
    },
  );

  routes.delete(
    LOGO_URL,
    {
      config: { access: { permission: 'masters.company.edit' } },
      schema: { response: { 200: companySettingsSchema } },
    },
    (request) => removeCompanyLogo(serviceContext(request), logoFilesOf(request)),
  );

  routes.get(LOGO_URL, { config: { access: 'authenticated' } }, async (request, reply) => {
    const logo = await getCompanyLogo(serviceContext(request), logoFilesOf(request));
    if (logo === null) throw new AppError('not_found', 'Your company has no logo.');
    return reply
      .type(logo.type.contentType)
      .header('cache-control', LOGO_CACHE_CONTROL)
      .header('x-content-type-options', 'nosniff')
      .header('content-disposition', `inline; filename="logo.${logo.type.extension}"`)
      .send(logo.bytes);
  });
};
