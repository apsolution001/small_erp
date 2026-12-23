/**
 * Daily production form values ⇄ API input, Copy to New, and where server messages go. Pure,
 * unit-tested.
 *
 * The form holds what the user typed; the backend validates everything (`dailyProductionInputSchema`
 * and the section item types). Lines live in three arrays, one per section (`fgLines`, `rmLines`,
 * `scrapLines`), so a server path like `rmLines.0.qty` lands under that cell (`rmLines[0].qty`).
 */
import {
  PRODUCTION_SECTIONS,
  validationDetailsSchema,
  type DailyProduction,
  type DailyProductionInput,
  type ProductionSection,
  type ProductionTemplate,
  type ProductionTemplateInput,
} from '@erp/shared';
import { emptyBinQtyLine, type BinQtyLineValues } from '@/components/document/document-lines';
import { ApiError, isApiError } from '@/core/api/api-error';
import { serverFormErrors, toFieldName, type ServerFormErrors } from '@/core/forms/server-errors';
import { binIdOrNull } from '@/modules/inventory/bin/bin.api';

/** A line with its own warehouse (`''` = not chosen yet) and the bin in it. */
export interface ProductionLineValues extends BinQtyLineValues {
  warehouseId: string;
}

export function emptyProductionLine(warehouseId: string | null): ProductionLineValues {
  return { ...emptyBinQtyLine(), warehouseId: warehouseId ?? '' };
}

export interface DailyProductionFormValues {
  documentDate: string;
  /** `''` = none. */
  shiftId: string;
  /** Shown as "Remarks". */
  notes: string;
  fgLines: ProductionLineValues[];
  rmLines: ProductionLineValues[];
  scrapLines: ProductionLineValues[];
}

/** The sections in screen order. */
export const SECTIONS = Object.keys(PRODUCTION_SECTIONS) as ProductionSection[];

/** Header fields (server error targets); lines are mapped by `dailyProductionFormErrors`. */
export const DAILY_PRODUCTION_HEADER_FIELDS = ['documentDate', 'shiftId', 'notes'] as const;

/** Line fields that have a cell (item, warehouse, bin, quantity); any other line message goes under the item. */
const LINE_FIELDS = ['itemId', 'warehouseId', 'binId', 'qty'];

/**
 * A new entry: dated `today`, lines in the only active warehouse when there is just one, one empty finished-good line and one empty raw-material line (both required), no scrap line
 * (scrap is optional, an empty row would be refused).
 */
export function emptyDailyProductionValues(
  today: string,
  warehouseId: string | null,
): DailyProductionFormValues {
  return {
    documentDate: today,
    shiftId: '',
    notes: '',
    fgLines: [emptyProductionLine(warehouseId)],
    rmLines: [emptyProductionLine(warehouseId)],
    scrapLines: [],
  };
}

/** A saved draft as form values (edit). */
export function toDailyProductionFormValues(entry: DailyProduction): DailyProductionFormValues {
  const lines = (section: ProductionSection) =>
    entry[section].map((line) => ({
      itemId: line.item.id,
      warehouseId: line.warehouse.id,
      qty: line.qty,
      binId: line.bin?.id ?? '',
    }));
  return {
    documentDate: entry.documentDate,
    shiftId: entry.shift?.id ?? '',
    notes: entry.notes ?? '',
    fgLines: lines('fgLines'),
    rmLines: lines('rmLines'),
    scrapLines: lines('scrapLines'),
  };
}

/**
 * Copy to New (skill): the same finished goods, raw material and scrap items (with their warehouses and bins),
 * every quantity EMPTY, dated `today`. Shift and remarks are not copied. Saving it creates a new
 * entry; the original never changes.
 */
export function copyToNewValues(entry: DailyProduction, today: string): DailyProductionFormValues {
  const lines = (section: ProductionSection) =>
    entry[section].map((line) => ({
      itemId: line.item.id,
      warehouseId: line.warehouse.id,
      qty: '',
      binId: line.bin?.id ?? '',
    }));
  return {
    documentDate: today,
    shiftId: '',
    notes: '',
    fgLines: lines('fgLines'),
    rmLines: lines('rmLines'),
    scrapLines: lines('scrapLines'),
  };
}

/** A new entry from a saved template: its items and warehouses, every quantity empty. */
export function templateToNewValues(
  template: ProductionTemplate,
  today: string,
  warehouseId: string | null,
): DailyProductionFormValues {
  const lines = (section: ProductionSection) =>
    template[section].map(({ item, warehouse }) => ({
      ...emptyProductionLine(warehouse?.id ?? warehouseId),
      itemId: item.id,
    }));
  return {
    ...emptyDailyProductionValues(today, warehouseId),
    fgLines: lines('fgLines'),
    rmLines: lines('rmLines'),
    scrapLines: lines('scrapLines'),
  };
}

/** What "Save as template" stores of the form: each chosen item with its warehouse, no quantities. */
export function toTemplateInput(
  name: string,
  values: DailyProductionFormValues,
): ProductionTemplateInput {
  const lines = (section: ProductionSection) =>
    values[section]
      .filter((line) => line.itemId !== '')
      .map((line) => ({
        itemId: line.itemId,
        warehouseId: line.warehouseId === '' ? null : line.warehouseId,
      }));
  return {
    name,
    fgLines: lines('fgLines'),
    rmLines: lines('rmLines'),
    scrapLines: lines('scrapLines'),
  };
}

/** The body of `POST` / `PATCH /production/daily-production` (PATCH sends the full input). */
export function toDailyProductionInput(values: DailyProductionFormValues): DailyProductionInput {
  const lines = (rows: readonly ProductionLineValues[]) =>
    rows.map((line) => ({
      itemId: line.itemId,
      warehouseId: line.warehouseId,
      qty: line.qty,
      binId: binIdOrNull(line.binId),
    }));
  return {
    documentDate: values.documentDate,
    shiftId: values.shiftId === '' ? null : values.shiftId,
    notes: values.notes,
    fgLines: lines(values.fgLines),
    rmLines: lines(values.rmLines),
    scrapLines: lines(values.scrapLines),
  };
}

const LINE_NAME = /^(fgLines|rmLines|scrapLines)\[(\d+)\](?:\.(.+))?$/;

/** Where a line error is shown: its own cell, or the line's item cell; `null` = not on screen. */
export function sectionErrorTarget(
  name: string,
  counts: Readonly<Record<ProductionSection, number>>,
): string | null {
  const match = LINE_NAME.exec(name);
  if (!match) return null;
  const section = match[1] as ProductionSection;
  const index = Number(match[2]);
  if (index >= counts[section]) return null;
  const field = match[3];
  const target = field !== undefined && LINE_FIELDS.includes(field) ? field : 'itemId';
  return `${section}[${String(index)}].${target}`;
}

/**
 * A failed save → messages under header fields, under a section ("Add at least one finished
 * good.") or under the right cell of the right line; anything else goes to the Alert.
 */
export function dailyProductionFormErrors(
  error: unknown,
  counts: Readonly<Record<ProductionSection, number>>,
): ServerFormErrors {
  const header: readonly string[] = DAILY_PRODUCTION_HEADER_FIELDS;
  const isKnown = (name: string) =>
    header.includes(name) ||
    (SECTIONS as readonly string[]).includes(name) ||
    sectionErrorTarget(name, counts) !== null;
  const mapped = serverFormErrors(error, { fields: isKnown });
  const fields: Record<string, string> = {};
  for (const [name, message] of Object.entries(mapped.fields)) {
    fields[sectionErrorTarget(name, counts) ?? name] ??= message;
  }
  return { fields, form: mapped.form };
}

export type SectionLineErrors = Readonly<
  Record<ProductionSection, Readonly<Record<number, string>>>
>;

interface Issue {
  readonly section: ProductionSection | null;
  readonly line: number;
  readonly message: string;
}

function issuesOf(error: unknown): Issue[] {
  if (!isApiError(error) || error.code !== 'validation_failed') return [];
  const details = validationDetailsSchema.safeParse(error.details);
  if (!details.success) return [];
  return details.data.fields.map((field) => {
    const match = LINE_NAME.exec(toFieldName(field.path));
    return match === null
      ? { section: null, line: -1, message: field.message }
      : { section: match[1] as ProductionSection, line: Number(match[2]), message: field.message };
  });
}

/**
 * A refused post on the View page (an item deactivated or retyped since the save): the first
 * message per line of each section, shown under that line.
 */
export function postSectionErrors(error: unknown): SectionLineErrors {
  const result: Record<ProductionSection, Record<number, string>> = {
    fgLines: {},
    rmLines: {},
    scrapLines: {},
  };
  for (const issue of issuesOf(error)) {
    if (issue.section !== null) result[issue.section][issue.line] ??= issue.message;
  }
  return result;
}

/**
 * The same error with its field messages as the message (`Raw material used, line 2: …`), so the
 * confirm dialog names the real problem. Any other error is returned unchanged.
 */
export function withSectionMessages(error: unknown): unknown {
  const issues = issuesOf(error);
  if (!isApiError(error) || issues.length === 0) return error;
  const messages = issues.map((issue) =>
    issue.section === null
      ? issue.message
      : `${PRODUCTION_SECTIONS[issue.section].label}, line ${String(issue.line + 1)}: ${issue.message}`,
  );
  return new ApiError(error.status, error.code, [...new Set(messages)].join(' '), error.details);
}
