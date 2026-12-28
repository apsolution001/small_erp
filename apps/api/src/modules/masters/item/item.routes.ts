/**
 * Item master routes (contract `masters/item.ts`, permissions `masters.item.*`). Each route
 * declares its access (permission), validates with the shared Zod schemas and calls the service.
 *
 *   GET   /api/masters/items                 list (paged, search, sort, status, itemType) masters.item.view
 *   GET   /api/masters/items/options         dropdown (active, include, truncated)        signed in*
 *   GET   /api/masters/items/next-code       suggested next code (ITEM-0001 …)            masters.item.create
 *   GET   /api/masters/items/export          Excel (.xlsx) of all pages of the filters     masters.item.export
 *   GET   /api/masters/items/:id             one item                                     masters.item.view
 *   POST  /api/masters/items                 create                                       masters.item.create
 *   PATCH /api/masters/items/:id             update (full input)                          masters.item.edit
 *   POST  /api/masters/items/:id/deactivate  deactivate                                   masters.item.deactivate
 *   POST  /api/masters/items/:id/activate    activate                                     masters.item.deactivate
 *
 * Options also filter by itemType, isSales, isPurchase and inStock (stock above 0 in `warehouseId`,
 * or in any active warehouse without it).
 *
 * The photo (upload, remove, read) is in item-photo.routes.ts, registered from here in its own
 * context because only those routes accept multipart. Bulk import (`masters.item.import`) is
 * item.import.ts, served by the shared Excel import routes.
 */
import {
  API_BASE_PATH,
  idParamsSchema,
  itemInputSchema,
  itemListQuerySchema,
  itemOptionsQuerySchema,
  itemListResponseSchema,
  itemSchema,
  nextCodeResponseSchema,
  optionsResponseSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import { itemPhotoRoutes } from './item-photo.routes.js';
import type { ItemRow } from './item.repo.js';
import {
  createItem,
  exportItems,
  getItem,
  itemTypeLabel,
  listItemOptions,
  listItemPage,
  setItemActive,
  suggestItemCode,
  taxTypeLabel,
  updateItemRecord,
} from './item.service.js';

const BASE = `${API_BASE_PATH}/masters/items`;

const EXPORT_COLUMNS: readonly XlsxColumn<ItemRow>[] = [
  { header: 'Code', value: (row) => row.code },
  { header: 'Name', value: (row) => row.name },
  { header: 'Item type', value: (row) => itemTypeLabel(row.itemType) },
  { header: 'Sales item', value: (row) => (row.isSales ? 'Yes' : 'No') },
  { header: 'Purchase item', value: (row) => (row.isPurchase ? 'Yes' : 'No') },
  { header: 'Unit', value: (row) => row.uom.code },
  { header: 'Second unit', value: (row) => row.secondUom?.code ?? null },
  { header: 'Main units in second unit', value: (row) => row.secondUomFactor, numeric: true },
  { header: 'HSN code', value: (row) => row.hsnCode },
  { header: 'GST rate', value: (row) => Number(row.gstRate), numeric: true },
  { header: 'Tax type', value: (row) => taxTypeLabel(row.taxType) },
  { header: 'Sale price', value: (row) => row.salePrice, numeric: true },
  { header: 'Purchase price', value: (row) => row.purchasePrice, numeric: true },
  { header: 'Reorder level', value: (row) => row.reorderLevel, numeric: true },
  { header: 'Maximum stock level', value: (row) => row.maxStockLevel, numeric: true },
  { header: 'Minimum order quantity', value: (row) => row.minOrderQty, numeric: true },
  { header: 'Default supplier', value: (row) => row.defaultSupplier?.code ?? null },
  { header: 'Delivery days from supplier', value: (row) => row.leadTimeDays, numeric: true },
  { header: 'Default warehouse', value: (row) => row.defaultWarehouse?.code ?? null },
  { header: 'Brand', value: (row) => row.brand },
  { header: 'Part number', value: (row) => row.partNumber },
  { header: 'Size / specification', value: (row) => row.size },
  { header: 'Material grade', value: (row) => row.materialGrade },
  { header: 'Weight per unit (kg)', value: (row) => row.weightPerUnit, numeric: true },
  { header: 'Barcode', value: (row) => row.barcode },
  { header: 'Description', value: (row) => row.description },
  { header: 'Status', value: (row) => (row.isActive ? 'Active' : 'Inactive') },
];

export const itemRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'masters.item.view' } },
      schema: { querystring: itemListQuerySchema, response: { 200: itemListResponseSchema } },
    },
    (request) => listItemPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/options`,
    {
      // Dropdown rule (owner, 2026-12-09): any signed-in user of the company may pick an item on
      // the screens they are allowed to use without needing the Item screen itself. It returns
      // only id, code, name and active flag of the company's own records. `inStock` shows only
      // that an item has some stock, never how much.
      config: { access: 'authenticated' },
      schema: { querystring: itemOptionsQuerySchema, response: { 200: optionsResponseSchema } },
    },
    (request) => listItemOptions(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/next-code`,
    {
      config: { access: { permission: 'masters.item.create' } },
      schema: { response: { 200: nextCodeResponseSchema } },
    },
    (request) => suggestItemCode(serviceContext(request)),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'masters.item.export' } },
      schema: { querystring: itemListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportItems(serviceContext(request), request.query);
      return sendXlsx(reply, xlsxFileName('items'), await toXlsx(EXPORT_COLUMNS, rows, 'Items'));
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'masters.item.view' } },
      schema: { params: idParamsSchema, response: { 200: itemSchema } },
    },
    (request) => getItem(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'masters.item.create' } },
      schema: { body: itemInputSchema, response: { 201: itemSchema } },
    },
    async (request, reply) => {
      const created = await createItem(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'masters.item.edit' } },
      schema: { params: idParamsSchema, body: itemInputSchema, response: { 200: itemSchema } },
    },
    (request) => updateItemRecord(serviceContext(request), request.params.id, request.body),
  );

  routes.post(
    `${BASE}/:id/deactivate`,
    {
      config: { access: { permission: 'masters.item.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: itemSchema } },
    },
    (request) => setItemActive(serviceContext(request), request.params.id, false),
  );

  routes.post(
    `${BASE}/:id/activate`,
    {
      config: { access: { permission: 'masters.item.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: itemSchema } },
    },
    (request) => setItemActive(serviceContext(request), request.params.id, true),
  );

  void app.register(itemPhotoRoutes);

  done();
};
