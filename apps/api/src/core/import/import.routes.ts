/**
 * The three routes of every Excel import target (contract `imports/excel-import.ts`), built from
 * the importer list the modules hand in (`modules/imports/imports.routes.ts`):
 *
 *   GET  /api/imports/<path>/template   the .xlsx template            <target permission>
 *   POST /api/imports/<path>/preview    multipart `file` → preview    <target permission>
 *   POST /api/imports/<path>            multipart `file` → import     <target permission>
 *
 * Every route checks the target's `…import` permission (`config.access`, before any byte of the
 * body is read); preview and import also check the importer's `alsoRequires`, if any. `@fastify/multipart` is registered inside this plugin only, with hard limits (one
 * part, which must be the file; 5 MB) enforced while the body streams in. The file must be named
 * `.xlsx`, but what decides is its content (`assertSafeXlsx` in the reader).
 *
 * Imports are heavier than other requests, so they get their own, lower rate limit per client.
 */
import multipart from '@fastify/multipart';
import {
  API_BASE_PATH,
  IMPORT_FILE_FIELD,
  IMPORT_MAX_FILE_BYTES,
  IMPORT_TARGET_DEFINITIONS,
  importPreviewSchema,
  importResultSchema,
} from '@erp/shared';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest, RequestPayload } from 'fastify';
import { fieldErrors, type AppError } from '../http/app-error.js';
import type { ZodTypeProvider } from '../http/validation.js';
import { requireAlso } from '../permissions/require-also.js';
import { serviceContext } from '../tenant/request-scope.js';
import type { Importer } from './importer.js';
import { commitImport, FILE_PATH, importTemplate, previewImport } from './import.service.js';

const XLSX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Room for the multipart boundaries and part headers around the file. */
const MULTIPART_OVERHEAD_BYTES = 16 * 1024;

const UPLOAD_LIMITS = {
  fileSize: IMPORT_MAX_FILE_BYTES,
  files: 1,
  fields: 0,
  parts: 1,
  headerPairs: 20,
};

/** Preview and import, per client: enough for a person fixing a file, not for a flood. */
const IMPORT_RATE_LIMIT = { max: 30, timeWindow: 60_000 };

const MAX_FILE_NAME = 120;
const SIZE_TEXT = `${String(IMPORT_MAX_FILE_BYTES / (1024 * 1024))} MB`;

const MESSAGES = {
  required: `Choose an Excel file (.xlsx) up to ${SIZE_TEXT}.`,
  tooLarge: `The file is larger than ${SIZE_TEXT}. Split it into smaller files.`,
  wrongType: 'Upload an Excel workbook (.xlsx). Other file types are not accepted.',
  unreadable: 'The upload could not be read. Choose the file and try again.',
} as const;

function uploadError(message: string): AppError {
  return fieldErrors([{ path: FILE_PATH, code: 'invalid_file', message }]);
}

/** The multipart plugin's error codes (`@fastify/multipart`), as a message on `file`. */
function uploadErrorMessage(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  switch (code) {
    case 'FST_REQ_FILE_TOO_LARGE':
      return MESSAGES.tooLarge;
    case 'FST_FILES_LIMIT':
    case 'FST_PARTS_LIMIT':
    case 'FST_FIELDS_LIMIT':
    case 'FST_INVALID_MULTIPART_CONTENT_TYPE':
      return MESSAGES.required;
    default:
      return MESSAGES.unreadable;
  }
}

/** A file name safe to store in notes and the audit trail: base name, no control characters. */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  // \p{Cc}: every control character (C0, DEL and C1).
  return base
    .replace(/\p{Cc}/gu, '')
    .trim()
    .slice(0, MAX_FILE_NAME);
}

interface Upload {
  fileName: string;
  bytes: Buffer;
}

/** Reads the one file of the request into memory (at most 5 MB), refusing anything else. */
async function readUpload(request: FastifyRequest): Promise<Upload> {
  const declared = Number(request.headers['content-length']);
  if (Number.isFinite(declared) && declared > IMPORT_MAX_FILE_BYTES + MULTIPART_OVERHEAD_BYTES) {
    throw uploadError(MESSAGES.tooLarge);
  }
  let upload: (Upload & { field: string }) | null = null;
  try {
    for await (const part of request.parts({ limits: UPLOAD_LIMITS })) {
      if (part.type === 'file') {
        upload = {
          field: part.fieldname,
          fileName: cleanFileName(part.filename),
          bytes: await part.toBuffer(),
        };
      }
    }
  } catch (error) {
    request.log.info({ err: error }, 'excel import: upload refused while reading');
    throw uploadError(uploadErrorMessage(error));
  }
  if (upload?.field !== IMPORT_FILE_FIELD || upload.bytes.length === 0) {
    throw uploadError(MESSAGES.required);
  }
  if (!upload.fileName.toLowerCase().endsWith('.xlsx')) throw uploadError(MESSAGES.wrongType);
  return { fileName: upload.fileName, bytes: upload.bytes };
}

/** Registers the template, preview and import routes of every importer. */
export function importRoutes(importers: readonly Importer[]): FastifyPluginAsync {
  return async (app) => {
    await app.register(multipart, { limits: UPLOAD_LIMITS });
    const routes = app.withTypeProvider<ZodTypeProvider>();

    for (const importer of importers) {
      const definition = IMPORT_TARGET_DEFINITIONS[importer.target];
      const base = `${API_BASE_PATH}/imports/${definition.path}`;
      const access = { permission: definition.permission };
      const alsoRequires = importer.alsoRequires ?? [];
      const preParsing = async (
        request: FastifyRequest,
        _reply: FastifyReply,
        payload: RequestPayload,
      ): Promise<RequestPayload> => {
        await requireAlso(request, alsoRequires);
        return payload;
      };

      routes.get(`${base}/template`, { config: { access } }, async (_request, reply) => {
        const bytes = await importTemplate(importer);
        return reply
          .type(XLSX_CONTENT_TYPE)
          .header('content-disposition', `attachment; filename="${definition.fileName}"`)
          .header('cache-control', 'no-store')
          .send(bytes);
      });

      routes.post(
        `${base}/preview`,
        {
          config: { access, rateLimit: IMPORT_RATE_LIMIT },
          preParsing,
          schema: { response: { 200: importPreviewSchema } },
        },
        async (request) => {
          const upload = await readUpload(request);
          return previewImport(serviceContext(request), importer, upload.bytes);
        },
      );

      routes.post(
        base,
        {
          config: { access, rateLimit: IMPORT_RATE_LIMIT },
          preParsing,
          schema: { response: { 200: importResultSchema } },
        },
        async (request) => {
          const upload = await readUpload(request);
          return commitImport(serviceContext(request), importer, upload.bytes, upload.fileName);
        },
      );
    }
  };
}
