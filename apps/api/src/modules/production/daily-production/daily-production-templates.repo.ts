/**
 * Saved production templates (contract: `productionTemplateSchema`). Every query filters by
 * `t.companyId`, like `daily-production.repo.ts`; RLS is the second safety net.
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import {
  items,
  productionTemplateLines,
  productionTemplates,
  uoms,
  warehouses,
} from '../../../db/schema/index.js';
import type { ProductionLineKind } from './daily-production.repo.js';

/** The unique index behind "name already used in this company" (any case). */
export const TEMPLATE_NAME_UNIQUE = 'production_templates_company_name_uq';

export interface TemplateLineValues {
  kind: ProductionLineKind;
  lineNo: number;
  itemId: string;
  warehouseId: string | null;
}

/** The company's templates by name, or only the one with `id`. */
export function findTemplates(t: TenantTx, id?: string) {
  return t.tx
    .select({
      id: productionTemplates.id,
      name: productionTemplates.name,
    })
    .from(productionTemplates)
    .where(
      and(
        eq(productionTemplates.companyId, t.companyId),
        id === undefined ? undefined : eq(productionTemplates.id, id),
      ),
    )
    .orderBy(asc(sql`lower(${productionTemplates.name})`), asc(productionTemplates.id));
}
export type TemplateRow = Awaited<ReturnType<typeof findTemplates>>[number];

/** The items of the given templates, in line order. */
export async function templateLinesOf(t: TenantTx, templateIds: readonly string[]) {
  if (templateIds.length === 0) return [];
  return t.tx
    .select({
      templateId: productionTemplateLines.templateId,
      kind: productionTemplateLines.kind,
      item: {
        id: items.id,
        code: items.code,
        name: items.name,
        uomCode: uoms.code,
        uomDecimals: uoms.decimals,
      },
      warehouse: { id: warehouses.id, code: warehouses.code, name: warehouses.name },
    })
    .from(productionTemplateLines)
    .innerJoin(
      items,
      and(eq(items.id, productionTemplateLines.itemId), eq(items.companyId, t.companyId)),
    )
    .innerJoin(uoms, and(eq(uoms.id, items.uomId), eq(uoms.companyId, t.companyId)))
    .leftJoin(
      warehouses,
      and(
        eq(warehouses.id, productionTemplateLines.warehouseId),
        eq(warehouses.companyId, t.companyId),
      ),
    )
    .where(
      and(
        eq(productionTemplateLines.companyId, t.companyId),
        inArray(productionTemplateLines.templateId, [...templateIds]),
      ),
    )
    .orderBy(asc(productionTemplateLines.lineNo), asc(productionTemplateLines.id));
}
export type TemplateLineRow = Awaited<ReturnType<typeof templateLinesOf>>[number];

export function countTemplates(t: TenantTx): Promise<number> {
  return t.tx.$count(productionTemplates, eq(productionTemplates.companyId, t.companyId));
}

export async function insertTemplate(
  t: TenantTx,
  name: string,
  lines: readonly TemplateLineValues[],
  userId: string,
): Promise<string> {
  const [row] = await t.tx
    .insert(productionTemplates)
    .values({ name, companyId: t.companyId, createdBy: userId })
    .returning({ id: productionTemplates.id });
  if (!row) throw new Error('Production template insert returned no row');
  await t.tx
    .insert(productionTemplateLines)
    .values(lines.map((line) => ({ ...line, companyId: t.companyId, templateId: row.id })));
  return row.id;
}

/** Deletes the template (its lines cascade). */
export async function deleteTemplate(t: TenantTx, id: string): Promise<void> {
  await t.tx
    .delete(productionTemplates)
    .where(and(eq(productionTemplates.companyId, t.companyId), eq(productionTemplates.id, id)));
}
