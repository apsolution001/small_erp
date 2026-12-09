import { z } from 'zod';

/** Base path every API route lives under (`/api/...`). */
export const API_BASE_PATH = '/api';

/**
 * `GET /api/health`: liveness plus the state of the database and Redis, so the web app and
 * Docker can tell "API up but database down" from "all good".
 */
export const dependencyStatusSchema = z.enum(['up', 'down', 'not_configured']);
export type DependencyStatus = z.infer<typeof dependencyStatusSchema>;

export const healthResponseSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  uptimeSeconds: z.int().nonnegative(),
  database: dependencyStatusSchema,
  redis: dependencyStatusSchema,
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;
