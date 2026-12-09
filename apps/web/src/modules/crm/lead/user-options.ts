import { createOptionsSource } from '@/core/options/options';

/**
 * Users of the company for an "Assigned to" combobox (`GET /settings/users/options`, any signed-in
 * user). Under the users screens' query-key prefix (`['settings', 'user']`), so refreshing that
 * prefix refreshes this list too. Used by leads and follow-ups.
 */
export const userOptions = createOptionsSource('/settings/users', ['settings', 'user', 'options']);
