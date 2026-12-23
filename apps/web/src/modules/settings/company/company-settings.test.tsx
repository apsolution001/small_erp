/**
 * Company settings without a browser: the pure pieces (example number, form values, server error
 * mapping, after-save cache step) and the pages rendered to HTML with react-dom/server, with the
 * query cache pre-filled (as in `uom-screens.test.tsx`).
 */
import {
  DOCUMENT_TYPES,
  documentTypeSchema,
  type CompanySettings,
  type DocumentType,
  type PermissionKey,
  type SessionResponse,
} from '@erp/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/core/api/api-error';
import { sessionQueryKey } from '@/core/auth/session.api';
import { SessionContext } from '@/core/auth/session-context';
import { serverFormErrors } from '@/core/forms/server-errors';
import { RequirePermission } from '@/core/permissions/RequirePermission';
import { afterCompanySettingsSave, companySettingsKeys } from './company.api';
import { COMPANY_FORM_ERRORS, toCompanyFormValues } from './company-form';
import { companySettingsRoutes } from './company.routes';
import { CompanySettingsEditPage } from './CompanySettingsFormPage';
import { CompanySettingsViewPage } from './CompanySettingsViewPage';
import { exampleDocumentNumber } from './document-number-example';

const DEFAULT_PREFIXES = Object.fromEntries(
  documentTypeSchema.options.map((type) => [type, DOCUMENT_TYPES[type].defaultPrefix]),
) as Record<DocumentType, string>;

const COMPANY: CompanySettings = {
  id: '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b',
  name: 'Ravi Steel',
  gstin: '27ABCDE1234F1Z5',
  pan: 'ABCDE1234F',
  tan: null,
  address: 'Plot 12, MIDC',
  city: 'Pune',
  stateCode: '27',
  pincode: '411019',
  phone: '9876543210',
  email: 'accounts@ravisteel.in',
  documentPrefixes: { ...DEFAULT_PREFIXES, salesInvoice: 'RSI' },
  logoUpdatedAt: null,
  updatedAt: '2026-12-09T10:00:00.000Z',
};

const BLANK_COMPANY: CompanySettings = {
  ...COMPANY,
  gstin: null,
  pan: null,
  address: null,
  city: null,
  stateCode: null,
  pincode: null,
  phone: null,
  email: null,
};

function session(permissions: PermissionKey[], isAdmin = false): SessionResponse {
  return {
    user: {
      id: '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d',
      name: 'Ravi Kumar',
      email: 'ravi@shop.com',
      mobile: null,
      mustChangePassword: false,
    },
    company: { id: COMPANY.id, name: COMPANY.name, logoUpdatedAt: null },
    role: {
      id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
      name: isAdmin ? 'Admin' : 'Staff',
      isAdmin,
    },
    permissions,
  };
}

/** The real route guards, with the pages mounted directly (lazy routes do not render on a server). */
const ROUTES: RouteObject[] = [
  {
    path: '/settings/company',
    element: <RequirePermission permission="masters.company.view" />,
    children: [
      { index: true, element: <CompanySettingsViewPage /> },
      {
        path: 'edit',
        element: <RequirePermission permission="masters.company.edit" />,
        children: [{ index: true, element: <CompanySettingsEditPage /> }],
      },
    ],
  },
];

function render(url: string, user: SessionResponse, company: CompanySettings | null = COMPANY) {
  const queryClient = new QueryClient();
  if (company !== null) queryClient.setQueryData(companySettingsKeys.detail, company);
  const router = createMemoryRouter(ROUTES, { initialEntries: [url] });
  const html = renderToString(
    <QueryClientProvider client={queryClient}>
      <SessionContext value={user}>
        <RouterProvider router={router} />
      </SessionContext>
    </QueryClientProvider>,
  );
  // React marks text boundaries with <!-- -->; drop them so assertions read naturally.
  return html.replaceAll('<!-- -->', '');
}

describe('exampleDocumentNumber', () => {
  it('builds PPP-MMYY-0000 from the prefix and the month', () => {
    expect(exampleDocumentNumber('INV', new Date(2026, 11, 9))).toBe('INV-1226-0000');
  });

  it('pads the month and shows the prefix as the backend stores it', () => {
    expect(exampleDocumentNumber('  quo ', new Date(2027, 0, 31))).toBe('QUO-0127-0000');
  });

  it('shows PPP while the prefix is empty', () => {
    expect(exampleDocumentNumber('   ', new Date(2026, 11, 1))).toBe('PPP-1226-0000');
  });
});

describe('company settings form values', () => {
  it('copies the saved values and every prefix', () => {
    const values = toCompanyFormValues(COMPANY);
    expect(values.name).toBe('Ravi Steel');
    expect(values.stateCode).toBe('27');
    expect(Object.keys(values.documentPrefixes)).toEqual(documentTypeSchema.options);
    expect(values.documentPrefixes.salesInvoice).toBe('RSI');
  });

  it("turns empty values into '' and keeps an empty state as null", () => {
    const values = toCompanyFormValues(BLANK_COMPANY);
    expect(values).toMatchObject({
      gstin: '',
      pan: '',
      address: '',
      city: '',
      stateCode: null,
      pincode: '',
      phone: '',
      email: '',
    });
  });
});

describe('company settings server errors', () => {
  const failed = (fields: { path: string; message: string }[]) =>
    new ApiError(400, 'validation_failed', 'Check the highlighted fields.', { fields });

  it('puts a prefix error on its own row and a field error under its field', () => {
    const errors = serverFormErrors(
      failed([
        { path: 'documentPrefixes.salesOrder', message: 'SOR is already used for Quotation.' },
        { path: 'gstin', message: 'Enter a valid 15-character GSTIN.' },
      ]),
      COMPANY_FORM_ERRORS,
    );
    expect(errors.fields).toEqual({
      'documentPrefixes.salesOrder': 'SOR is already used for Quotation.',
      gstin: 'Enter a valid 15-character GSTIN.',
    });
    expect(errors.form).toBeNull();
  });

  it('shows a message for a path the form has no field for in the Alert', () => {
    const errors = serverFormErrors(
      failed([{ path: 'documentPrefixes', message: 'Expected an object.' }]),
      COMPANY_FORM_ERRORS,
    );
    expect(errors.fields).toEqual({});
    expect(errors.form).toBe('Check the highlighted fields.');
  });
});

describe('after a save', () => {
  it('caches the saved settings and marks the session stale (header shows the company name)', () => {
    const client = new QueryClient();
    client.setQueryData(sessionQueryKey, session([], true));
    afterCompanySettingsSave(client, { ...COMPANY, name: 'Ravi Steel Pvt Ltd' });
    expect(client.getQueryData<CompanySettings>(companySettingsKeys.detail)?.name).toBe(
      'Ravi Steel Pvt Ltd',
    );
    expect(client.getQueryState(sessionQueryKey)?.isInvalidated).toBe(true);
  });
});

describe('company settings routes', () => {
  it('guards the screen with view and the form with edit', () => {
    expect(companySettingsRoutes.path).toBe('company');
    expect(companySettingsRoutes.element).toEqual(
      <RequirePermission permission="masters.company.view" />,
    );
    const edit = companySettingsRoutes.children?.find((route) => route.path === 'edit');
    expect(edit?.element).toEqual(<RequirePermission permission="masters.company.edit" />);
  });
});

describe('company settings view page', () => {
  it('shows the details, the state by name, every prefix with its example, and Edit', () => {
    const html = render('/settings/company', session([], true));
    expect(html).toContain('Company settings');
    expect(html).toContain('27ABCDE1234F1Z5');
    expect(html).toContain('27 — Maharashtra');
    expect(html).toContain('accounts@ravisteel.in');
    for (const type of documentTypeSchema.options) {
      expect(html).toContain(DOCUMENT_TYPES[type].label);
    }
    expect(html).toContain(exampleDocumentNumber('RSI', new Date()));
    expect(html).toContain('href="/settings/company/edit"');
  });

  it('has the Sales card with the two posting settings', () => {
    const html = render('/settings/company', session([], true));
    expect(html).toContain('Post quotations before using them');
    expect(html).toContain('Post sales orders before using them');
  });

  it('hides Edit from a view-only user', () => {
    const html = render('/settings/company', session(['masters.company.view']));
    expect(html).toContain('Ravi Steel');
    expect(html).not.toContain('/settings/company/edit');
  });

  it('shows the 403 page without the view permission', () => {
    const html = render('/settings/company', session(['masters.uom.view']));
    expect(html).toContain('No access');
    expect(html).not.toContain('27ABCDE1234F1Z5');
  });

  it('shows loading before the first answer', () => {
    const html = render('/settings/company', session([], true), null);
    expect(html).toContain('aria-label="Loading"');
  });
});

describe('company settings form page', () => {
  it('renders the four sections, a prefix input and example per document type, Save / Cancel', () => {
    const html = render('/settings/company/edit', session([], true));
    expect(html).toContain('Edit company settings');
    for (const id of ['name', 'gstin', 'pan', 'address', 'city', 'stateCode', 'pincode']) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('id="phone"');
    expect(html).toContain('id="email"');
    for (const type of documentTypeSchema.options) {
      expect(html).toContain(`id="documentPrefixes.${type}"`);
    }
    expect(html).toContain('value="RSI"');
    expect(html).toContain(exampleDocumentNumber('RSI', new Date()));
    expect(html).toContain('Save');
    expect(html).toContain('href="/settings/company"');
  });

  it('shows the 403 page to a view-only user', () => {
    const html = render('/settings/company/edit', session(['masters.company.view']));
    expect(html).toContain('No access');
    expect(html).not.toContain('Edit company settings');
    expect(html).not.toContain('id="documentPrefixes.salesOrder"');
  });
});

describe('company settings view page: logo', () => {
  const WITH_LOGO: CompanySettings = { ...COMPANY, logoUpdatedAt: '2026-12-09T11:00:00.000Z' };
  const LOGO_SRC = 'src="/api/settings/company/logo?v=2026-12-09T11%3A00%3A00.000Z"';

  it('shows the logo (cache-busted URL) with Upload and Remove to an editor', () => {
    const html = render('/settings/company', session([], true), WITH_LOGO);
    expect(html).toContain(LOGO_SRC);
    expect(html).toContain('alt="Ravi Steel logo"');
    expect(html).toContain('Upload logo');
    expect(html).toContain('Remove logo');
    expect(html).toContain('accept="image/png,image/jpeg,image/webp"');
    expect(html).not.toContain('No logo');
  });

  it('shows a placeholder and only Upload when there is no logo', () => {
    const html = render('/settings/company', session([], true));
    expect(html).toContain('No logo');
    expect(html).not.toContain('/api/settings/company/logo');
    expect(html).toContain('Upload logo');
    expect(html).not.toContain('Remove logo');
  });

  it('shows the logo but no Upload or Remove to a view-only user', () => {
    const html = render('/settings/company', session(['masters.company.view']), WITH_LOGO);
    expect(html).toContain(LOGO_SRC);
    expect(html).not.toContain('Upload logo');
    expect(html).not.toContain('Remove logo');
    expect(html).not.toContain('type="file"');
  });
});
