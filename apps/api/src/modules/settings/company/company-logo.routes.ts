/**
 * Company logo routes. There is no id in the URL: the logo is always the signed-in user's own
 * company's (multi-tenant-rules skill).
 *
 *   PUT    /api/settings/company/logo   multipart, one file field `logo`     masters.company.edit
 *   DELETE /api/settings/company/logo   remove the logo                      masters.company.edit
 *   GET    /api/settings/company/logo   the image bytes (app header, PDFs)   any signed-in user
 *
 * Reading the upload (limits, type from the bytes, one field error on `logo`) and the headers of
 * the answer are shared: `core/files/image-upload.ts`.
 */
import { API_BASE_PATH, companySettingsSchema } from '@erp/shared';
import type { FastifyPluginAsync } from 'fastify';
import { fileStorageOf } from '../../../core/files/file-storage.js';
import {
  readImageUpload,
  registerImageUpload,
  sendImage,
} from '../../../core/files/image-upload.js';
import { AppError } from '../../../core/http/app-error.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import { getCompanyLogo, removeCompanyLogo, uploadCompanyLogo } from './company-logo.service.js';
import { LOGO_FIELD } from './company-logo.storage.js';

export const LOGO_URL = `${API_BASE_PATH}/settings/company/logo`;

export const companyLogoRoutes: FastifyPluginAsync = async (app) => {
  await registerImageUpload(app);
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.put(
    LOGO_URL,
    {
      config: { access: { permission: 'masters.company.edit' } },
      schema: { response: { 200: companySettingsSchema } },
    },
    async (request) => {
      const files = fileStorageOf(request);
      const image = await readImageUpload(request, LOGO_FIELD);
      return uploadCompanyLogo(serviceContext(request), files, image);
    },
  );

  routes.delete(
    LOGO_URL,
    {
      config: { access: { permission: 'masters.company.edit' } },
      schema: { response: { 200: companySettingsSchema } },
    },
    (request) => removeCompanyLogo(serviceContext(request), fileStorageOf(request)),
  );

  routes.get(LOGO_URL, { config: { access: 'authenticated' } }, async (request, reply) => {
    const logo = await getCompanyLogo(serviceContext(request), fileStorageOf(request));
    if (logo === null) throw new AppError('not_found', 'Your company has no logo.');
    return sendImage(reply, logo, 'logo');
  });
};
