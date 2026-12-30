/** Avatar menu links: Profile, Security and What's new for everyone, Sent emails and Settings only with their permission. */
import { describe, expect, it } from 'vitest';
import { ACCOUNT_LINKS, permittedLinks } from './user-menu';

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
    const links = permittedLinks({ role: ROLE, permissions: ['masters.company.view'] });
    expect(links.map((link) => link.path)).toEqual(['/settings/company']);
  });

  it('Sent emails with sales.invoice.view', () => {
    const links = permittedLinks({ role: ROLE, permissions: ['sales.invoice.view'] });
    expect(links.map((link) => [link.label, link.path])).toEqual([['Sent emails', '/sent-emails']]);
  });

  it('both for an admin, whatever the list says', () => {
    const links = permittedLinks({ role: { ...ROLE, isAdmin: true }, permissions: [] });
    expect(links.map((link) => link.id)).toEqual(['sent-emails', 'settings']);
  });

  it('neither without the permission', () => {
    expect(permittedLinks({ role: ROLE, permissions: ['masters.uom.view'] })).toEqual([]);
    expect(permittedLinks({ role: null, permissions: [] })).toEqual([]);
  });
});
