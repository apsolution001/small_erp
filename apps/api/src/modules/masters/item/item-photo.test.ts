/**
 * Item photo API: upload (type from the file's bytes), replace and remove with their audit rows and
 * no file left over, one field error on `photo` for a wrong file, permissions, and another company
 * that gets 404 and leaves no file. Files go to a temporary FILE_STORAGE_DIR, removed afterwards.
 * The multipart rules shared with the logo are covered in `company-logo.test.ts`.
 */
import { itemSchema, type Item } from '@erp/shared';
import { and, eq, like, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser } from '../../../core/auth/test-support.js';
import { IMAGE_MAX_BYTES, IMAGE_RULE_MESSAGE } from '../../../core/files/image-type.js';
import { buildTestApp } from '../../../core/testing.js';
import { auditLog } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { addRole } from '../../inventory/test-support.js';
import {
  GIF,
  JPEG,
  multipartBody,
  PNG,
  SVG,
  WEBP,
} from '../../settings/company/company-logo.test-support.js';
import { signInWithRole, type SignedInUser } from '../../settings/users/test-support.js';
import {
  createItem,
  editItem,
  errorOf,
  expectStatus,
  fieldsOf,
  ITEMS_URL,
  readItem,
  setUpItemCompany,
  UNKNOWN_ID,
  type ItemCompany,
} from './test-support.js';

const photoUrl = (itemId: string) => `${ITEMS_URL}/${itemId}/photo`;

function put(as: Browser, itemId: string, data: Buffer, field = 'photo') {
  const file = { name: field, filename: 'photo.png', contentType: 'image/png', data };
  return as.request({ method: 'PUT', url: photoUrl(itemId), ...multipartBody([file]) });
}

const remove = (as: Browser, itemId: string) =>
  as.request({ method: 'DELETE', url: photoUrl(itemId) });

describe.skipIf(testDatabaseUrl() === null)('item photo (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let root: string;
  let a: ItemCompany;
  let b: ItemCompany;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    root = await mkdtemp(join(tmpdir(), 'erp-item-photo-'));
    app = await buildTestApp({ env: { FILE_STORAGE_DIR: root }, deps: { db: tdb.handle } });
    a = await setUpItemCompany(app, 'Photo A');
    b = await setUpItemCompany(app, 'Photo B');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
    await rm(root, { recursive: true, force: true });
  });

  /** Every file of the company, half-written ones included. */
  const filesOf = (co: ItemCompany) => readdir(join(root, co.companyId)).catch((): string[] => []);

  async function upload(co: ItemCompany, itemId: string, data: Buffer): Promise<Item> {
    const response = await put(co.admin.browser, itemId, data);
    expectStatus(response, 200);
    return itemSchema.parse(response.json());
  }

  function photoAudits(itemId: string) {
    return tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.entityId, itemId), like(auditLog.action, 'masters.item.photo%')))
      .orderBy(auditLog.createdAt);
  }

  it('uploads, sends, replaces and removes the photo; one file at most, each change audited', async () => {
    const item = await createItem(a, 'LIFE');
    const none = await a.admin.browser.get(photoUrl(item.id));
    expect(none.statusCode).toBe(404);
    expect(errorOf(none).message).toBe('This item has no photo.');

    const first = await upload(a, item.id, PNG);
    expect(first.photoUpdatedAt).not.toBeNull();
    expect(await readItem(a, item.id)).toEqual(first);
    const [pngFile, ...others] = await filesOf(a);
    expect(others).toEqual([]);
    expect(pngFile).toMatch(/^item-photo-[0-9a-f]{32}\.png$/);
    const sent = await a.admin.browser.get(photoUrl(item.id));
    expect(sent.statusCode).toBe(200);
    expect(sent.headers['content-type']).toBe('image/png');
    expect(sent.headers['cache-control']).toBe('private, max-age=300');
    expect(sent.headers['x-content-type-options']).toBe('nosniff');
    expect(sent.rawPayload.equals(PNG)).toBe(true);

    // Sent as "photo.png", image/png: the type comes from the bytes.
    const second = await upload(a, item.id, WEBP);
    expect(Date.parse(second.photoUpdatedAt ?? '')).toBeGreaterThan(
      Date.parse(first.photoUpdatedAt ?? ''),
    );
    const afterReplace = await filesOf(a);
    expect(afterReplace).toEqual([expect.stringMatching(/^item-photo-[0-9a-f]{32}\.webp$/)]);
    const replaced = await a.admin.browser.get(photoUrl(item.id));
    expect(replaced.headers['content-type']).toBe('image/webp');
    expect(replaced.rawPayload.equals(WEBP)).toBe(true);

    const removed = await remove(a.admin.browser, item.id);
    expectStatus(removed, 200);
    expect(itemSchema.parse(removed.json()).photoUpdatedAt).toBeNull();
    expect(await filesOf(a)).toEqual([]);
    expect((await a.admin.browser.get(photoUrl(item.id))).statusCode).toBe(404);

    // Nothing left to remove: no change and no audit row.
    expectStatus(await remove(a.admin.browser, item.id), 200);
    const audits = await photoAudits(item.id);
    expect(audits.map((row) => [row.action, row.changes])).toEqual([
      [
        'masters.item.photo_upload',
        { photo: { from: null, to: pngFile }, contentType: 'image/png', bytes: PNG.length },
      ],
      [
        'masters.item.photo_upload',
        {
          photo: { from: pngFile, to: afterReplace[0] },
          contentType: 'image/webp',
          bytes: WEBP.length,
        },
      ],
      ['masters.item.photo_remove', { photo: { from: afterReplace[0], to: null } }],
    ]);
    expect(audits[0]).toMatchObject({ companyId: a.companyId, userId: a.admin.session.user.id });
  });

  it('each item has its own photo, and editing the item keeps it', async () => {
    const one = await createItem(a, 'OWN-1');
    const two = await createItem(a, 'OWN-2');
    const withPhoto = await upload(a, one.id, PNG);
    await upload(a, two.id, JPEG);
    const edited = await editItem(a, withPhoto, { name: 'Renamed' });
    expect(edited.photoUpdatedAt).toBe(withPhoto.photoUpdatedAt);
    expect((await a.admin.browser.get(photoUrl(one.id))).rawPayload.equals(PNG)).toBe(true);
    expect((await a.admin.browser.get(photoUrl(two.id))).rawPayload.equals(JPEG)).toBe(true);
  });

  describe('a refused upload changes nothing', () => {
    let item: Item;
    let filesBefore: string[];

    beforeAll(async () => {
      item = await upload(a, (await createItem(a, 'STRICT')).id, PNG);
      filesBefore = await filesOf(a);
    });

    async function expectUnchanged(): Promise<void> {
      expect(await filesOf(a)).toEqual(filesBefore);
      expect(await readItem(a, item.id)).toEqual(item);
      expect(await photoAudits(item.id)).toHaveLength(1);
    }

    it.each([
      ['an SVG', SVG],
      ['a GIF', GIF],
      ['text named .png', Buffer.from('hello, I am a text file')],
      ['an empty file', Buffer.alloc(0)],
    ])('%s', async (_what, data) => {
      const response = await put(a.admin.browser, item.id, data);
      expect(response.statusCode, response.body).toBe(400);
      expect(fieldsOf(response)).toEqual([
        { path: 'photo', code: 'invalid_type', message: IMAGE_RULE_MESSAGE },
      ]);
      await expectUnchanged();
    });

    it('one byte over 1 MB', async () => {
      const data = Buffer.concat([PNG, Buffer.alloc(IMAGE_MAX_BYTES + 1 - PNG.length)]);
      const response = await put(a.admin.browser, item.id, data);
      expect(response.statusCode, response.body).toBe(400);
      expect(fieldsOf(response)).toEqual([
        { path: 'photo', code: 'too_large', message: IMAGE_RULE_MESSAGE },
      ]);
      await expectUnchanged();
    });

    it('another field name', async () => {
      const response = await put(a.admin.browser, item.id, PNG, 'logo');
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response)).toEqual([
        { path: 'photo', code: 'required', message: `Choose a photo. ${IMAGE_RULE_MESSAGE}` },
      ]);
      await expectUnchanged();
    });

    // The audit row is written after the file and the item, so this save breaks halfway.
    it('a save that fails halfway deletes its new file and keeps the old photo', async () => {
      await tdb.db.execute(
        sql`alter table audit_log add constraint test_refuse_photo check (action <> 'masters.item.photo_upload') not valid`,
      );
      try {
        const failed = await put(a.admin.browser, item.id, JPEG);
        expect(failed.statusCode, failed.body).toBe(400);
      } finally {
        await tdb.db.execute(sql`alter table audit_log drop constraint test_refuse_photo`);
      }
      await expectUnchanged();
      expect((await a.admin.browser.get(photoUrl(item.id))).rawPayload.equals(PNG)).toBe(true);
    });
  });

  it('exactly 1 MB is accepted', async () => {
    const item = await createItem(a, 'BIG');
    const data = Buffer.concat([PNG, Buffer.alloc(IMAGE_MAX_BYTES - PNG.length)]);
    expect((await upload(a, item.id, data)).photoUpdatedAt).not.toBeNull();
  });

  describe('permissions and isolation', () => {
    let item: Item;
    let filesBefore: string[];

    beforeAll(async () => {
      item = await upload(a, (await createItem(a, 'GUARDED')).id, PNG);
      filesBefore = await filesOf(a);
    });

    async function statusesOf(user: Browser, itemId = item.id): Promise<number[]> {
      return [
        (await user.get(photoUrl(itemId))).statusCode,
        (await put(user, itemId, JPEG)).statusCode,
        (await remove(user, itemId)).statusCode,
      ];
    }

    async function expectUntouched(): Promise<void> {
      expect(await filesOf(a)).toEqual(filesBefore);
      expect(await readItem(a, item.id)).toEqual(item);
    }

    it('view sees it, edit changes it, neither gets 403, anonymous gets 401', async () => {
      expect(await statusesOf(new Browser(app))).toEqual([401, 401, 401]);
      const staff: SignedInUser = await signInWithRole(app, a.admin, 'Staff');
      expect(await statusesOf(staff.browser)).toEqual([200, 403, 403]);
      await addRole(a.admin, 'No Items', ['masters.uom.view']);
      const outsider = await signInWithRole(app, a.admin, 'No Items');
      expect(await statusesOf(outsider.browser)).toEqual([403, 403, 403]);
      await expectUntouched();
    });

    it("company B gets 404 for A's item and leaves no file behind", async () => {
      expect(await statusesOf(b.admin.browser)).toEqual([404, 404, 404]);
      expect(await filesOf(b)).toEqual([]);
      await expectUntouched();
    });

    it('an unknown item is 404 and leaves no file behind', async () => {
      expect(await statusesOf(a.admin.browser, UNKNOWN_ID)).toEqual([404, 404, 404]);
      await expectUntouched();
    });
  });
});
