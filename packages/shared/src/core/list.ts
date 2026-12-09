/**
 * Lists and dropdowns (estate List & Dropdown rule): the server searches, filters, sorts and pages;
 * always paged (default 50, max 200); filter state lives in the URL; a large master's dropdown is
 * searched on the server and capped at 50 with `truncated`.
 */
import { z } from 'zod';

export const LIST_DEFAULT_PAGE_SIZE = 50;
export const LIST_MAX_PAGE_SIZE = 200;
export const OPTIONS_LIMIT = 50;

/** Active / inactive filter of a master list. Default: active only. */
export const activeFilterSchema = z.enum(['active', 'inactive', 'all']);
export type ActiveFilter = z.infer<typeof activeFilterSchema>;

export const sortDirectionSchema = z.enum(['asc', 'desc']);

/**
 * Query of every master list: `?page=1&pageSize=50&q=steel&sort=name&dir=asc&status=active`.
 * Each list narrows `sort` to its own sortable columns with `listQuerySchema(['code','name'])`.
 */
export function listQuerySchema<const S extends readonly [string, ...string[]]>(sortable: S) {
  return pageQuerySchema(sortable).extend({
    status: activeFilterSchema.default('active'),
  });
}

/**
 * Paging, search and sort WITHOUT the active/inactive filter: for lists of work records (CRM
 * leads, follow-ups…) that have their own status field. Same rules as `listQuerySchema`.
 */
export function pageQuerySchema<const S extends readonly [string, ...string[]]>(sortable: S) {
  return z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce
      .number()
      .int()
      .min(1)
      .max(LIST_MAX_PAGE_SIZE)
      .default(LIST_DEFAULT_PAGE_SIZE),
    q: z.string().trim().max(100).optional(),
    sort: z.enum(sortable).optional(),
    dir: sortDirectionSchema.default('asc'),
  });
}

/** One page of a list. `total` counts every row matching the filters (for the pager). */
export function listResponseSchema<T extends z.ZodType>(row: T) {
  return z.object({
    items: z.array(row),
    total: z.int().nonnegative(),
    page: z.int().min(1),
    pageSize: z.int().min(1),
  });
}

/**
 * Dropdown search: `?q=ste&include=<id>`. Only ACTIVE records are offered for new selection;
 * `include` adds a saved (possibly inactive) value so an edit form can still show its name.
 */
export const optionsQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  include: z.uuid().optional(),
});

export const optionSchema = z.object({
  id: z.uuid(),
  code: z.string().nullable(),
  name: z.string(),
  isActive: z.boolean(),
});
export type Option = z.infer<typeof optionSchema>;

export const optionsResponseSchema = z.object({
  items: z.array(optionSchema),
  /** True when more than `OPTIONS_LIMIT` records match: the user should type more. */
  truncated: z.boolean(),
});
export type OptionsResponse = z.infer<typeof optionsResponseSchema>;

/** `POST …/:id/deactivate` and `…/activate` take no body and return the updated record. */
export const idParamsSchema = z.object({ id: z.uuid() });

/** `GET …/next-code`: the suggested next code (auto, editable codes). */
export const nextCodeResponseSchema = z.object({ code: z.string() });
