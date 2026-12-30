/** Export Excel button: asks for the list's filters, saves the file, and shows a refusal. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderClient, unmountPages } from '@/components/document/client-render-test-utils';
import { click, installBrowser, resetSeen } from '@/components/document/control-test-utils';
import { testSession } from '@/components/document/document-screen-test-utils';
import { ExportExcelButton } from './ExportExcelButton';

const seen = vi.hoisted(() => ({ download: vi.fn(), saveFile: vi.fn() }));

vi.mock('@/components/ui/button', async (original) =>
  (await import('@/components/document/control-test-utils')).mockButton(original),
);
vi.mock('@/core/api/client', () => ({ api: { download: seen.download } }));
vi.mock('@/core/api/save-file', () => ({ saveFile: seen.saveFile }));

beforeEach(() => {
  installBrowser();
  resetSeen();
  seen.download.mockReset();
  seen.saveFile.mockReset();
});
afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

async function exportPayments() {
  const page = renderClient('/', testSession([]), [
    { path: '/', element: <ExportExcelButton list="payments" query={{ mode: 'UPI' }} /> },
  ]);
  await vi.waitFor(() => {
    expect(page.text()).toContain('Export Excel');
  });
  click('Export Excel');
  return page;
}

describe('Export Excel button', () => {
  it('downloads the current filters', async () => {
    const file = { blob: new Blob(['x']), filename: 'subscription-payments-2026-12-30.xlsx' };
    seen.download.mockResolvedValue(file);
    await exportPayments();
    await vi.waitFor(() => {
      expect(seen.saveFile).toHaveBeenCalledWith(file);
    });
    expect(seen.download).toHaveBeenCalledWith('/platform/payments/export', 'payments.xlsx', {
      query: { mode: 'UPI' },
    });
  });

  it('shows why there is no file', async () => {
    seen.download.mockRejectedValue(new Error('offline'));
    const page = await exportPayments();
    await vi.waitFor(() => {
      expect(page.elements('div').some((div) => div.getAttribute('role') === 'alert')).toBe(true);
    });
    expect(seen.saveFile).not.toHaveBeenCalled();
  });
});
