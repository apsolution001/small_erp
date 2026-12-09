import type { PermissionKey } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import { canViewScreen, hasPermission, type PermissionSubject } from './permissions';

const ROLE_ID = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';

function subject(
  permissions: PermissionKey[],
  isAdmin = false,
  withRole = true,
): PermissionSubject {
  return {
    role: withRole ? { id: ROLE_ID, name: isAdmin ? 'Admin' : 'Staff', isAdmin } : null,
    permissions,
  };
}

describe('hasPermission', () => {
  it('is true only for keys in the session', () => {
    const staff = subject(['masters.uom.view', 'masters.uom.create']);
    expect(hasPermission(staff, 'masters.uom.view')).toBe(true);
    expect(hasPermission(staff, 'masters.uom.create')).toBe(true);
    expect(hasPermission(staff, 'masters.uom.edit')).toBe(false);
    expect(hasPermission(staff, 'masters.item.view')).toBe(false);
  });

  it('gives Admin every permission, even with an empty list', () => {
    const admin = subject([], true);
    expect(hasPermission(admin, 'settings.roles.deactivate')).toBe(true);
    expect(hasPermission(admin, 'masters.uom.export')).toBe(true);
  });

  it('refuses everything without a session, and without a role and keys', () => {
    expect(hasPermission(null, 'masters.uom.view')).toBe(false);
    expect(hasPermission(undefined, 'masters.uom.view')).toBe(false);
    expect(hasPermission(subject([], false, false), 'masters.uom.view')).toBe(false);
  });
});

describe('canViewScreen', () => {
  it('checks <screen>.view', () => {
    const user = subject(['masters.uom.view', 'masters.item.create']);
    expect(canViewScreen(user, 'masters.uom')).toBe(true);
    // create without view does not open the screen
    expect(canViewScreen(user, 'masters.item')).toBe(false);
    expect(canViewScreen(subject([], true), 'settings.users')).toBe(true);
  });
});
