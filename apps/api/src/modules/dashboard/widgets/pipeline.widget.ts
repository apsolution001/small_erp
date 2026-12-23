/**
 * Pipeline widget (screen `crm.lead`; owner 2026-12-23: leads and opportunities are one record):
 * the expected value of the company's leads in each OPEN stage, in pipeline order. Won and Lost
 * leads are closed, so they are never counted. An inactive OPEN stage is shown only while leads
 * are still in it. `key` is the stage id (stable across renames), `label` its current name.
 */
import { and, asc, eq, sql } from 'drizzle-orm';
import { leads, leadStages } from '../../../db/schema/index.js';
import type { WidgetLoader } from './widget-loader.js';

/** The chart contract's point limit (`chartWidgetDataSchema`). */
const MAX_POINTS = 60;

export const pipeline: WidgetLoader<'pipeline'> = async (t) => {
  const rows = await t.tx
    .select({
      id: leadStages.id,
      name: leadStages.name,
      isActive: leadStages.isActive,
      leadCount: sql<number>`count(${leads.id})::int`,
      totalValue: sql<string>`coalesce(sum(${leads.expectedValue}), 0)::numeric(15,2)::text`,
    })
    .from(leadStages)
    .leftJoin(leads, and(eq(leads.stageId, leadStages.id), eq(leads.companyId, t.companyId)))
    .where(and(eq(leadStages.companyId, t.companyId), eq(leadStages.kind, 'OPEN')))
    .groupBy(leadStages.id)
    .orderBy(asc(leadStages.sortOrder), asc(leadStages.id));

  const points = rows
    .filter((row) => row.isActive || row.leadCount > 0)
    .slice(0, MAX_POINTS)
    .map((row) => ({ key: row.id, label: row.name, value: row.totalValue }));

  return { unit: 'money', points };
};
