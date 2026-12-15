import { and, eq, count, sql } from 'drizzle-orm';
import { opportunities } from '../../../db/schema/index.js';
import type { WidgetLoader } from './widget-loader.js';

const OPEN_STAGES = ['NEW', 'PROPOSAL', 'NEGOTIATION'] as const;
const STAGE_LABELS: Record<string, string> = {
  NEW: 'New',
  PROPOSAL: 'Proposal',
  NEGOTIATION: 'Negotiation',
  WON: 'Won',
  LOST: 'Lost',
};

/** Opportunities count and value by stage (open stages only). */
export const pipeline: WidgetLoader<'pipeline'> = async (t) => {
  const rows = await t.tx
    .select({
      stage: opportunities.stage,
      count: count(),
      totalValue: sql<string>`coalesce(sum(${opportunities.expectedValue}), 0)::numeric(15,2)::text`,
    })
    .from(opportunities)
    .where(
      and(
        eq(opportunities.companyId, t.companyId),
        sql`${opportunities.stage} = ANY(${sql.param(OPEN_STAGES)})`,
      ),
    )
    .groupBy(opportunities.stage);

  // Map results, ensuring all stages are present
  const stageMap = new Map(
    rows.map((row) => [row.stage, { count: row.count, value: row.totalValue }]),
  );

  const points = OPEN_STAGES.map((stage) => {
    const data = stageMap.get(stage) ?? { count: 0, value: '0.00' };
    return {
      key: stage,
      label: STAGE_LABELS[stage] ?? stage,
      value: data.value,
    };
  });

  return {
    unit: 'money',
    points,
  };
};
