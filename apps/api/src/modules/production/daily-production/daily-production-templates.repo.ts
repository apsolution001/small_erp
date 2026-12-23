/**
 * The template query of the Daily Production Entry (contract: `dailyProductionTemplateSchema`).
 * Nothing is stored: a template is the latest usable POSTED entry of each distinct set of items.
 * Filters by `t.companyId` on every table, like `daily-production.repo.ts`.
 */
import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import {
  items,
  productionEntries,
  productionEntryLines,
  warehouses,
} from '../../../db/schema/index.js';

export interface ProductionTemplateRow {
  id: string;
  number: string;
  documentDate: string;
}

const rmWarehouses = alias(warehouses, 'rm_warehouses');
const fgWarehouses = alias(warehouses, 'fg_warehouses');

/**
 * The newest entry of each set of items (section + item; order, duplicates and quantities do not
 * count), newest first. Entries with an inactive item or warehouse are dropped BEFORE the latest is
 * picked, so an older entry with the same items and active warehouses still gives the template.
 */
export function latestProductionTemplates(
  t: TenantTx,
  limit: number,
): Promise<ProductionTemplateRow[]> {
  const sectionItem = sql`${productionEntryLines.kind} || ':' || ${productionEntryLines.itemId}::text`;
  const itemSets = t.tx
    .select({
      documentId: productionEntryLines.documentId,
      itemSet: sql<string[]>`array_agg(distinct ${sectionItem} order by ${sectionItem})`.as(
        'item_set',
      ),
    })
    .from(productionEntryLines)
    .innerJoin(
      items,
      and(eq(items.id, productionEntryLines.itemId), eq(items.companyId, t.companyId)),
    )
    .where(eq(productionEntryLines.companyId, t.companyId))
    .groupBy(productionEntryLines.documentId)
    .having(sql`bool_and(${items.isActive})`)
    .as('item_sets');

  const latest = t.tx
    .selectDistinctOn([itemSets.itemSet], {
      id: productionEntries.id,
      // Never null here: the filter below keeps numbered entries only.
      number: sql<string>`${productionEntries.number}`.as('template_number'),
      documentDate: productionEntries.documentDate,
      postedAt: productionEntries.postedAt,
    })
    .from(productionEntries)
    .innerJoin(itemSets, eq(itemSets.documentId, productionEntries.id))
    .innerJoin(
      rmWarehouses,
      and(
        eq(rmWarehouses.id, productionEntries.rmWarehouseId),
        eq(rmWarehouses.companyId, t.companyId),
        eq(rmWarehouses.isActive, true),
      ),
    )
    .innerJoin(
      fgWarehouses,
      and(
        eq(fgWarehouses.id, productionEntries.fgWarehouseId),
        eq(fgWarehouses.companyId, t.companyId),
        eq(fgWarehouses.isActive, true),
      ),
    )
    .where(
      and(
        eq(productionEntries.companyId, t.companyId),
        eq(productionEntries.status, 'POSTED'),
        isNotNull(productionEntries.number),
      ),
    )
    .orderBy(
      itemSets.itemSet,
      desc(productionEntries.documentDate),
      desc(productionEntries.postedAt),
      desc(productionEntries.id),
    )
    .as('latest');

  return t.tx
    .select({ id: latest.id, number: latest.number, documentDate: latest.documentDate })
    .from(latest)
    .orderBy(desc(latest.documentDate), desc(latest.postedAt), desc(latest.id))
    .limit(limit);
}
