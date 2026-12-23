/**
 * Company settings → Purchase: the four posting switches as the page first shows them. Saving uses
 * the same card as Sales (`PostingSettingsCard`), tested in sales-posting-card.test.tsx.
 */
import { DEFAULT_PURCHASE_POSTING, type PermissionKey, type PurchasePosting } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import {
  pageText,
  renderPage,
  testSession,
} from '@/components/document/document-screen-test-utils';
import { PurchasePostingCard } from './PurchasePostingCard';

function render(permissions: PermissionKey[], posting: Partial<PurchasePosting>) {
  const base = testSession(permissions);
  const purchasePosting = { ...DEFAULT_PURCHASE_POSTING, ...posting };
  const session = { ...base, company: { ...base.company, purchasePosting } };
  return renderPage('/', session, [{ path: '/', element: <PurchasePostingCard /> }]);
}

describe('Purchase card', () => {
  it('an editor gets one switch per document with the saved value', () => {
    const html = render(['masters.company.view', 'masters.company.edit'], {
      goodsReceiptPostingRequired: false,
    });
    for (const label of [
      'purchase orders',
      'goods receipts',
      'purchase bills',
      'purchase returns',
    ]) {
      expect(pageText(html)).toContain(`Post ${label} before using them`);
    }
    const checked = [...html.matchAll(/role="switch" aria-checked="(true|false)"/g)];
    expect(checked.map((found) => found[1])).toEqual(['true', 'false', 'true', 'true']);
  });

  it('without masters.company.edit the values are text, no switch', () => {
    const html = render(['masters.company.view'], { purchaseReturnPostingRequired: false });
    expect(html).not.toContain('role="switch"');
    const values = [...html.matchAll(/<p[^>]*>(On|Off)<\/p>/g)].map((found) => found[1]);
    expect(values).toEqual(['On', 'On', 'On', 'Off']);
  });
});
