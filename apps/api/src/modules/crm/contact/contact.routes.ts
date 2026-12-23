/**
 * CRM → Contact Persons routes (contract `crm/crm.ts`, permissions `crm.contact.*`). Copied from
 * the customer master: each route declares its access, validates with the shared Zod schemas and
 * calls the service. A person belongs to ONE owner: a customer, a supplier or a lead.
 *
 *   GET   /api/crm/contacts                 list (paged, search, sort, status, ownerType, ownerId) crm.contact.view
 *   GET   /api/crm/contacts/options         dropdown (active, include)                     signed in
 *   GET   /api/crm/contacts/export          Excel (.xlsx) of all pages of the filters      crm.contact.export
 *   GET   /api/crm/contacts/:id             one contact                                   crm.contact.view
 *   POST  /api/crm/contacts                 create                                        crm.contact.create
 *   PATCH /api/crm/contacts/:id             update (full input)                           crm.contact.edit
 *   POST  /api/crm/contacts/:id/deactivate  deactivate (clears primary)                   crm.contact.deactivate
 *   POST  /api/crm/contacts/:id/activate    activate                                      crm.contact.deactivate
 *
 * The owners' own forms (customer, supplier, lead) also save their people: `contact-persons.ts`.
 */
import {
  API_BASE_PATH,
  CONTACT_OWNER_TYPES,
  contactInputSchema,
  contactListQuerySchema,
  contactListResponseSchema,
  contactSchema,
  idParamsSchema,
  optionsQuerySchema,
  optionsResponseSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { sendXlsx, toXlsx, xlsxFileName, type XlsxColumn } from '../../../core/export/xlsx.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { serviceContext } from '../../../core/tenant/request-scope.js';
import type { ContactRow } from './contact.repo.js';
import {
  contactOwnerOf,
  createContact,
  exportContacts,
  getContact,
  listContactOptions,
  listContactPage,
  setContactActive,
  updateContactRecord,
} from './contact.service.js';

const BASE = `${API_BASE_PATH}/crm/contacts`;

const EXPORT_COLUMNS: readonly XlsxColumn<ContactRow>[] = [
  { header: 'Name', value: (row) => row.name },
  { header: 'Designation', value: (row) => row.designation },
  { header: 'Belongs to', value: (row) => CONTACT_OWNER_TYPES[contactOwnerOf(row).type] },
  { header: 'Owner code', value: (row) => contactOwnerOf(row).code },
  { header: 'Owner', value: (row) => contactOwnerOf(row).name },
  { header: 'Mobile', value: (row) => row.mobile },
  { header: 'Email', value: (row) => row.email },
  { header: 'Primary', value: (row) => row.isPrimary },
  { header: 'Status', value: (row) => (row.isActive ? 'Active' : 'Inactive') },
];

export const contactRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    BASE,
    {
      config: { access: { permission: 'crm.contact.view' } },
      schema: {
        querystring: contactListQuerySchema,
        response: { 200: contactListResponseSchema },
      },
    },
    (request) => listContactPage(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/options`,
    {
      // Dropdown rule (owner, 2026-12-09): any signed-in user of the company may pick a record on
      // the screens they are allowed to use. Returns only id, name and active flag of the
      // company's own contacts.
      config: { access: 'authenticated' },
      schema: { querystring: optionsQuerySchema, response: { 200: optionsResponseSchema } },
    },
    (request) => listContactOptions(serviceContext(request), request.query),
  );

  routes.get(
    `${BASE}/export`,
    {
      config: { access: { permission: 'crm.contact.export' } },
      schema: { querystring: contactListQuerySchema },
    },
    async (request, reply) => {
      const rows = await exportContacts(serviceContext(request), request.query);
      return sendXlsx(
        reply,
        xlsxFileName('contacts'),
        await toXlsx(EXPORT_COLUMNS, rows, 'Contacts'),
      );
    },
  );

  routes.get(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'crm.contact.view' } },
      schema: { params: idParamsSchema, response: { 200: contactSchema } },
    },
    (request) => getContact(serviceContext(request), request.params.id),
  );

  routes.post(
    BASE,
    {
      config: { access: { permission: 'crm.contact.create' } },
      schema: { body: contactInputSchema, response: { 201: contactSchema } },
    },
    async (request, reply) => {
      const created = await createContact(serviceContext(request), request.body);
      return reply.code(201).send(created);
    },
  );

  routes.patch(
    `${BASE}/:id`,
    {
      config: { access: { permission: 'crm.contact.edit' } },
      schema: {
        params: idParamsSchema,
        body: contactInputSchema,
        response: { 200: contactSchema },
      },
    },
    (request) => updateContactRecord(serviceContext(request), request.params.id, request.body),
  );

  routes.post(
    `${BASE}/:id/deactivate`,
    {
      config: { access: { permission: 'crm.contact.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: contactSchema } },
    },
    (request) => setContactActive(serviceContext(request), request.params.id, false),
  );

  routes.post(
    `${BASE}/:id/activate`,
    {
      config: { access: { permission: 'crm.contact.deactivate' } },
      schema: { params: idParamsSchema, response: { 200: contactSchema } },
    },
    (request) => setContactActive(serviceContext(request), request.params.id, true),
  );

  done();
};
