/**
 * Company settings rules (contract `masters/company.ts`, document-numbering skill):
 * - the company is ALWAYS the session's company; there is no id in the request;
 * - details and all document prefixes are saved in ONE tenant transaction with ONE audit row
 *   (`masters.company.update`) holding every changed field as `{ from, to }`; prefix changes are
 *   under `documentPrefixes.<type>`. Nothing changed: no write, no audit row;
 * - a GSTIN given together with a state must start with that state's GST code (field error on
 *   `gstin`);
 * - duplicate prefixes are refused by the shared schema; a clash that still reaches the database
 *   (a concurrent writer) becomes a field error on that document type;
 * - changing a prefix affects new numbers only; existing documents keep theirs.
 */
import {
  DOCUMENT_TYPES,
  INDIAN_STATES,
  type CompanySettings,
  type companySettingsInputSchema,
  type DocumentType,
} from '@erp/shared';
import type { z } from 'zod';
import { changedFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError, fieldErrors } from '../../../core/http/app-error.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { isUniqueViolation } from '../../../db/pg-errors.js';
import {
  deletePrefixes,
  DOCUMENT_PREFIX_UNIQUE,
  findCompany,
  findPrefixes,
  insertPrefix,
  updateCompany,
  type CompanyDetails,
  type CompanyRow,
  type PrefixRow,
} from './company.repo.js';

const ENTITY = 'company';
const DOCUMENT_TYPE_KEYS = Object.keys(DOCUMENT_TYPES) as DocumentType[];

/** Parsed PATCH body (shared `companySettingsInputSchema` output). */
export type CompanySettingsValues = z.output<typeof companySettingsInputSchema>;

type PrefixMap = Record<DocumentType, string>;

function isDocumentType(value: string): value is DocumentType {
  return Object.hasOwn(DOCUMENT_TYPES, value);
}

function prefixMapOf(rows: readonly PrefixRow[]): Partial<PrefixMap> {
  const map: Partial<PrefixMap> = {};
  for (const row of rows) {
    // A type no longer in the registry is kept in the database but never shown.
    if (isDocumentType(row.documentType)) map[row.documentType] = row.prefix;
  }
  return map;
}

/**
 * The contract answer. Every company has a row per document type (sign-up, backfill in migration
 * 0006, and every save writes all of them); a gap is a data fault, reported loudly, never filled
 * with a guessed prefix.
 */
export function toCompanySettings(
  company: CompanyRow,
  rows: readonly PrefixRow[],
): CompanySettings {
  const found = prefixMapOf(rows);
  const missing = DOCUMENT_TYPE_KEYS.filter((type) => found[type] === undefined);
  if (missing.length > 0) {
    throw new Error(`Company ${company.id} has no document prefix for: ${missing.join(', ')}`);
  }
  return {
    id: company.id,
    name: company.name,
    gstin: company.gstin,
    pan: company.pan,
    tan: company.tan,
    address: company.address,
    city: company.city,
    stateCode: company.stateCode,
    pincode: company.pincode,
    phone: company.phone,
    email: company.email,
    documentPrefixes: found as PrefixMap,
    logoUpdatedAt: company.logoUpdatedAt?.toISOString() ?? null,
    updatedAt: company.updatedAt.toISOString(),
  };
}

function detailsOf(input: CompanySettingsValues): CompanyDetails {
  return {
    name: input.name,
    gstin: input.gstin,
    pan: input.pan,
    tan: input.tan,
    address: input.address,
    city: input.city,
    stateCode: input.stateCode,
    pincode: input.pincode,
    phone: input.phone,
    email: input.email,
  };
}

/** GSTIN's first two digits are the GST state code; with a state chosen they must agree. */
function assertGstinMatchesState(input: CompanySettingsValues): void {
  const { gstin, stateCode } = input;
  if (gstin === null || stateCode === null) return;
  const gstinState = gstin.slice(0, 2);
  if (gstinState === stateCode) return;
  const stateName = INDIAN_STATES[stateCode];
  throw fieldErrors([
    {
      path: 'gstin',
      code: 'state_mismatch',
      message: `GSTIN ${gstin} starts with ${gstinState}, but the state ${stateName} has code ${stateCode}. Check the GSTIN or the state.`,
    },
  ]);
}

function prefixClash(type: DocumentType, prefix: string): AppError {
  return fieldErrors([
    {
      path: `documentPrefixes.${type}`,
      code: 'duplicate',
      message: `${prefix} is already used for another document type. Use a different prefix.`,
    },
  ]);
}

async function loadCompany(t: TenantTx, options: { forUpdate?: boolean } = {}) {
  const company = await findCompany(t, options);
  // The session guarantees the company exists; a missing row means it was removed meanwhile.
  if (!company) throw new AppError('not_found', 'Your company was not found.');
  return company;
}

/**
 * Rewrites the prefixes of `changed` types: delete, then insert one by one (keeping each row's id
 * and created time), so swaps between types work and a clash names its document type.
 */
async function writePrefixes(
  t: TenantTx,
  rows: readonly PrefixRow[],
  changed: readonly DocumentType[],
  input: PrefixMap,
  userId: string,
): Promise<void> {
  const byType = new Map(rows.map((row) => [row.documentType, row]));
  await deletePrefixes(
    t,
    changed.filter((type) => byType.has(type)),
  );
  for (const documentType of changed) {
    const previous = byType.get(documentType);
    const prefix = input[documentType];
    try {
      await insertPrefix(
        t,
        { documentType, prefix, id: previous?.id, createdAt: previous?.createdAt },
        userId,
      );
    } catch (error) {
      if (isUniqueViolation(error, DOCUMENT_PREFIX_UNIQUE)) throw prefixClash(documentType, prefix);
      throw error;
    }
  }
}

export function getCompanySettings(ctx: ServiceContext): Promise<CompanySettings> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const company = await loadCompany(t);
    return toCompanySettings(company, await findPrefixes(t));
  });
}

export function updateCompanySettings(
  ctx: ServiceContext,
  input: CompanySettingsValues,
): Promise<CompanySettings> {
  assertGstinMatchesState(input);
  const details = detailsOf(input);
  const prefixes = input.documentPrefixes;

  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    // The company row lock serializes concurrent saves of this company's settings.
    const before = await loadCompany(t, { forUpdate: true });
    const rows = await findPrefixes(t);
    const current = prefixMapOf(rows);

    const detailChanges = changedFields(before, details);
    const prefixChanges: Record<string, { from: string | null; to: string }> = {};
    const changedTypes: DocumentType[] = [];
    for (const type of DOCUMENT_TYPE_KEYS) {
      const from = current[type];
      if (from === prefixes[type]) continue;
      changedTypes.push(type);
      prefixChanges[type] = { from: from ?? null, to: prefixes[type] };
    }
    if (!detailChanges && changedTypes.length === 0) return toCompanySettings(before, rows);

    // Always written when anything changed, so `updatedAt` reflects prefix-only saves too.
    const company = await updateCompany(t, details);
    await writePrefixes(t, rows, changedTypes, prefixes, ctx.scope.userId);
    await writeAudit(t.tx, ctx.scope, {
      action: 'masters.company.update',
      entityType: ENTITY,
      entityId: company.id,
      changes: {
        ...detailChanges,
        ...(changedTypes.length > 0 ? { documentPrefixes: prefixChanges } : {}),
      },
    });
    return toCompanySettings(company, await findPrefixes(t));
  });
}
