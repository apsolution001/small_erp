/**
 * Customer master routes (contract `masters/parties.ts`, permissions `masters.customer.*`).
 * Copied from the UOM reference: each route declares its access, validates with the shared Zod
 * schemas and calls the service.
 *
 *   GET   /api/masters/customers                 list (paged, search, sort, status) masters.customer.view
 *   GET   /api/masters/customers/options         dropdown (active, include)          signed in*
 *   GET   /api/masters/customers/next-code       suggested code CUST-0001 …          masters.customer.create
 *   GET   /api/masters/customers/export          Excel (.xlsx) of all pages of the filters    masters.customer.export
 *   GET   /api/masters/customers/:id             one customer + its people         masters.customer.view
 *   POST  /api/masters/customers                 create                             masters.customer.create
 *   PATCH /api/masters/customers/:id             update (full input)                masters.customer.edit
 *   POST  /api/masters/customers/:id/deactivate  deactivate                         masters.customer.deactivate
 *   POST  /api/masters/customers/:id/activate    activate                           masters.customer.deactivate
 *
 * GET /:id, POST and PATCH answer the customer WITH its active contact persons (detail schema);
 * the body carries the full list of people (`contactPersons`).
 *
 * Bulk import (`masters.customer.import`) comes with the Excel import feature.
 */
import {
  API_BASE_PATH,
  customerInputSchema,
  customerListQuerySchema,
  customerListResponseSchema,
  customerDetailSchema,
  customerSchema,
  idParamsSchema,
  nextCodeResponseSchema,
  optionsQuerySchema,
  optionsResponseSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import type { CustomerRow } from './customer.repo.js';
import {
  createCustomer,
  exportCustomers,
  getCustomer,
  listCustomerOptions,
  listCustomerPage,
  setCustomerActive,
  stateName,
  suggestCustomerCode,
  updateCustomerRecord,
} from './customer.service.js';

const BASE = `${API_BASE_PATH}/masters/customers`;

/** Shipping cells are blank when the shipping address is the billing address. */
const shippingCell = (row: CustomerRow, value: string | null) =>
  row.shippingSameAsBilling ? null : value;

const EXPORT_COLUMNS: readonly XlsxColumn<CustomerRow>[] = [
  { header: 'Code', value: (row) => row.code },
  { header: 'Name', value: (row) => row.name },
  { header: 'Primary contact', value: (row) => row.primaryContact },
  { header: 'Mobile', value: (row) => row.mobile },
  { header: 'Email', value: (row) => row.email },
  { header: 'GSTIN', value: (row) => row.gstin },
  { header: 'Billing address', value: (row) => row.billingAddress },
  { header: 'Billing city', value: (row) => row.billingCity },
  { header: 'Billing state', value: (row) => stateName(row.billingStateCode) },
  { header: 'Billing pincode', value: (row) => row.billingPincode },
  { header: 'Shipping same as billing', value: (row) => row.shippingSameAsBilling },
  { header: 'Shipping address', value: (row) => shippingCell(row, row.shippingAddress) },
  { header: 'Shipping city', value: (row) => shippingCell(row, row.shippingCity) },
  {
    header: 'Shipping state',
    value: (row) =>
      shippingCell(row, row.shippingStateCode === null ? null : stateName(row.shippingStateCode)),
  },
  { header: 'Shipping pincode', value: (row) => shippingCell(row, row.shippingPincode) },
  { header: 'Payment term', value: (row) => row.paymentTermName },
  { header: 'Status', value: (row) => (row.isActive ? 'Active' : 'Inactive') },
];

export const customerRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'masters.customer.view' } },
      schema: {
        querystring: customerListQuerySchema,
        response: { 200: customerListResponseSchema },
      },
    },
    (request) => listCustomerPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/options`,
    {
      // Dropdown rule (owner, 2026-12-09): any signed-in user of the company may pick a customer
      // on the screens they are allowed to use without needing the Customer screen itself. It
      // returns only id, code, name and active flag of the company's own records.
      config: { access: 'authenticated' },
      schema: { querystring: optionsQuerySchema, response: { 200: optionsResponseSchema } },
    },
    (request) => listCustomerOptions(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/next-code`,
    {
      config: { access: { permission: 'masters.customer.create' } },
      schema: { response: { 200: nextCodeResponseSchema } },
    },
    (request) => suggestCustomerCode(serviceContext(request)),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'masters.customer.export' } },
      schema: { querystring: customerListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportCustomers(serviceContext(request), request.query);
      return sendXlsx(
        reply,
        xlsxFileName('customers'),
        await toXlsx(EXPORT_COLUMNS, rows, 'Customers'),
      );
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'masters.customer.view' } },
      schema: { params: idParamsSchema, response: { 200: customerDetailSchema } },
    },
    (request) => getCustomer(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'masters.customer.create' } },
      schema: { body: customerInputSchema, response: { 201: customerDetailSchema } },
    },
    async (request, reply) => {
      const created = await createCustomer(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'masters.customer.edit' } },
      schema: {
        params: idParamsSchema,
        body: customerInputSchema,
        response: { 200: customerDetailSchema },
      },
    },
    (request) => updateCustomerRecord(serviceContext(request), request.params.id, request.body),
  );

  routes.post(
    `${BASE}/:id/deactivate`,
    {
      config: { access: { permission: 'masters.customer.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: customerSchema } },
    },
    (request) => setCustomerActive(serviceContext(request), request.params.id, false),
  );

  routes.post(
    `${BASE}/:id/activate`,
    {
      config: { access: { permission: 'masters.customer.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: customerSchema } },
    },
    (request) => setCustomerActive(serviceContext(request), request.params.id, true),
  );

  done();
};
