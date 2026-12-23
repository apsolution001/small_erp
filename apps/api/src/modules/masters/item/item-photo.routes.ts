/**
 * Item photo routes (contract `masters/item.ts`).
 *
 *   PUT    /api/masters/items/:id/photo   multipart, one file field `photo`   masters.item.edit
 *   DELETE /api/masters/items/:id/photo   remove the photo                    masters.item.edit
 *   GET    /api/masters/items/:id/photo   the image bytes                     masters.item.view
 *
 * PUT and DELETE answer the item. Reading the upload (limits, type from the bytes, one field error
 * on `photo`) and the headers of the answer are shared: `core/files/image-upload.ts`.
 */
import { API_BASE_PATH, idParamsSchema, itemSchema } from '@erp/shared';
import type { FastifyPluginAsync } from 'fastify';
import { fileStorageOf } from '../../../core/files/file-storage.js';
import { IMAGE_RULE_MESSAGE } from '../../../core/files/image-type.js';
import {
  readImageUpload,
  registerImageUpload,
  sendImage,
  type ImageField,
} from '../../../core/files/image-upload.js';
import { AppError } from '../../../core/http/app-error.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import { getItemPhoto, removeItemPhoto, uploadItemPhoto } from './item-photo.service.js';

const URL = `${API_BASE_PATH}/masters/items/:id/photo`;

const PHOTO_FIELD: ImageField = {
  name: 'photo',
  missingMessage: `Choose a photo. ${IMAGE_RULE_MESSAGE}`,
  what: 'item photo',
};

export const itemPhotoRoutes: FastifyPluginAsync = async (app) => {
  await registerImageUpload(app);
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.put(
    URL,
    {
      config: { access: { permission: 'masters.item.edit' } },
      schema: { params: idParamsSchema, response: { 200: itemSchema } },
    },
    async (request) => {
      const files = fileStorageOf(request);
      const image = await readImageUpload(request, PHOTO_FIELD);
      return uploadItemPhoto(serviceContext(request), files, request.params.id, image);
    },
  );

  routes.delete(
    URL,
    {
      config: { access: { permission: 'masters.item.edit' } },
      schema: { params: idParamsSchema, response: { 200: itemSchema } },
    },
    (request) =>
      removeItemPhoto(serviceContext(request), fileStorageOf(request), request.params.id),
  );

  routes.get(
    URL,
    {
      config: { access: { permission: 'masters.item.view' } },
      schema: { params: idParamsSchema },
    },
    async (request, reply) => {
      const { id } = request.params;
      const photo = await getItemPhoto(serviceContext(request), fileStorageOf(request), id);
      if (photo === null) throw new AppError('not_found', 'This item has no photo.');
      return sendImage(reply, photo, 'item-photo');
    },
  );
};
