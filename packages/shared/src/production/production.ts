/**
 * Production contract: Daily Production Entry, the ONLY production feature of Small ERP
 * (`daily-production-entry` skill; no BOM, work order or job card). Owner decisions 2026-12-09:
 * one entry holds one or many finished goods; raw material comes OUT of the chosen RM warehouse;
 * finished goods and scrap go IN to the chosen FG warehouse; negative stock is blocked; quantity
 * only. Life cycle in `core/documents.ts` (DRAFT → POSTED → CANCELLED), number `PRD-MMYY-NNNN`.
 *
 * Each line section only takes items of its own type (the fixed item type list RM / FG / SCRAP):
 * `fgLines` FG items, `rmLines` RM items, `scrapLines` SCRAP items. At least one FG line and one RM
 * line; scrap is optional. "Copy to New" is a screen action: a new draft is created with the same
 * items and warehouses and empty quantities (`POST` below), the original never changes.
 * Bins: a line's `binId` is a bin of its section's warehouse, required when that warehouse uses
 * bins (checked by the API).
 *
 * Routes under `/api/production/daily-production`: list, get, POST draft, PATCH draft, DELETE
 * draft, `POST /:id/post`, `POST /:id/cancel`, export.
 */
import { z } from 'zod';
import {
  codeNameRefSchema,
  documentItemRefSchema,
  documentListQuerySchema,
  documentMetaSchema,
  documentNotesSchema,
  documentStatusSchema,
  MAX_DOCUMENT_LINES,
  binQtyLineInputSchema,
  binRefSchema,
  requiredDateSchema,
} from '../core/documents.js';
import { listResponseSchema } from '../core/list.js';

/** The three line sections, each tied to the item type it accepts (owner: item type is fixed). */
export const PRODUCTION_SECTIONS = {
  fgLines: { itemType: 'FG', label: 'Finished goods' },
  rmLines: { itemType: 'RM', label: 'Raw material used' },
  scrapLines: { itemType: 'SCRAP', label: 'Scrap generated' },
} as const;
export type ProductionSection = keyof typeof PRODUCTION_SECTIONS;

function sectionLines(emptyMessage: string | null) {
  const lines = z
    .array(binQtyLineInputSchema)
    .max(MAX_DOCUMENT_LINES, `Use at most ${String(MAX_DOCUMENT_LINES)} lines.`);
  return emptyMessage === null ? lines.prefault([]) : lines.min(1, emptyMessage);
}

export const dailyProductionInputSchema = z.object({
  documentDate: requiredDateSchema,
  /** From the Shift master; optional (skill: "shift (optional)"). */
  shiftId: z.uuid('Choose a shift from the list.').nullable().prefault(null),
  rmWarehouseId: z.uuid('Choose the raw material warehouse.'),
  fgWarehouseId: z.uuid('Choose the finished goods warehouse.'),
  notes: documentNotesSchema,
  fgLines: sectionLines('Add at least one finished good.'),
  rmLines: sectionLines('Add at least one raw material.'),
  scrapLines: sectionLines(null),
});
export type DailyProductionInput = z.input<typeof dailyProductionInputSchema>;

const productionLineSchema = z.object({
  id: z.uuid(),
  lineNo: z.int(),
  item: documentItemRefSchema,
  /** In the section's warehouse (RM → RM warehouse, FG / scrap → FG warehouse); null without bins. */
  bin: binRefSchema,
  /** `numeric(15,3)` text (`"12.500"`). */
  qty: z.string(),
});
export type DailyProductionLine = z.infer<typeof productionLineSchema>;

const productionHeaderSchema = documentMetaSchema.extend({
  status: documentStatusSchema,
  shift: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  rmWarehouse: codeNameRefSchema,
  fgWarehouse: codeNameRefSchema,
});

export const dailyProductionSchema = productionHeaderSchema.extend({
  fgLines: z.array(productionLineSchema),
  rmLines: z.array(productionLineSchema),
  scrapLines: z.array(productionLineSchema),
});
export type DailyProduction = z.infer<typeof dailyProductionSchema>;

/** A list row: the header plus what was made (skill: list shows FG items and quantities). */
export const dailyProductionRowSchema = productionHeaderSchema.extend({
  finishedGoods: z.array(z.object({ item: documentItemRefSchema, qty: z.string() })),
});
export type DailyProductionRow = z.infer<typeof dailyProductionRowSchema>;

/** Skill: filter by date and item. `itemId` matches an entry with that item on any of its lines. */
export const dailyProductionListQuerySchema = documentListQuerySchema([
  'number',
  'documentDate',
]).extend({
  status: documentStatusSchema.optional(),
  itemId: z.uuid().optional(),
});
export const dailyProductionListResponseSchema = listResponseSchema(dailyProductionRowSchema);

/** Most templates a company can keep. */
export const PRODUCTION_TEMPLATES_LIMIT = 500;

const templateItems = (emptyMessage: string | null) => {
  const ids = z
    .array(z.uuid('Choose an item from the list.'))
    .max(MAX_DOCUMENT_LINES, `Use at most ${String(MAX_DOCUMENT_LINES)} items.`);
  return emptyMessage === null ? ids.prefault([]) : ids.min(1, emptyMessage);
};

/**
 * Saved templates (`/api/production/daily-production/templates`, owner 2026-12-23): the user names a
 * set of finished goods, raw materials and scrap items while entering a production, and later starts
 * a new entry from it and types only the quantities. Quantities, bins, date and shift are never
 * stored; the two warehouses are kept when they were chosen. The name is unique per company, any case.
 */
export const productionTemplateInputSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(100, 'Name is too long.'),
  rmWarehouseId: z.uuid().nullable().prefault(null),
  fgWarehouseId: z.uuid().nullable().prefault(null),
  fgLines: templateItems('Choose at least one finished good first.'),
  rmLines: templateItems('Choose at least one raw material first.'),
  scrapLines: templateItems(null),
});
export type ProductionTemplateInput = z.input<typeof productionTemplateInputSchema>;

export const productionTemplateSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  rmWarehouse: codeNameRefSchema.nullable(),
  fgWarehouse: codeNameRefSchema.nullable(),
  fgLines: z.array(documentItemRefSchema),
  rmLines: z.array(documentItemRefSchema),
  scrapLines: z.array(documentItemRefSchema),
});
export type ProductionTemplate = z.infer<typeof productionTemplateSchema>;

export const productionTemplatesResponseSchema = z.object({
  items: z.array(productionTemplateSchema).max(PRODUCTION_TEMPLATES_LIMIT),
});
