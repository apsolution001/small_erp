/** The daily cleanup of sign-ups in progress and password resets: gone a week after they expired, not before. */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildTestApp } from '../core/testing.js';
import { passwordResetRequests, signupRequests } from '../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../db/testing/test-database.js';
import { deleteOldPasswordResets, deleteOldSignupRequests } from './cleanup.job.js';

const NOW = new Date('2027-03-10T06:00:00Z');
const DAY_MS = 24 * 60 * 60_000;

describe.skipIf(testDatabaseUrl() === null)('cleanup job (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    await app.ready();
  }, DB_HOOK_TIMEOUT_MS);

  beforeEach(async () => {
    await tdb.db.delete(signupRequests);
    await tdb.db.delete(passwordResetRequests);
  });

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  /** A sign-up that expires `offsetMs` from NOW (negative = already expired). */
  async function signup(name: string, offsetMs: number): Promise<void> {
    await tdb.db.insert(signupRequests).values({
      tokenHash: name,
      name,
      email: `${name}@example.com`,
      mobile: '9876543210',
      passwordHash: 'hash',
      otpHash: 'hash',
      otpExpiresAt: NOW,
      otpSentAt: NOW,
      expiresAt: new Date(NOW.getTime() + offsetMs),
    });
  }

  const remaining = async () =>
    (await tdb.db.select().from(signupRequests)).map((row) => row.name).sort();

  describe('positive cases', () => {
    it('deletes sign-ups that expired more than a week ago', async () => {
      await signup('old', -8 * DAY_MS);
      await signup('ancient', -90 * DAY_MS);
      await deleteOldSignupRequests(tdb.db, NOW);
      expect(await remaining()).toEqual([]);
    });
  });

  describe('negative cases', () => {
    it('keeps running sign-ups and ones that expired this week', async () => {
      await signup('running', DAY_MS);
      await signup('recent', -6 * DAY_MS);
      await deleteOldSignupRequests(tdb.db, NOW);
      expect(await remaining()).toEqual(['recent', 'running']);
    });
  });

  describe('password resets', () => {
    it('deletes only the ones that expired more than a week ago', async () => {
      for (const [name, offsetMs] of [
        ['old', -8 * DAY_MS],
        ['edge', -7 * DAY_MS],
        ['running', DAY_MS],
      ] as const) {
        await tdb.db.insert(passwordResetRequests).values({
          tokenHash: name,
          email: `${name}@example.com`,
          otpHash: 'hash',
          otpExpiresAt: NOW,
          otpSentAt: NOW,
          expiresAt: new Date(NOW.getTime() + offsetMs),
        });
      }
      await deleteOldPasswordResets(tdb.db, NOW);
      const left = await tdb.db.select().from(passwordResetRequests);
      expect(left.map((row) => row.tokenHash).sort()).toEqual(['edge', 'running']);
    });
  });

  describe('edge cases', () => {
    it('keeps one that expired exactly a week ago and deletes it a millisecond later', async () => {
      await signup('edge', -7 * DAY_MS);
      await deleteOldSignupRequests(tdb.db, NOW);
      expect(await remaining()).toEqual(['edge']);
      await deleteOldSignupRequests(tdb.db, new Date(NOW.getTime() + 1));
      expect(await remaining()).toEqual([]);
    });

    it('running with nothing to delete does nothing', async () => {
      await deleteOldSignupRequests(tdb.db, NOW);
      await deleteOldSignupRequests(tdb.db, NOW);
      expect(await remaining()).toEqual([]);
    });
  });
});
