/**
 * Roles and users of a company (Settings). Owner decisions (2026-12-09):
 * - Every company starts with Admin (all rights; cannot be edited, deactivated or left without a
 *   user), Manager and Staff; the admin edits them or creates roles by ticking permissions.
 * - The company admin adds users with a temporary password; the user must change it at first
 *   login. The admin can also reset a password, deactivate a user and end all their sessions.
 */
import { z } from 'zod';
import { emailSchema, mobileSchema, newPasswordSchema } from '../auth/auth.js';
import { listQuerySchema, listResponseSchema } from '../core/list.js';
import { permissionKeySchema } from '../core/permissions.js';

// ---------- roles ----------

export const roleSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** The built-in Admin role: every permission, read-only. */
  isAdmin: z.boolean(),
  /** Created by the system at sign-up (Admin, Manager, Staff). Editable unless isAdmin. */
  isDefault: z.boolean(),
  isActive: z.boolean(),
  permissions: z.array(permissionKeySchema),
  userCount: z.int().nonnegative(),
});
export type Role = z.infer<typeof roleSchema>;

export const roleListQuerySchema = listQuerySchema(['name']);
export const roleListResponseSchema = listResponseSchema(roleSchema);

export const roleInputSchema = z.object({
  name: z.string().trim().min(1, 'Enter the role name.').max(60, 'Role name is too long.'),
  permissions: z.array(permissionKeySchema).max(500),
});
export type RoleInput = z.input<typeof roleInputSchema>;

// ---------- users ----------

export const companyUserSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  mobile: z.string().nullable(),
  role: z.object({ id: z.uuid(), name: z.string() }),
  isActive: z.boolean(),
  mustChangePassword: z.boolean(),
  createdAt: z.iso.datetime({ offset: true }),
});
export type CompanyUser = z.infer<typeof companyUserSchema>;

export const userListQuerySchema = listQuerySchema(['name', 'email', 'createdAt']);
export const userListResponseSchema = listResponseSchema(companyUserSchema);

const personName = z.string().trim().min(1, 'Enter the name.').max(100, 'Name is too long.');

export const createUserInputSchema = z.object({
  name: personName,
  email: emailSchema,
  mobile: mobileSchema.prefault(''),
  roleId: z.uuid('Choose a role.'),
  temporaryPassword: newPasswordSchema,
});
export type CreateUserInput = z.input<typeof createUserInputSchema>;

/** Email is the login and can't be changed here. */
export const updateUserInputSchema = z.object({
  name: personName,
  mobile: mobileSchema.prefault(''),
  roleId: z.uuid('Choose a role.'),
});
export type UpdateUserInput = z.input<typeof updateUserInputSchema>;

/** Admin reset: sets a temporary password, forces a change, ends the user's sessions. */
export const resetUserPasswordInputSchema = z.object({
  temporaryPassword: newPasswordSchema,
});
export type ResetUserPasswordInput = z.input<typeof resetUserPasswordInputSchema>;
