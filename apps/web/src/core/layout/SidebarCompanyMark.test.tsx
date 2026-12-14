/**
 * The sidebar's company mark: the logo from the session when the company has one, else "SE".
 */
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SidebarCompanyMark } from './SidebarCompanyMark';

const COMPANY = { id: '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b', name: 'Ravi Steel' };

describe('SidebarCompanyMark', () => {
  it('shows the logo, with the upload time in the URL so a new upload is a new image', () => {
    const html = renderToString(
      <SidebarCompanyMark company={{ ...COMPANY, logoUpdatedAt: '2026-12-14T10:00:00.000Z' }} />,
    );
    expect(html).toContain('src="/api/settings/company/logo?v=2026-12-14T10%3A00%3A00.000Z"');
    expect(html).toContain('alt="Ravi Steel logo"');
    expect(html).not.toContain('>SE<');
  });

  it('shows the SE mark when the company has no logo', () => {
    const html = renderToString(
      <SidebarCompanyMark company={{ ...COMPANY, logoUpdatedAt: null }} />,
    );
    expect(html).toContain('>SE<');
    expect(html).not.toContain('<img');
  });
});
