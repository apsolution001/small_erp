/**
 * The low-stock alert from the daily check to the mailbox, on the test database: who gets it, once a
 * day, again after 5 days, at once for a newly low item, the switch, read-only organizations,
 * isolation, and what is counted.
 */
import { addDaysIso, indiaToday } from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EmailError, type EmailMessage, type EmailSender } from '../core/email/email.js';
import { withTenant } from '../core/tenant/with-tenant.js';
import { buildTestApp } from '../core/testing.js';
import {
  companies,
  companySubscriptions,
  emailUsage,
  items,
  lowStockAlertItems,
  lowStockEmails,
} from '../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../db/testing/test-database.js';
import { inventoryKit } from '../modules/inventory/test-support.js';
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../modules/settings/users/test-support.js';
import type { JobContext } from './billing-email-message.js';
import { queueLowStockAlerts } from './low-stock-alerts.job.js';
import { sendDueLowStockEmails } from './send-low-stock-emails.job.js';

const TODAY = indiaToday(new Date());
/** A time of the India day `days` from today. */
const at = (days: number, time = '09:00') =>
  new Date(`${addDaysIso(TODAY, days)}T${time}:00+05:30`);

const sent: EmailMessage[] = [];
let failure: Error | null = null;
const mailbox: EmailSender = {
  send(message) {
    if (failure) return Promise.reject(failure);
    sent.push(message);
    return Promise.resolve();
  },
};

describe.skipIf(testDatabaseUrl() === null)('low-stock alert (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let context: JobContext;
  let a: SignedInUser;
  let b: SignedInUser;
  let secondAdmin: SignedInUser & { id: string };
  let steel: string;
  let bolts: string;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({
      env: { RATE_LIMIT_MAX: '100000' },
      deps: { db: tdb.handle, email: mailbox },
    });
    await app.ready();
    context = { app, appUrl: 'https://app.example.com' };
    a = await signUpAdmin(app, 'Alert Company A');
    b = await signUpAdmin(app, 'Alert Company B');
    secondAdmin = await signInWithRole(app, a, 'Admin', 'Second Admin');
    await signInWithRole(app, a, 'Manager');
    const kit = await inventoryKit(a);
    await inventoryKit(b);
    steel = await kit.item('Alert Steel', { reorderLevel: '20' });
    bolts = await kit.item('Alert Bolts');
  }, DB_HOOK_TIMEOUT_MS);

  beforeEach(async () => {
    await tdb.db.delete(lowStockEmails);
    await tdb.db.delete(lowStockAlertItems);
    await tdb.db.delete(emailUsage);
    await setLevel(steel, '20');
    await setLevel(bolts, '0');
    await setSwitch(true);
    sent.length = 0;
    failure = null;
  });

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  const companyId = () => a.session.company.id;
  const setLevel = (id: string, reorderLevel: string) =>
    tdb.db.update(items).set({ reorderLevel }).where(eq(items.id, id));
  const setSwitch = (lowStockEmailEnabled: boolean) =>
    tdb.db.update(companies).set({ lowStockEmailEnabled }).where(eq(companies.id, companyId()));
  const queued = () => tdb.db.select().from(lowStockEmails);
  const addresses = () => sent.map((message) => message.to[0]?.address).sort();

  describe('positive cases', () => {
    it('every active Admin gets one email; it counts for the organization and no user', async () => {
      await queueLowStockAlerts(context, at(0));
      await sendDueLowStockEmails(context);
      await sendDueLowStockEmails(context);
      expect(addresses()).toEqual([a.email, secondAdmin.email].sort());
      expect(sent[0]?.text).toContain('Alert Steel');
      expect(sent[0]?.text).not.toContain('Alert Bolts');
      const usage = await tdb.db.select().from(emailUsage);
      expect(usage).toHaveLength(2);
      for (const row of usage) {
        expect(row).toMatchObject({
          companyId: companyId(),
          userId: null,
          kind: 'LOW_STOCK_ALERT',
        });
      }
    });

    it('waits 5 days while the item stays low, then sends again', async () => {
      await queueLowStockAlerts(context, at(0));
      for (const day of [1, 2, 3, 4]) await queueLowStockAlerts(context, at(day));
      expect(await queued()).toHaveLength(2);
      await queueLowStockAlerts(context, at(5));
      expect(await queued()).toHaveLength(4);
    });

    it('a newly low item is told the next morning, and the wait starts again for all', async () => {
      await queueLowStockAlerts(context, at(0));
      await setLevel(bolts, '5');
      await queueLowStockAlerts(context, at(2));
      expect(await queued()).toHaveLength(4);
      await queueLowStockAlerts(context, at(5));
      expect(await queued()).toHaveLength(4);
      await queueLowStockAlerts(context, at(7));
      expect(await queued()).toHaveLength(6);
    });
  });

  describe('negative cases', () => {
    it('nothing before 09:00, when nothing is low, or when switched off', async () => {
      await queueLowStockAlerts(context, at(0, '08:59'));
      await setLevel(steel, '0');
      await queueLowStockAlerts(context, at(0));
      await setLevel(steel, '20');
      await setSwitch(false);
      await queueLowStockAlerts(context, at(0));
      expect(await queued()).toEqual([]);
    });

    it('nothing for an organization that is suspended', async () => {
      const suspend = (suspendedAt: Date | null) =>
        tdb.db
          .update(companySubscriptions)
          .set({ suspendedAt, suspendedReason: suspendedAt === null ? null : 'Unpaid' })
          .where(eq(companySubscriptions.companyId, companyId()));
      await suspend(new Date());
      try {
        await queueLowStockAlerts(context, at(0));
        expect(await queued()).toEqual([]);
      } finally {
        await suspend(null);
      }
    });

    it('is not sent when the stock was filled or the switch turned off before it left', async () => {
      await queueLowStockAlerts(context, at(0));
      await setSwitch(false);
      await sendDueLowStockEmails(context);
      expect(sent).toEqual([]);
      expect((await queued()).map((row) => row.status)).toEqual(['FAILED', 'FAILED']);
      expect(await tdb.db.select().from(emailUsage)).toEqual([]);
    });

    it('keeps waiting, uncounted, when the mail server is busy', async () => {
      failure = new EmailError('busy', true);
      await queueLowStockAlerts(context, at(0));
      await sendDueLowStockEmails(context);
      for (const row of await queued())
        expect(row).toMatchObject({ status: 'PENDING', attempts: 1 });
      expect(await tdb.db.select().from(emailUsage)).toEqual([]);
    });
  });

  describe('edge cases', () => {
    it('checks once a day, also with two workers at the same moment', async () => {
      await Promise.all([queueLowStockAlerts(context, at(0)), queueLowStockAlerts(context, at(0))]);
      await setLevel(bolts, '5');
      await queueLowStockAlerts(context, at(0, '15:00'));
      expect(await queued()).toHaveLength(2);
    });

    it('an item that recovered and is low again is news again', async () => {
      await queueLowStockAlerts(context, at(0));
      await setLevel(steel, '0');
      await queueLowStockAlerts(context, at(1));
      await setLevel(steel, '20');
      await queueLowStockAlerts(context, at(2));
      expect(await queued()).toHaveLength(4);
    });

    it('drops an alert that waited until the next one is due', async () => {
      await queueLowStockAlerts(context, at(0));
      await tdb.db.update(lowStockEmails).set({ alertDate: addDaysIso(TODAY, -5) });
      await sendDueLowStockEmails(context);
      expect(sent).toEqual([]);
    });

    it("another company sees neither the emails nor the count, and can't count for others", async () => {
      await queueLowStockAlerts(context, at(0));
      const other = b.session.company.id;
      expect(await withTenant(tdb.db, other, (t) => t.tx.select().from(lowStockEmails))).toEqual(
        [],
      );
      expect(
        await withTenant(tdb.db, other, (t) => t.tx.select().from(lowStockAlertItems)),
      ).toEqual([]);
      await expect(
        withTenant(tdb.db, companyId(), (t) => t.tx.select().from(emailUsage)),
      ).rejects.toThrow();
      await expect(
        withTenant(tdb.db, other, (t) =>
          t.tx
            .insert(emailUsage)
            .values({ companyId: companyId(), kind: 'INVOICE', sentAt: new Date() }),
        ),
      ).rejects.toThrow();
    });
  });
});
