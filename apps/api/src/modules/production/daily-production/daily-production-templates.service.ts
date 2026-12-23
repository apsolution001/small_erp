/**
 * Saved production templates (owner, 2026-12-23): a named set of items to start a new entry from.
 * - items must be active, of the company and of their section's type; the same item and
 *   warehouse count once a section; a line's warehouse may be left open;
 * - the name is unique per company in any case; a clash is a field error on `name`;
 * - a template moves no stock and is not a document: deleting it never touches an entry;
 * - an item or warehouse made inactive later stays in the template; saving the entry reports it.
 */
import { PRODUCTION_TEMPLATES_LIMIT, type ProductionTemplate } from '@erp/shared';
import { createdFields, writeAudit } from '../../../core/audit/audit.js';
import { AppError, fieldErrors } from '../../../core/http/app-error.js';
import { assertActiveReferences } from '../../../core/masters/active-reference.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { isUniqueViolation } from '../../../db/pg-errors.js';
import {
  countTemplates,
  deleteTemplate,
  findTemplates,
  insertTemplate,
  TEMPLATE_NAME_UNIQUE,
  templateLinesOf,
  type TemplateLineRow,
  type TemplateRow,
} from './daily-production-templates.repo.js';
import type { ProductionLineKind } from './daily-production.repo.js';
import {
  assertProductionLines,
  kindOf,
  lineWarehouseChecks,
  SECTION_ORDER,
} from './daily-production.rules.js';

const ENTITY = 'productionTemplate';
const NOT_FOUND = 'This template was not found. It may have been deleted.';

/** Parsed `productionTemplateInputSchema`. */
export interface TemplateBody {
  name: string;
  fgLines: TemplateLine[];
  rmLines: TemplateLine[];
  scrapLines: TemplateLine[];
}
interface TemplateLine {
  itemId: string;
  warehouseId: string | null;
}

function withoutRepeats(lines: readonly TemplateLine[]): TemplateLine[] {
  const key = (line: TemplateLine) => `${line.itemId} ${line.warehouseId ?? ''}`;
  return [...new Map(lines.map((line) => [key(line), line])).values()];
}

function toTemplate(row: TemplateRow, lines: readonly TemplateLineRow[]): ProductionTemplate {
  const of = (kind: ProductionLineKind) =>
    lines
      .filter((line) => line.templateId === row.id && line.kind === kind)
      .map(({ item, warehouse }) => ({ item, warehouse }));
  return { ...row, fgLines: of('FG'), rmLines: of('RM'), scrapLines: of('SCRAP') };
}

async function loadTemplate(t: TenantTx, id: string): Promise<ProductionTemplate> {
  const [row] = await findTemplates(t, id);
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return toTemplate(row, await templateLinesOf(t, [id]));
}

export function listTemplates(ctx: ServiceContext): Promise<{ items: ProductionTemplate[] }> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const rows = await findTemplates(t);
    const lines = await templateLinesOf(
      t,
      rows.map((row) => row.id),
    );
    return { items: rows.map((row) => toTemplate(row, lines)) };
  });
}

export function getTemplate(ctx: ServiceContext, id: string): Promise<ProductionTemplate> {
  return withTenant(ctx.db, ctx.scope.companyId, (t) => loadTemplate(t, id));
}

export async function createTemplate(
  ctx: ServiceContext,
  input: TemplateBody,
): Promise<ProductionTemplate> {
  const { name } = input;
  const chosen = {
    fgLines: withoutRepeats(input.fgLines),
    rmLines: withoutRepeats(input.rmLines),
    scrapLines: withoutRepeats(input.scrapLines),
  };
  try {
    return await withTenant(ctx.db, ctx.scope.companyId, async (t) => {
      if ((await countTemplates(t)) >= PRODUCTION_TEMPLATES_LIMIT) {
        const message = `You already have ${String(PRODUCTION_TEMPLATES_LIMIT)} templates. Delete one you no longer use.`;
        throw fieldErrors([{ path: 'name', code: 'too_many', message }]);
      }
      await assertActiveReferences(lineWarehouseChecks(t, chosen));
      // The entry's own item rules; a template has no quantity, so a whole one stands in.
      const asLines = (list: readonly TemplateLine[]) =>
        list.map(({ itemId }) => ({ itemId, qty: '1' }));
      await assertProductionLines(t, {
        fgLines: asLines(chosen.fgLines),
        rmLines: asLines(chosen.rmLines),
        scrapLines: asLines(chosen.scrapLines),
      });
      const lines = SECTION_ORDER.flatMap((section) =>
        chosen[section].map((line, index) => ({
          kind: kindOf(section),
          lineNo: index + 1,
          ...line,
        })),
      );
      const id = await insertTemplate(t, name, lines, ctx.scope.userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'production.dailyProduction.templateCreate',
        entityType: ENTITY,
        entityId: id,
        changes: createdFields({
          name,
          lines: lines.map((line) => `${line.kind} ${line.warehouseId ?? '-'} ${line.itemId}`),
        }),
      });
      return loadTemplate(t, id);
    });
  } catch (error) {
    if (!isUniqueViolation(error, TEMPLATE_NAME_UNIQUE)) throw error;
    const message = `A template named "${name}" already exists. Use a different name.`;
    throw fieldErrors([{ path: 'name', code: 'duplicate', message }]);
  }
}

export function removeTemplate(ctx: ServiceContext, id: string): Promise<void> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const template = await loadTemplate(t, id);
    await deleteTemplate(t, id);
    await writeAudit(t.tx, ctx.scope, {
      action: 'production.dailyProduction.templateDelete',
      entityType: ENTITY,
      entityId: id,
      changes: { deleted: { name: template.name } },
    });
  });
}
