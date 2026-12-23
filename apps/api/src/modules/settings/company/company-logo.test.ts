/**
 * Company logo API: upload PNG / JPEG / WebP (type from the file's bytes), refuse SVG / GIF / text
 * renamed to .png / too large / no file / extra parts with one field error on `logo`, replace
 * deletes the old file, remove, GET sends the bytes with safe headers, company isolation,
 * permissions and audit rows. Files go to a temporary FILE_STORAGE_DIR that is removed afterwards.
 */
import {
  apiErrorBodySchema,
  AUTH_ROUTES,
  companySettingsSchema,
  sessionResponseSchema,
  type CompanySettings,
} from '@erp/shared';
import { and, eq, like } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { Browser } from '../../../core/auth/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { signInWithRole, signUpAdmin, type SignedInUser } from '../users/test-support.js';
import { fileStoragePlugin } from '../../../core/files/file-storage.js';
import { IMAGE_MAX_BYTES, IMAGE_RULE_MESSAGE } from '../../../core/files/image-type.js';
import { LOGO_FIELD } from './company-logo.storage.js';
import {
  GIF,
  JPEG,
  logoUpload,
  multipartBody,
  PNG,
  SVG,
  WEBP,
  type MultipartPart,
} from './company-logo.test-support.js';

const URL = '/api/settings/company/logo';

/** The session's company logo date (the sidebar's image source). */
async function sessionLogoOf(as: SignedInUser): Promise<string | null> {
  const response = await as.browser.get(`/api${AUTH_ROUTES.session}`);
  expect(response.statusCode, response.body).toBe(200);
  return sessionResponseSchema.parse(response.json()).company.logoUpdatedAt;
}

function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

function upload(as: SignedInUser, body: ReturnType<typeof multipartBody>) {
  return as.browser.request({ method: 'PUT', url: URL, ...body });
}

function remove(as: SignedInUser) {
  return as.browser.request({ method: 'DELETE', url: URL });
}

function expectLogoError(response: LightMyRequestResponse, code: string, message: string): void {
  expect(response.statusCode, response.body).toBe(400);
  const error = errorOf(response);
  expect(error.code).toBe('validation_failed');
  expect(error.details?.fields).toEqual([{ path: 'logo', code, message }]);
}

describe.skipIf(testDatabaseUrl() === null)('Company logo (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let root: string;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    root = await mkdtemp(join(tmpdir(), 'erp-logo-api-'));
    app = await buildTestApp({ env: { FILE_STORAGE_DIR: root }, deps: { db: tdb.handle } });
    // buildApp registers this plugin from FILE_STORAGE_DIR; register it here when it does not
    // (same plugin, same root), so the test always runs against the temporary folder.
    if (!app.hasDecorator('fileStorageDir')) {
      await app.register(fileStoragePlugin, { root });
    }
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
    await rm(root, { recursive: true, force: true });
  });

  function filesOf(companyId: string): Promise<string[]> {
    return readdir(join(root, companyId)).catch(() => []);
  }

  function logoAudits(companyId: string) {
    return tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, companyId), like(auditLog.action, 'masters.company.logo%')))
      .orderBy(auditLog.createdAt);
  }

  async function uploadOk(as: SignedInUser, data: Buffer, filename: string, type: string) {
    const response = await upload(as, logoUpload(data, filename, type));
    expect(response.statusCode, response.body).toBe(200);
    return companySettingsSchema.parse(response.json());
  }

  describe('upload, replace, read and remove', () => {
    let admin: SignedInUser;
    let companyId: string;

    beforeAll(async () => {
      admin = await signUpAdmin(app, 'Logo Co');
      companyId = admin.session.company.id;
    }, DB_HOOK_TIMEOUT_MS);

    it('a new company has no logo: GET is 404 and nothing is on disk', async () => {
      const response = await admin.browser.get(URL);
      expect(response.statusCode).toBe(404);
      expect(errorOf(response).code).toBe('not_found');
      expect(await filesOf(companyId)).toEqual([]);
      expect(await sessionLogoOf(admin)).toBeNull();
    });

    it('uploads a PNG: settings show logoUpdatedAt, the file is stored, GET sends it', async () => {
      const saved = await uploadOk(admin, PNG, 'My Logo.png', 'image/png');
      expect(saved.id).toBe(companyId);
      expect(saved.logoUpdatedAt).not.toBeNull();
      expect(await sessionLogoOf(admin)).toBe(saved.logoUpdatedAt);

      const files = await filesOf(companyId);
      expect(files).toHaveLength(1);
      expect(files[0]).toMatch(/^logo-[0-9a-f]{32}\.png$/);

      const response = await admin.browser.get(URL);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toBe('image/png');
      expect(response.headers['cache-control']).toBe('private, max-age=300');
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.rawPayload.equals(PNG)).toBe(true);

      const [audit] = await logoAudits(companyId);
      expect(audit).toMatchObject({
        action: 'masters.company.logo_upload',
        entityType: 'company',
        entityId: companyId,
        userId: admin.session.user.id,
        outcome: 'success',
      });
      expect(audit?.changes).toEqual({
        logo: { from: null, to: files[0] },
        contentType: 'image/png',
        bytes: PNG.length,
      });
    });

    it('replacing with a JPEG, then a WebP, deletes each previous file', async () => {
      const [pngFile] = await filesOf(companyId);
      const first = companySettingsSchema.parse(
        (await admin.browser.get('/api/settings/company')).json(),
      );

      // The type comes from the bytes, not from the name or Content-Type sent.
      const jpeg = await uploadOk(admin, JPEG, 'photo.png', 'image/png');
      const afterJpeg = await filesOf(companyId);
      expect(afterJpeg).toHaveLength(1);
      expect(afterJpeg[0]).toMatch(/\.jpg$/);
      expect(afterJpeg[0]).not.toBe(pngFile);
      expect(Date.parse(jpeg.logoUpdatedAt ?? '')).toBeGreaterThan(
        Date.parse(first.logoUpdatedAt ?? ''),
      );
      const jpegGet = await admin.browser.get(URL);
      expect(jpegGet.headers['content-type']).toBe('image/jpeg');
      expect(jpegGet.rawPayload.equals(JPEG)).toBe(true);

      await uploadOk(admin, WEBP, 'logo.webp', 'image/webp');
      const afterWebp = await filesOf(companyId);
      expect(afterWebp).toHaveLength(1);
      expect(afterWebp[0]).toMatch(/\.webp$/);
      const webpGet = await admin.browser.get(URL);
      expect(webpGet.headers['content-type']).toBe('image/webp');
      expect(webpGet.rawPayload.equals(WEBP)).toBe(true);

      const audits = await logoAudits(companyId);
      expect(audits.map((row) => row.changes?.logo)).toEqual([
        { from: null, to: pngFile },
        { from: pngFile, to: afterJpeg[0] },
        { from: afterJpeg[0], to: afterWebp[0] },
      ]);
    });

    it('removes the logo: columns cleared, file deleted, audited; removing again is a no-op', async () => {
      const [webpFile] = await filesOf(companyId);
      const response = await remove(admin);
      expect(response.statusCode, response.body).toBe(200);
      const settings: CompanySettings = companySettingsSchema.parse(response.json());
      expect(settings.logoUpdatedAt).toBeNull();
      expect(await sessionLogoOf(admin)).toBeNull();
      expect(await filesOf(companyId)).toEqual([]);
      expect((await admin.browser.get(URL)).statusCode).toBe(404);

      const audits = await logoAudits(companyId);
      expect(audits.at(-1)).toMatchObject({
        action: 'masters.company.logo_remove',
        changes: { logo: { from: webpFile, to: null } },
      });

      const again = await remove(admin);
      expect(again.statusCode, again.body).toBe(200);
      expect(companySettingsSchema.parse(again.json()).logoUpdatedAt).toBeNull();
      expect(await logoAudits(companyId)).toHaveLength(audits.length);
    });
  });

  describe('refused uploads', () => {
    let admin: SignedInUser;
    let companyId: string;

    beforeAll(async () => {
      admin = await signUpAdmin(app, 'Strict Logo Co');
      companyId = admin.session.company.id;
      await uploadOk(admin, PNG, 'logo.png', 'image/png');
    }, DB_HOOK_TIMEOUT_MS);

    async function expectUnchanged(): Promise<void> {
      const files = await filesOf(companyId);
      expect(files).toHaveLength(1);
      expect(files[0]).toMatch(/\.png$/);
      const response = await admin.browser.get(URL);
      expect(response.rawPayload.equals(PNG)).toBe(true);
      expect(await logoAudits(companyId)).toHaveLength(1);
    }

    it('SVG, GIF and text renamed to .png are refused by their bytes', async () => {
      for (const [data, name, type] of [
        [SVG, 'logo.svg', 'image/svg+xml'],
        [SVG, 'logo.png', 'image/png'],
        [GIF, 'logo.gif', 'image/gif'],
        [Buffer.from('hello, I am a text file'), 'notes.png', 'image/png'],
        [Buffer.alloc(0), 'empty.png', 'image/png'],
      ] as const) {
        expectLogoError(
          await upload(admin, logoUpload(data, name, type)),
          'invalid_type',
          IMAGE_RULE_MESSAGE,
        );
      }
      await expectUnchanged();
    });

    it('a file over 1 MB is refused (while streaming and by Content-Length)', async () => {
      const justOver = Buffer.concat([PNG, Buffer.alloc(IMAGE_MAX_BYTES + 1 - PNG.length)]);
      expectLogoError(await upload(admin, logoUpload(justOver)), 'too_large', IMAGE_RULE_MESSAGE);
      const huge = Buffer.concat([PNG, Buffer.alloc(3 * IMAGE_MAX_BYTES)]);
      expectLogoError(await upload(admin, logoUpload(huge)), 'too_large', IMAGE_RULE_MESSAGE);
      await expectUnchanged();
    });

    it('exactly 1 MB is accepted', async () => {
      const exact = Buffer.concat([PNG, Buffer.alloc(IMAGE_MAX_BYTES - PNG.length)]);
      const saved = await uploadOk(admin, exact, 'big.png', 'image/png');
      expect(saved.logoUpdatedAt).not.toBeNull();
      expect((await admin.browser.get(URL)).rawPayload.equals(exact)).toBe(true);
      expect(await filesOf(companyId)).toHaveLength(1);
    });

    it('no file, a wrong field name, a JSON body, two files and an extra text field are refused', async () => {
      const auditCount = (await logoAudits(companyId)).length;
      const filesBefore = await filesOf(companyId);

      const cases: { parts: MultipartPart[]; code: string; message: string }[] = [
        { parts: [], code: 'required', message: LOGO_FIELD.missingMessage },
        {
          parts: [{ name: 'image', filename: 'logo.png', contentType: 'image/png', data: PNG }],
          code: 'required',
          message: LOGO_FIELD.missingMessage,
        },
        {
          parts: [
            { name: 'logo', filename: 'a.png', contentType: 'image/png', data: PNG },
            { name: 'logo', filename: 'b.png', contentType: 'image/png', data: PNG },
          ],
          code: 'too_many_files',
          message: IMAGE_RULE_MESSAGE,
        },
        {
          parts: [
            { name: 'note', data: 'hello' },
            { name: 'logo', filename: 'a.png', contentType: 'image/png', data: PNG },
          ],
          code: 'too_many_files',
          message: IMAGE_RULE_MESSAGE,
        },
      ];
      for (const { parts, code, message } of cases) {
        expectLogoError(await upload(admin, multipartBody(parts)), code, message);
      }

      const json = await admin.browser.request({
        method: 'PUT',
        url: URL,
        payload: { logo: 'iVBORw0KGgo=' },
      });
      expectLogoError(json, 'required', LOGO_FIELD.missingMessage);

      expect(await filesOf(companyId)).toEqual(filesBefore);
      expect(await logoAudits(companyId)).toHaveLength(auditCount);
    });

    it('leaves no temporary upload files behind', async () => {
      const leftovers = (await filesOf(companyId)).filter((name) => name.endsWith('.tmp'));
      expect(leftovers).toEqual([]);
    });
  });

  describe('permissions and isolation', () => {
    let admin: SignedInUser;

    beforeAll(async () => {
      admin = await signUpAdmin(app, 'Guarded Logo Co');
      await uploadOk(admin, PNG, 'logo.png', 'image/png');
    }, DB_HOOK_TIMEOUT_MS);

    it('anonymous gets 401 on every logo route', async () => {
      const anonymous = new Browser(app);
      expect((await anonymous.get(URL)).statusCode).toBe(401);
      const put = await anonymous.request({ method: 'PUT', url: URL, ...logoUpload(JPEG) });
      expect(put.statusCode).toBe(401);
      expect((await anonymous.request({ method: 'DELETE', url: URL })).statusCode).toBe(401);
    });

    it('Staff sees the logo but may not upload or remove it (denials audited)', async () => {
      const staff = await signInWithRole(app, admin, 'Staff');
      const get = await staff.browser.get(URL);
      expect(get.statusCode).toBe(200);
      expect(get.rawPayload.equals(PNG)).toBe(true);

      expect((await upload(staff, logoUpload(JPEG, 'x.jpg', 'image/jpeg'))).statusCode).toBe(403);
      expect((await remove(staff)).statusCode).toBe(403);
      expect((await admin.browser.get(URL)).rawPayload.equals(PNG)).toBe(true);

      const denied = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.userId, staff.id),
            eq(auditLog.action, 'masters.company.edit'),
            eq(auditLog.outcome, 'denied'),
          ),
        );
      expect(denied).toHaveLength(2);
    });

    it('Manager may upload and remove', async () => {
      const manager = await signInWithRole(app, admin, 'Manager');
      expect((await upload(manager, logoUpload(JPEG, 'x.jpg', 'image/jpeg'))).statusCode).toBe(200);
      expect((await remove(manager)).statusCode).toBe(200);
      await uploadOk(admin, PNG, 'logo.png', 'image/png');
    });

    it('company B never gets A’s logo: 404 until it uploads its own, then only its own', async () => {
      const b = await signUpAdmin(app, 'Other Logo Co');
      const aId = admin.session.company.id;
      const bId = b.session.company.id;

      expect((await b.browser.get(URL)).statusCode).toBe(404);
      // B removing "a logo" does not touch A's.
      expect((await remove(b)).statusCode).toBe(200);
      expect(await filesOf(aId)).toHaveLength(1);

      await uploadOk(b, WEBP, 'b.webp', 'image/webp');
      expect(await filesOf(bId)).toHaveLength(1);
      expect((await b.browser.get(URL)).rawPayload.equals(WEBP)).toBe(true);
      expect((await admin.browser.get(URL)).rawPayload.equals(PNG)).toBe(true);

      // A query string cannot pick another company.
      const sneaky = await b.browser.get(`${URL}?companyId=${aId}`);
      expect(sneaky.rawPayload.equals(WEBP)).toBe(true);
    });
  });
});
