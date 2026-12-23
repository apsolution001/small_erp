/**
 * Company logo rules (TECH-STACK "File storage", multi-tenant-rules skill "Files"):
 * - the company is ALWAYS the session's company;
 * - upload: the file is written to disk FIRST, then the company row and its audit row
 *   (`masters.company.logo_upload`) are saved in ONE tenant transaction, and only after the commit
 *   is the previous file deleted (`imageStore().replace`);
 * - remove: the columns are cleared with an audit row (`masters.company.logo_remove`) in one
 *   transaction, then the file is deleted. No logo: nothing to do, no audit row;
 * - a file that cannot be deleted after the commit is only logged: it is unreachable (no row points
 *   at it) and the user's change is already saved;
 * - concurrent changes of one company's logo are serialized by the company row lock.
 */
import type { CompanySettings } from '@erp/shared';
import { writeAudit } from '../../../core/audit/audit.js';
import type { FileStorage } from '../../../core/files/file-storage.js';
import type { StoredImage, UploadedImage } from '../../../core/files/image-store.js';
import { AppError } from '../../../core/http/app-error.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { logoStore } from './company-logo.storage.js';
import { findCompany, findCompanyLogo, findPrefixes, setCompanyLogo } from './company.repo.js';
import { toCompanySettings } from './company.service.js';

const ENTITY = 'company';

async function lockedLogoOf(t: TenantTx): Promise<string | null> {
  const row = await findCompanyLogo(t, { forUpdate: true });
  // The session guarantees the company exists; a missing row means it was removed meanwhile.
  if (!row) throw new AppError('not_found', 'Your company was not found.');
  return row.logoFileName;
}

/** Stores an uploaded image as the company's logo. */
export function uploadCompanyLogo(
  ctx: ServiceContext,
  files: FileStorage,
  image: UploadedImage,
): Promise<CompanySettings> {
  const { companyId } = ctx.scope;
  return logoStore.replace(files, companyId, image, (fileName) =>
    withTenant(ctx.db, companyId, async (t) => {
      const previous = await lockedLogoOf(t);
      const company = await setCompanyLogo(t, fileName);
      await writeAudit(t.tx, ctx.scope, {
        action: 'masters.company.logo_upload',
        entityType: ENTITY,
        entityId: company.id,
        changes: {
          logo: { from: previous, to: fileName },
          contentType: image.type.contentType,
          bytes: image.bytes.length,
        },
      });
      return { result: toCompanySettings(company, await findPrefixes(t)), previous };
    }),
  );
}

/** Removes the company's logo (no logo: unchanged, no audit row). */
export async function removeCompanyLogo(
  ctx: ServiceContext,
  files: FileStorage,
): Promise<CompanySettings> {
  const { companyId } = ctx.scope;
  const result = await withTenant(ctx.db, companyId, async (t) => {
    const previous = await lockedLogoOf(t);
    if (previous === null) {
      const company = await findCompany(t);
      if (!company) throw new AppError('not_found', 'Your company was not found.');
      return { settings: toCompanySettings(company, await findPrefixes(t)), previous };
    }
    const company = await setCompanyLogo(t, null);
    await writeAudit(t.tx, ctx.scope, {
      action: 'masters.company.logo_remove',
      entityType: ENTITY,
      entityId: company.id,
      changes: { logo: { from: previous, to: null } },
    });
    return { settings: toCompanySettings(company, await findPrefixes(t)), previous };
  });

  if (result.previous !== null) await logoStore.discard(files, companyId, result.previous);
  return result.settings;
}

/** The session company's logo file, or null (no logo, or its file is missing on disk). */
export async function getCompanyLogo(
  ctx: ServiceContext,
  files: FileStorage,
): Promise<StoredImage | null> {
  const { companyId } = ctx.scope;
  const row = await withTenant(ctx.db, companyId, (t) => findCompanyLogo(t));
  const fileName = row?.logoFileName ?? null;
  return fileName === null ? null : logoStore.load(files, companyId, fileName);
}
