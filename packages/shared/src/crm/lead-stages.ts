/**
 * Lead stages (owner, 2026-12-23: leads and opportunities are ONE record, Odoo style, and each
 * company edits its own pipeline stages in Company settings → CRM). This is an owner-approved
 * exception to "fixed lists live in the backend": the stage NAMES and ORDER belong to the company,
 * but every stage has a fixed KIND the system relies on:
 * - OPEN: the working stages (New, Contacted, Proposal …). Add, rename, reorder, deactivate.
 * - WON / LOST: exactly one each per company, always last, always active; rename only.
 *
 * Every company starts with `DEFAULT_LEAD_STAGES`. A new lead without a stage gets the first
 * active OPEN stage. An inactive stage keeps its leads but cannot be chosen again. At least one
 * OPEN stage stays active.
 *
 * At most one OPEN stage per company is the QUOTATION STAGE (owner, 2026-12-23): creating a
 * quotation for a lead moves the lead there, forward only. It is a mark on the stage, not its
 * name, so a renamed stage still works. No marked stage, or an inactive one: leads do not move.
 */
import { z } from 'zod';

export const LEAD_STAGE_KINDS = {
  OPEN: 'Open',
  WON: 'Won',
  LOST: 'Lost',
} as const;
export const leadStageKindSchema = z.enum(['OPEN', 'WON', 'LOST']);
export type LeadStageKind = z.infer<typeof leadStageKindSchema>;

/** The stages every company starts with, in order. */
export const DEFAULT_LEAD_STAGES: readonly {
  name: string;
  kind: LeadStageKind;
  isQuotationStage?: true;
}[] = [
  { name: 'New', kind: 'OPEN' },
  { name: 'Contacted', kind: 'OPEN' },
  { name: 'Qualified', kind: 'OPEN' },
  { name: 'Proposal', kind: 'OPEN', isQuotationStage: true },
  { name: 'Negotiation', kind: 'OPEN' },
  { name: 'Won', kind: 'WON' },
  { name: 'Lost', kind: 'LOST' },
];

const stageName = z.string().trim().min(1, 'Enter the stage name.').max(50, 'Too long.');

/** `POST /api/crm/lead-stages` (a new OPEN stage, added before Won) and `PATCH /:id` (rename). */
export const leadStageInputSchema = z.object({ name: stageName });
export type LeadStageInput = z.input<typeof leadStageInputSchema>;

/** `PUT /api/crm/lead-stages/order`: every OPEN stage id in the new order (Won, Lost stay last). */
export const leadStageOrderInputSchema = z.object({
  ids: z.array(z.uuid()).min(1, 'Keep at least one stage.'),
});
export type LeadStageOrderInput = z.input<typeof leadStageOrderInputSchema>;

/**
 * `PUT /api/crm/lead-stages/quotation-stage`: the OPEN, active stage a lead moves to when a
 * quotation is created for it; null = do not move leads. Answers the whole pipeline.
 */
export const leadQuotationStageInputSchema = z.object({ stageId: z.uuid().nullable() });
export type LeadQuotationStageInput = z.input<typeof leadQuotationStageInputSchema>;

/** A stage as lists, dropdowns, the lead and the board show it. */
export const leadStageRefSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  kind: leadStageKindSchema,
});
export type LeadStageRef = z.infer<typeof leadStageRefSchema>;

export const leadStageSchema = leadStageRefSchema.extend({
  sortOrder: z.number().int(),
  isActive: z.boolean(),
  /** Leads move here when a quotation is created for them (at most one stage). */
  isQuotationStage: z.boolean(),
  /** Leads currently in this stage (shown before deactivating). */
  leadCount: z.number().int(),
});
export type LeadStage = z.infer<typeof leadStageSchema>;

/** `GET /api/crm/lead-stages`: every stage of the company in pipeline order (OPEN…, WON, LOST). */
export const leadStageListResponseSchema = z.object({ items: z.array(leadStageSchema) });
export type LeadStageListResponse = z.infer<typeof leadStageListResponseSchema>;
