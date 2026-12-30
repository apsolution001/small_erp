/**
 * Send email on a posted invoice (saved address, another address, refusals, what the user reads
 * after it) and the Sent emails page.
 */
import type { InvoiceEmail, PermissionKey, SalesInvoice } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultListState } from '@/components/data-table/list-state';
import {
  refusal,
  renderClient,
  serveApi,
  unmountPages,
  type ApiHandler,
} from '@/components/document/client-render-test-utils';
import {
  inputValue,
  installBrowser,
  resetSeen,
  submit,
  typeInto,
} from '@/components/document/control-test-utils';
import { toDocumentListQuery } from '@/components/document/document-list';
import { renderPage, testSession } from '@/components/document/document-screen-test-utils';
import { invoiceEmailKeys } from './invoice-email.api';
import { SendInvoiceEmailDialog, SendPaymentReminderDialog } from './SendInvoiceEmailDialog';
import { SentEmailsPage } from './SentEmailsPage';

vi.mock('@/components/ui/input', async (original) =>
  (await import('@/components/document/control-test-utils')).mockInput(original),
);
vi.mock('@/components/ui/button', async (original) =>
  (await import('@/components/document/control-test-utils')).mockButton(original),
);
vi.mock('@/core/forms/FormElement', async (original) =>
  (await import('@/components/document/control-test-utils')).mockFormElement(original),
);
// Without Radix: the dialog is always open.
vi.mock('@/components/ui/dialog', () => {
  const pass = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  return {
    Dialog: pass,
    DialogTrigger: pass,
    DialogContent: pass,
    DialogHeader: pass,
    DialogTitle: pass,
    DialogDescription: pass,
    DialogFooter: pass,
    DialogClose: pass,
  };
});

const ID = '9e8d7c6b-5a49-4382-9716-05f4e3d2c1b0';
const DEFAULTS = `GET /sales/invoices/${ID}/email`;
const SEND = `POST /sales/invoices/${ID}/email`;
const PRINT: PermissionKey[] = ['sales.invoice.view', 'sales.invoice.print'];

const EMAIL: InvoiceEmail = {
  id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
  kind: 'INVOICE',
  invoice: { id: ID, number: 'INV-1226-0007' },
  customerName: 'Pune Engineering',
  toEmail: 'accounts@pune.com',
  status: 'PENDING',
  failure: null,
  sentBy: 'Ravi Kumar',
  createdAt: '2026-12-30T06:00:00.000Z',
  sentAt: null,
};

function dialogRoutes(status: SalesInvoice['status']): RouteObject[] {
  return [
    {
      path: '/',
      element: <SendInvoiceEmailDialog invoice={{ id: ID, number: 'INV-1226-0007', status }} />,
    },
  ];
}

async function openDialog(handlers: Readonly<Record<string, ApiHandler>>) {
  const calls = serveApi({ [DEFAULTS]: () => ({ toEmail: 'accounts@pune.com' }), ...handlers });
  const page = renderClient('/', testSession(PRINT), dialogRoutes('POSTED'));
  await vi.waitFor(() => {
    inputValue('toEmail');
  });
  return { page, calls };
}

beforeEach(() => {
  installBrowser();
  resetSeen();
});
afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

describe('Send email', () => {
  describe('positive cases', () => {
    it("starts with the customer's saved address and sends to it", async () => {
      const { page, calls } = await openDialog({ [SEND]: () => EMAIL });
      expect(inputValue('toEmail')).toBe('accounts@pune.com');
      await submit();
      await vi.waitFor(() => {
        expect(page.text()).toContain('Invoice INV-1226-0007 is on its way');
      });
      expect(calls.find((call) => call.method === 'POST')?.body).toEqual({
        toEmail: 'accounts@pune.com',
        kind: 'INVOICE',
      });
      expect(page.linkHref('Sent emails')).toBe('/sent-emails');
    });

    it('sends to another address the user typed', async () => {
      const { page, calls } = await openDialog({
        [SEND]: () => ({ ...EMAIL, toEmail: 'owner@pune.com' }),
      });
      typeInto('toEmail', 'owner@pune.com');
      await submit();
      await vi.waitFor(() => {
        expect(page.text()).toContain('owner@pune.com');
      });
      expect(calls.find((call) => call.method === 'POST')?.body).toEqual({
        toEmail: 'owner@pune.com',
        kind: 'INVOICE',
      });
    });

    it('says so when the customer has no saved address', async () => {
      const { page } = await openDialog({ [DEFAULTS]: () => ({ toEmail: null }) });
      expect(inputValue('toEmail')).toBe('');
      expect(page.text()).toContain('no saved email address');
    });
  });

  describe('negative cases', () => {
    it('is not offered on a draft or cancelled invoice, or without the print permission', () => {
      for (const status of ['DRAFT', 'CANCELLED'] as const) {
        expect(renderPage('/', testSession([], true), dialogRoutes(status))).not.toContain(
          'Send email',
        );
      }
      expect(
        renderPage('/', testSession(['sales.invoice.view']), dialogRoutes('POSTED')),
      ).not.toContain('Send email');
    });

    it('shows a refusal and keeps the form open', async () => {
      const message = 'This invoice is already waiting to be sent to accounts@pune.com.';
      const { page } = await openDialog({ [SEND]: () => refusal(409, 'not_allowed', message) });
      await submit();
      await vi.waitFor(() => {
        expect(page.text()).toContain(message);
      });
      expect(page.text()).not.toContain('is on its way');
    });

    it('shows why the dialog cannot start', async () => {
      const message = 'This invoice is cancelled, so it cannot be emailed.';
      serveApi({ [DEFAULTS]: () => refusal(409, 'not_allowed', message) });
      const page = renderClient('/', testSession(PRINT), dialogRoutes('POSTED'));
      await vi.waitFor(() => {
        expect(page.text()).toContain(message);
      });
    });
  });
});

describe('Send reminder', () => {
  const INVOICE = {
    id: ID,
    number: 'INV-1226-0007',
    status: 'POSTED',
    documentDate: '2020-01-01',
    dueDate: '2020-01-31',
    balance: '500.00',
  } as const;
  const reminderRoutes = (
    changes: Partial<Pick<SalesInvoice, 'status' | 'dueDate' | 'balance'>> = {},
  ): RouteObject[] => [
    { path: '/', element: <SendPaymentReminderDialog invoice={{ ...INVOICE, ...changes }} /> },
  ];

  it('sends a reminder of an overdue invoice', async () => {
    const calls = serveApi({
      [DEFAULTS]: () => ({ toEmail: 'accounts@pune.com' }),
      [SEND]: () => ({ ...EMAIL, kind: 'REMINDER' }),
    });
    const page = renderClient('/', testSession(PRINT), reminderRoutes());
    await vi.waitFor(() => {
      expect(inputValue('toEmail')).toBe('accounts@pune.com');
    });
    await submit();
    await vi.waitFor(() => {
      expect(page.text()).toContain('The reminder for invoice INV-1226-0007 is on its way');
    });
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({
      toEmail: 'accounts@pune.com',
      kind: 'REMINDER',
    });
  });

  it('is offered only on an overdue invoice, with the print permission', () => {
    const shown = (routes: RouteObject[], permissions = PRINT) =>
      renderPage('/', testSession(permissions), routes).includes('Send reminder');
    expect(shown(reminderRoutes())).toBe(true);
    expect(shown(reminderRoutes({ balance: '0.00' }))).toBe(false);
    expect(shown(reminderRoutes({ dueDate: '2099-01-01' }))).toBe(false);
    expect(shown(reminderRoutes({ status: 'CANCELLED' }))).toBe(false);
    expect(shown(reminderRoutes(), ['sales.invoice.view'])).toBe(false);
  });
});

describe('Sent emails page', () => {
  const routes: RouteObject[] = [{ path: '/sent-emails', element: <SentEmailsPage /> }];

  function page(items: InvoiceEmail[]): string {
    return renderPage('/sent-emails', testSession(['sales.invoice.view']), routes, (client) => {
      client.setQueryData(invoiceEmailKeys.list(toDocumentListQuery(defaultListState())), {
        items,
        total: items.length,
        page: 1,
        pageSize: 50,
      });
    });
  }

  it('shows the invoice, address, status, sender, and why an email failed', () => {
    const html = page([
      { ...EMAIL, status: 'SENT', sentAt: '2026-12-30T06:01:00.000Z' },
      {
        ...EMAIL,
        id: '2c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
        toEmail: 'bad@pune.com',
        status: 'FAILED',
        failure: 'REFUSED',
      },
    ]);
    expect(html).toContain(`href="/sales/invoices/${ID}"`);
    expect(html).toContain('INV-1226-0007');
    expect(html).toContain('accounts@pune.com');
    expect(html).toContain('Ravi Kumar');
    expect(html).toContain('Failed');
    expect(html).toContain('The email was refused. Check the email address and send it again.');
  });

  it('says how to send the first one when empty', () => {
    expect(page([])).toContain('No emails sent yet.');
  });
});
