/**
 * The answer of `GET /api/dashboard/widgets/<id>`, one shape per widget kind. Every widget of a
 * kind answers the same shape, so the web app renders it with the kind's renderer and a new widget
 * needs no new contract.
 *
 * Figures are decimal text (`"125000.50"`, `"12"`), never JavaScript numbers, like every amount and
 * quantity of the app; `unit` tells the web app how to format them.
 */
import { z } from 'zod';
import type { DashboardWidgetKind } from './widget-definition.js';

/** money = rupees (2 decimals), count = whole number, quantity = up to 3 decimals. */
export const WIDGET_VALUE_UNITS = ['money', 'count', 'quantity'] as const;
export type WidgetValueUnit = (typeof WIDGET_VALUE_UNITS)[number];

const unitSchema = z.enum(WIDGET_VALUE_UNITS);
const decimalTextSchema = z.string().regex(/^-?\d+(?:\.\d+)?$/);

/**
 * A small labelled figure under a card's main value. `suffix` is optional text shown after the
 * formatted figure, e.g. a quantity's UOM code (`120 pcs`).
 */
export const widgetFigureSchema = z.object({
  label: z.string(),
  value: decimalTextSchema,
  unit: unitSchema,
  suffix: z.string().min(1).optional(),
});
export type WidgetFigure = z.infer<typeof widgetFigureSchema>;

/** Most small figures under a card's main value. */
export const CARD_WIDGET_MAX_DETAILS = 5;

/** `card`: one main figure and up to `CARD_WIDGET_MAX_DETAILS` small ones. */
export const cardWidgetDataSchema = z.object({
  value: decimalTextSchema,
  unit: unitSchema,
  details: z.array(widgetFigureSchema).max(CARD_WIDGET_MAX_DETAILS),
});
export type CardWidgetData = z.infer<typeof cardWidgetDataSchema>;

/** `chart`: one bar series; `key` is stable (e.g. `2026-07`), `label` is shown (`Jul 2026`). */
export const chartWidgetDataSchema = z.object({
  unit: unitSchema,
  points: z
    .array(z.object({ key: z.string(), label: z.string(), value: decimalTextSchema }))
    .max(60),
});
export type ChartWidgetData = z.infer<typeof chartWidgetDataSchema>;

/**
 * `list`: up to 20 rows and how many there are in all. `id` is the record's id (the web widget turns
 * it into a link); `value` (in `unit`) is optional per row.
 */
export const listWidgetDataSchema = z.object({
  unit: unitSchema,
  rows: z
    .array(
      z.object({
        id: z.string(),
        title: z.string(),
        subtitle: z.string().nullable(),
        value: decimalTextSchema.nullable(),
      }),
    )
    .max(20),
  total: z.number().int().nonnegative(),
});
export type ListWidgetData = z.infer<typeof listWidgetDataSchema>;

/** The answer schema of each kind (the API route and the web hook pick it by the widget's kind). */
export const WIDGET_DATA_SCHEMAS = {
  card: cardWidgetDataSchema,
  chart: chartWidgetDataSchema,
  list: listWidgetDataSchema,
} as const satisfies Record<DashboardWidgetKind, z.ZodType>;

export interface WidgetDataByKind {
  card: CardWidgetData;
  chart: ChartWidgetData;
  list: ListWidgetData;
}

/** Most rows a list widget sends. */
export const LIST_WIDGET_MAX_ROWS = 20;
