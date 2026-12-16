/** Avatar menu links: Profile, Security and What's new for everyone, Settings only with its permission. */
import { describe, expect, it } from 'vitest';
import { ACCOUNT_LINKS, settingsLink } from './user-menu';

const ROLE = { id: '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b', name: 'Staff', isAdmin: false };

describe('user menu links', () => {
  it("Profile, Security, then What's new, for every user", () => {
    expect(ACCOUNT_LINKS.map((link) => [link.label, link.path])).toEqual([
      ['Profile', '/account/profile'],
      ['Security', '/account/security'],
      ["What's new", '/whats-new'],
    ]);
  });

  it('Settings (company settings) with masters.company.view', () => {
    const link = settingsLink({ role: ROLE, permissions: ['masters.company.view'] });
    expect(link?.path).toBe('/settings/company');
  });

  it('Settings for an admin, whatever the list says', () => {
    expect(settingsLink({ role: { ...ROLE, isAdmin: true }, permissions: [] })).not.toBeNull();
  });

  it('no Settings without the permission', () => {
    expect(settingsLink({ role: ROLE, permissions: ['masters.uom.view'] })).toBeNull();
    expect(settingsLink({ role: null, permissions: [] })).toBeNull();
  });
});
