/**
 * "Getting started" on the dashboard of a new organization (ERP subscription flow, steps 6 and 7):
 *
 *   GET /settings/setup-progress   SetupProgress   masters.company.view
 *
 * Every step is worked out from the company's real records, never ticked by hand.
 */
import { z } from 'zod';

export const SETUP_PROGRESS_ROUTE = '/settings/setup-progress';

export const SETUP_STEPS = {
  warehouse: 'Add a warehouse',
  item: 'Add your products',
  openingStock: 'Enter opening stock',
  purchase: 'Create your first purchase',
  sale: 'Create your first sale',
  invoice: 'Create your first invoice',
  team: 'Invite a team member',
} as const;
export type SetupStep = keyof typeof SETUP_STEPS;
export const SETUP_STEP_KEYS = Object.keys(SETUP_STEPS) as [SetupStep, ...SetupStep[]];

export const setupProgressSchema = z.object({
  steps: z.record(z.enum(SETUP_STEP_KEYS), z.boolean()),
  /** True when every seat is used: inviting needs a bigger plan first. */
  seatsFull: z.boolean(),
});
export type SetupProgress = z.infer<typeof setupProgressSchema>;
