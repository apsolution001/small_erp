/**
 * Daily Production Entry routes (contract `production/production.ts`, permissions
 * `production.dailyProduction.*`). Each route declares its access, validates with the shared Zod
 * schemas and calls the service.
 *
 *   GET    /api/production/daily-production              list (paged, filters)           .view
 *   GET    /api/production/daily-production/export       Excel of all pages of the filters .export
 *   GET    /api/production/daily-production/templates    saved templates, by name         .view
 *   GET    /api/production/daily-production/templates/:id  one template                    .view
 *   POST   /api/production/daily-production/templates    save a named template            .create
 *   DELETE /api/production/daily-production/templates/:id  delete a template               .edit
 *   GET    /api/production/daily-production/:id          one entry with its lines        .view
 *   POST   /api/production/daily-production              create a draft (also Copy to New) .create
 *   PATCH  /api/production/daily-production/:id          replace a draft (full input)    .edit
 *   DELETE /api/production/daily-production/:id          delete a draft                  .edit
 *   POST   /api/production/daily-production/:id/post     number + stock FG/scrap IN, RM OUT .post
 *   POST   /api/production/daily-production/:id/cancel   reverse the stock               .cancel
 *
 * Deleting a draft is draft work, so it needs `.edit` (documents have no delete action).
 */
import {
  API_BASE_PATH,
  DOCUMENT_STATUSES,
  dailyProductionInputSchema,
  dailyProductionListQuerySchema,
  dailyProductionListResponseSchema,
  dailyProductionSchema,
  idParamsSchema,
  productionTemplateInputSchema,
  productionTemplateSchema,
  productionTemplatesResponseSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { milliToDisplay, numericToMilli } from '../../../core/stock/quantity.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import {
  cancelProductionEntry,
  createProductionEntry,
  deleteProductionDraft,
  exportProductionEntries,
  getProductionEntry,
  listProductionPage,
  postProductionEntry,
  updateProductionDraft,
  type ProductionListRow,
} from './daily-production.service.js';
import {
  createTemplate,
  getTemplate,
  listTemplates,
  removeTemplate,
} from './daily-production-templates.service.js';

const BASE = `${API_BASE_PATH}/production/daily-production`;

/** `FG-01 Bracket 120 NOS; FG-02 Plate 4.5 KG` */
function finishedGoodsText(row: ProductionListRow): string {
  return row.lines
    .filter((line) => line.kind === 'FG')
    .map(
      (line) =>
        `${line.itemCode} ${line.itemName} ${milliToDisplay(numericToMilli(line.qty))} ${line.uomCode}`,
    )
    .join('; ');
}

/** `WH-0001 Main; WH-0002 Yard`: the warehouses of one section, each once. */
function warehousesText(row: ProductionListRow, kind: 'FG' | 'RM'): string {
  const lines = row.lines.filter((line) => line.kind === kind);
  return [...new Set(lines.map((line) => `${line.warehouseCode} ${line.warehouseName}`))].join(
    '; ',
  );
}

const EXPORT_COLUMNS: readonly XlsxColumn<ProductionListRow>[] = [
  { header: 'Number', value: (row) => row.number },
  { header: 'Date', value: (row) => row.documentDate },
  { header: 'Shift', value: (row) => row.shiftName },
  { header: 'Finished goods', value: finishedGoodsText },
  { header: 'FG warehouse', value: (row) => warehousesText(row, 'FG') },
  { header: 'RM warehouse', value: (row) => warehousesText(row, 'RM') },
  { header: 'Status', value: (row) => DOCUMENT_STATUSES[row.status] },
  { header: 'Remarks', value: (row) => row.notes },
];

export const dailyProductionRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'production.dailyProduction.view' } },
      schema: {
        querystring: dailyProductionListQuerySchema,
        response: { 200: dailyProductionListResponseSchema },
      },
    },
    (request) => listProductionPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'production.dailyProduction.export' } },
      schema: { querystring: dailyProductionListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportProductionEntries(serviceContext(request), request.query);
      const xlsx = await toXlsx(EXPORT_COLUMNS, rows, 'Daily production');
      return sendXlsx(reply, xlsxFileName('daily-production'), xlsx);
    },
  );

  routes.get(
    `${BASE}/templates`,
    {
      config: { access: { permission: 'production.dailyProduction.view' } },
      schema: { response: { 200: productionTemplatesResponseSchema } },
    },
    (request) => listTemplates(serviceContext(request)),
  );

  routes.get(
    `${BASE}/templates/:id`,
    {
      config: { access: { permission: 'production.dailyProduction.view' } },
      schema: { params: idParamsSchema, response: { 200: productionTemplateSchema } },
    },
    (request) => getTemplate(serviceContext(request), request.params.id),
  );

  routes.post(
    `${BASE}/templates`,
    {
      config: { access: { permission: 'production.dailyProduction.create' } },
      schema: { body: productionTemplateInputSchema, response: { 201: productionTemplateSchema } },
    },
    async (request, reply) => {
      const created = await createTemplate(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.delete(
    `${BASE}/templates/:id`,
    {
      config: { access: { permission: 'production.dailyProduction.edit' } },
      schema: { params: idParamsSchema },
    },
    async (request, reply) => {
      await removeTemplate(serviceContext(request), request.params.id);
      return reply.code(204).send();
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'production.dailyProduction.view' } },
      schema: { params: idParamsSchema, response: { 200: dailyProductionSchema } },
    },
    (request) => getProductionEntry(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'production.dailyProduction.create' } },
      schema: { body: dailyProductionInputSchema, response: { 201: dailyProductionSchema } },
    },
    async (request, reply) => {
      const created = await createProductionEntry(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'production.dailyProduction.edit' } },
      schema: {
        params: idParamsSchema,
        body: dailyProductionInputSchema,
        response: { 200: dailyProductionSchema },
      },
    },
    (request) => updateProductionDraft(serviceContext(request), request.params.id, request.body),
  );

  routes.delete(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'production.dailyProduction.edit' } },
      schema: { params: idParamsSchema },
    },
    async (request, reply) => {
      await deleteProductionDraft(serviceContext(request), request.params.id);
      return reply.code(204).send();
    },
  );

  routes.post(
    `${BASE}/:id/post`,
    {
      config: { access: { permission: 'production.dailyProduction.post' } },
      schema: { params: idParamsSchema, response: { 200: dailyProductionSchema } },
    },
    (request) => postProductionEntry(serviceContext(request), request.params.id),
  );

  routes.post(
    `${BASE}/:id/cancel`,
    {
      config: { access: { permission: 'production.dailyProduction.cancel' } },
      schema: { params: idParamsSchema, response: { 200: dailyProductionSchema } },
    },
    (request) => cancelProductionEntry(serviceContext(request), request.params.id),
  );

  done();
};
