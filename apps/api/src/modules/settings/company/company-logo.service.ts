/**
 * Company logo rules (TECH-STACK "File storage", multi-tenant-rules skill "Files"):
 * - the company is ALWAYS the session's company;
 * - upload: the file is written to disk FIRST (temporary name, then rename), then the company row
 *   and its audit row (`masters.company.logo_upload`) are saved in ONE tenant transaction. Only
 *   after the commit is the previous file deleted, so the database never points at a missing file.
 *   If the transaction fails, the new file is deleted again;
 * - remove: the columns are cleared with an audit row (`masters.company.logo_remove`) in one
 *   transaction, then the file is deleted. No logo: nothing to do, no audit row;
 * - a file that cannot be deleted after the commit is only logged: it is unreachable (no row points
 *   at it) and the user's change is already saved;
 * - concurrent changes of one company's logo are serialized by the company row lock.
 */
import type { CompanySettings } from '@erp/shared';
import type { FastifyBaseLogger } from 'fastify';
import { writeAudit } from '../../../core/audit/audit.js';
import { AppError } from '../../../core/http/app-error.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import type { LogoImageType } from './company-logo.image.js';
import {
  deleteLogoFile,
  readLogoFile,
  writeLogoFile,
  type StoredLogo,
} from './company-logo.storage.js';
import { findCompany, findCompanyLogo, findPrefixes, setCompanyLogo } from './company.repo.js';
import { toCompanySettings } from './company.service.js';

const ENTITY = 'company';

/** Where logo files live and where to report a file that could not be cleaned up. */
export interface LogoFiles {
  /** Absolute file storage root (`app.fileStorageDir`). */
  root: string;
  log: FastifyBaseLogger;
}

async function lockedLogoOf(t: TenantTx): Promise<string | null> {
  const row = await findCompanyLogo(t, { forUpdate: true });
  // The session guarantees the company exists; a missing row means it was removed meanwhile.
  if (!row) throw new AppError('not_found', 'Your company was not found.');
  return row.logoFileName;
}

/** Deletes a file no row points at any more; failures are logged, never thrown. */
async function discardFile(files: LogoFiles, companyId: string, fileName: string): Promise<void> {
  try {
    await deleteLogoFile(files.root, companyId, fileName);
  } catch (error) {
    files.log.error({ err: error, companyId, fileName }, 'company logo: could not delete a file');
  }
}

/** Stores `bytes` (already checked to be `type`) as the company's logo. */
export async function uploadCompanyLogo(
  ctx: ServiceContext,
  files: LogoFiles,
  bytes: Uint8Array,
  type: LogoImageType,
): Promise<CompanySettings> {
  const { companyId } = ctx.scope;
  const fileName = await writeLogoFile(files.root, companyId, bytes, type.extension);

  let result: { settings: CompanySettings; previous: string | null };
  try {
    result = await withTenant(ctx.db, companyId, async (t) => {
      const previous = await lockedLogoOf(t);
      const company = await setCompanyLogo(t, fileName);
      await writeAudit(t.tx, ctx.scope, {
        action: 'masters.company.logo_upload',
        entityType: ENTITY,
        entityId: company.id,
        changes: {
          logo: { from: previous, to: fileName },
          contentType: type.contentType,
          bytes: bytes.length,
        },
      });
      return { settings: toCompanySettings(company, await findPrefixes(t)), previous };
    });
  } catch (error) {
    await discardFile(files, companyId, fileName);
    throw error;
  }

  if (result.previous !== null && result.previous !== fileName) {
    await discardFile(files, companyId, result.previous);
  }
  return result.settings;
}

/** Removes the company's logo (no logo: unchanged, no audit row). */
export async function removeCompanyLogo(
  ctx: ServiceContext,
  files: LogoFiles,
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

  if (result.previous !== null) await discardFile(files, companyId, result.previous);
  return result.settings;
}

/** The session company's logo file, or null (no logo, or its file is missing on disk). */
export async function getCompanyLogo(
  ctx: ServiceContext,
  files: LogoFiles,
): Promise<StoredLogo | null> {
  const { companyId } = ctx.scope;
  const row = await withTenant(ctx.db, companyId, (t) => findCompanyLogo(t));
  const fileName = row?.logoFileName ?? null;
  if (fileName === null) return null;
  const stored = await readLogoFile(files.root, companyId, fileName);
  if (stored === null) {
    // The row points at a file that is gone (restored database without the files folder).
    files.log.warn({ companyId, fileName }, 'company logo: file missing on disk');
  }
  return stored;
}
