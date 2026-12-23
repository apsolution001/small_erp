/**
 * Duplicate mobile / email warning (owner 2026-12-23, contract `masters/contact-duplicates.ts`):
 * who in the SAME company already uses a value, across customers, suppliers, leads and contact
 * persons. Normalised matching (mobile digits, mixed-case email), the cut to
 * `MAX_DUPLICATE_MATCHES` active first, the exclusion of the record being edited (and the people
 * it owns; a contact person excludes only itself; half an exclusion excludes nothing), a lead
 * counting as active while its stage is OPEN, kinds hidden without their view right, invalid or
 * blank values answering empty, and cross-company isolation.
 */
import {
  contactDuplicatesResponseSchema,
  customerDetailSchema,
  MAX_DUPLICATE_MATCHES,
  leadStageListResponseSchema,
  type ContactDuplicatesResponse,
  type CustomerDetail,
  type CustomerInput,
} from '@erp/shared';
import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser } from '../../../core/auth/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { customers } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { addSupplier, leadInput } from '../../crm/contact/test-support.js';
import { addLead, addRole, customerInput } from '../../crm/lead/test-support.js';
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';

const BASE = '/api/masters/contact-duplicates';
const MOBILE = '9876500001';
const EMAIL = 'dup@shared.in';

describe.skipIf(testDatabaseUrl() === null)('contact duplicates (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;
  let other: SignedInUser;
  /** Every record of company A using MOBILE (and some EMAIL), by a short name. */
  let ids: Record<
    'anand' | 'dev' | 'gone' | 'bharat' | 'chitra' | 'esha' | 'closed' | 'otherCompany',
    string
  >;

  async function addCustomer(
    as: SignedInUser,
    code: string,
    overrides: Partial<CustomerInput> = {},
  ): Promise<CustomerDetail> {
    const response = await as.browser.post(
      '/api/masters/customers',
      customerInput(code, overrides),
    );
    expect(response.statusCode, response.body).toBe(201);
    return customerDetailSchema.parse(response.json());
  }

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Duplicates A Co');
    other = await signUpAdmin(app, 'Duplicates B Co');
    const won = leadStageListResponseSchema
      .parse((await admin.browser.get('/api/crm/lead-stages')).json())
      .items.find((stage) => stage.kind === 'WON');

    // Names fix the order of equal-activity matches: Anand, Bharat, Chitra, Dev, Esha, …
    const anand = await addCustomer(admin, 'DUP-C1', {
      name: 'Anand Traders',
      mobile: MOBILE,
      email: EMAIL,
      contactPersons: [{ name: 'Dev Person', mobile: MOBILE, isPrimary: true }],
    });
    const gone = await addCustomer(admin, 'DUP-C2', { name: 'Zed Old Co', mobile: MOBILE });
    await admin.browser.post(`/api/masters/customers/${gone.id}/deactivate`);
    const bharat = await addSupplier(admin, 'DUP-S1', {
      name: 'Bharat Supplies',
      mobile: MOBILE,
    });
    const chitra = await addLead(
      admin,
      leadInput('Chitra Lead', {
        mobile: MOBILE,
        email: EMAIL,
        contactPersons: [{ name: 'Esha Lead Person', mobile: MOBILE }],
      }),
    );
    const closed = await addLead(
      admin,
      leadInput('Yash Closed Lead', { mobile: MOBILE, stageId: won?.id ?? null }),
    );
    const otherCompany = await addCustomer(other, 'DUP-B1', {
      name: 'Aaa B Company',
      mobile: MOBILE,
      email: EMAIL,
    });
    ids = {
      anand: anand.id,
      dev: anand.contactPersons[0]?.id ?? '',
      gone: gone.id,
      bharat: bharat.id,
      chitra: chitra.id,
      esha: chitra.contactPersons[0]?.id ?? '',
      closed: closed.id,
      otherCompany: otherCompany.id,
    };
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function check(
    query: Record<string, string>,
    as: SignedInUser = admin,
  ): Promise<ContactDuplicatesResponse> {
    const response = await as.browser.get(`${BASE}?${new URLSearchParams(query).toString()}`);
    expect(response.statusCode, response.body).toBe(200);
    return contactDuplicatesResponseSchema.parse(response.json());
  }

  const named = (matches: ContactDuplicatesResponse['mobile']) =>
    matches.map((match) => `${match.type}:${match.name}:${match.isActive ? 'on' : 'off'}`);

  it('finds every kind, active first then by name, cut to the maximum', async () => {
    const result = await check({ mobile: MOBILE });
    expect(result.mobile).toHaveLength(MAX_DUPLICATE_MATCHES);
    expect(named(result.mobile)).toEqual([
      'CUSTOMER:Anand Traders:on',
      'SUPPLIER:Bharat Supplies:on',
      'LEAD:Chitra Lead:on',
      'CONTACT_PERSON:Dev Person:on',
      'CONTACT_PERSON:Esha Lead Person:on',
    ]);
    expect(result.email).toEqual([]);
    expect(result.mobile[0]).toEqual({
      type: 'CUSTOMER',
      id: ids.anand,
      name: 'Anand Traders',
      code: 'DUP-C1',
      owner: null,
      isActive: true,
    });
    expect(result.mobile[2]).toMatchObject({ id: ids.chitra, code: null, owner: null });
    expect(result.mobile[3]).toMatchObject({
      id: ids.dev,
      code: null,
      owner: { type: 'CUSTOMER', id: ids.anand, name: 'Anand Traders' },
    });
    expect(result.mobile[4]?.owner).toEqual({ type: 'LEAD', id: ids.chitra, name: 'Chitra Lead' });
  });

  it('matches the mobile as the forms save it (+91, spaces, dashes)', async () => {
    const result = await check({ mobile: '+91 98765-00001' });
    expect(result.mobile.map((match) => match.id)).toContain(ids.anand);
  });

  it('a lead is active only while its stage is OPEN (a Won lead is listed as inactive)', async () => {
    // Exclude Anand (and its person) so the inactive matches come into the top five.
    const result = await check({ mobile: MOBILE, excludeType: 'CUSTOMER', excludeId: ids.anand });
    expect(named(result.mobile)).toEqual([
      'SUPPLIER:Bharat Supplies:on',
      'LEAD:Chitra Lead:on',
      'CONTACT_PERSON:Esha Lead Person:on',
      'LEAD:Yash Closed Lead:off',
      'CUSTOMER:Zed Old Co:off',
    ]);
  });

  it('excluding a customer also excludes its own contact persons', async () => {
    const result = await check({ mobile: MOBILE, excludeType: 'CUSTOMER', excludeId: ids.anand });
    const found = result.mobile.map((match) => match.id);
    expect(found).not.toContain(ids.anand);
    expect(found).not.toContain(ids.dev);
  });

  it('excluding a lead also excludes its own contact persons', async () => {
    const result = await check({ mobile: MOBILE, excludeType: 'LEAD', excludeId: ids.chitra });
    const found = result.mobile.map((match) => match.id);
    expect(found).not.toContain(ids.chitra);
    expect(found).not.toContain(ids.esha);
    expect(found).toContain(ids.dev);
  });

  it('excluding a contact person removes only that person, never its owner', async () => {
    const result = await check({
      mobile: MOBILE,
      excludeType: 'CONTACT_PERSON',
      excludeId: ids.dev,
    });
    const found = result.mobile.map((match) => match.id);
    expect(found).not.toContain(ids.dev);
    expect(found).toContain(ids.anand);
  });

  it('half an exclusion (type only, id only) excludes nothing', async () => {
    const full = (await check({ mobile: MOBILE })).mobile;
    expect((await check({ mobile: MOBILE, excludeType: 'CUSTOMER' })).mobile).toEqual(full);
    expect((await check({ mobile: MOBILE, excludeId: ids.anand })).mobile).toEqual(full);
  });

  it('an invalid or blank value matches nothing (200, empty), never an error', async () => {
    const queries: Record<string, string>[] = [
      {},
      { mobile: '' },
      { mobile: '   ' },
      { mobile: '12345' },
      { mobile: 'abc' },
      { email: 'not-an-email' },
      { email: '' },
      { mobile: '', email: ' ' },
    ];
    for (const query of queries) {
      expect(await check(query), JSON.stringify(query)).toEqual({ mobile: [], email: [] });
    }
    // One field valid, the other not: only the valid one is looked up.
    const mixed = await check({ mobile: 'abc', email: EMAIL });
    expect(mixed.mobile).toEqual([]);
    expect(mixed.email.length).toBeGreaterThan(0);
  });

  it('a malformed exclusion id or type is a 400 (contract), not a silent miss', async () => {
    const badId = await admin.browser.get(`${BASE}?mobile=${MOBILE}&excludeType=LEAD&excludeId=x`);
    expect(badId.statusCode).toBe(400);
    const badType = await admin.browser.get(
      `${BASE}?mobile=${MOBILE}&excludeType=ITEM&excludeId=${ids.anand}`,
    );
    expect(badType.statusCode).toBe(400);
  });

  it('matches email in any case, also an older row stored in mixed case', async () => {
    const typed = await check({ email: ' DUP@Shared.IN ' });
    expect(named(typed.email)).toEqual(['CUSTOMER:Anand Traders:on', 'LEAD:Chitra Lead:on']);

    // A row saved before emails were lower-cased.
    await tdb.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.company_id', ${admin.session.company.id}, true)`);
      await tx.update(customers).set({ email: 'Dup@Shared.IN' }).where(eq(customers.id, ids.anand));
    });
    const stored = await check({ email: EMAIL });
    expect(stored.email.map((match) => match.id)).toContain(ids.anand);
  });

  it('never shows another company’s records; each company sees only its own', async () => {
    const a = await check({ mobile: MOBILE, email: EMAIL });
    const aIds = [...a.mobile, ...a.email].map((match) => match.id);
    expect(aIds).not.toContain(ids.otherCompany);

    const b = await check({ mobile: MOBILE, email: EMAIL }, other);
    expect(b.mobile.map((match) => match.id)).toEqual([ids.otherCompany]);
    expect(b.email.map((match) => match.id)).toEqual([ids.otherCompany]);
    // Excluding A's record from B changes nothing (it is not B's to see).
    expect(
      (await check({ mobile: MOBILE, excludeType: 'CUSTOMER', excludeId: ids.anand }, other))
        .mobile,
    ).toEqual(b.mobile);
  });

  it('searches only the kinds the user may view; no view right → nothing named', async () => {
    await addRole(admin, 'Dup Lead Viewer', ['crm.lead.view']);
    const leadViewer = await signInWithRole(app, admin, 'Dup Lead Viewer');
    const leadsOnly = await check({ mobile: MOBILE, email: EMAIL }, leadViewer);
    expect(new Set([...leadsOnly.mobile, ...leadsOnly.email].map((m) => m.type))).toEqual(
      new Set(['LEAD']),
    );

    await addRole(admin, 'Dup Contact Viewer', ['crm.contact.view', 'masters.supplier.view']);
    const contactViewer = await signInWithRole(app, admin, 'Dup Contact Viewer');
    const people = await check({ mobile: MOBILE }, contactViewer);
    expect(new Set(people.mobile.map((m) => m.type))).toEqual(
      new Set(['SUPPLIER', 'CONTACT_PERSON']),
    );
    // A person's owner is named even when the user cannot view that owner's screen.
    expect(people.mobile.find((m) => m.id === ids.dev)?.owner?.name).toBe('Anand Traders');

    // Not the default Staff role: it may view every master, so it is rightly shown matches.
    await addRole(admin, 'Dup No Party View', ['projects.project.view']);
    const noView = await signInWithRole(app, admin, 'Dup No Party View');
    expect(await check({ mobile: MOBILE, email: EMAIL }, noView)).toEqual({
      mobile: [],
      email: [],
    });
  });

  it('anonymous is 401', async () => {
    expect((await new Browser(app).get(`${BASE}?mobile=${MOBILE}`)).statusCode).toBe(401);
  });
});
