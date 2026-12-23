/** Item View page: the new fields, the HSN reminder, and the photo with its buttons per permission. */
import type { Item, PermissionKey } from '@erp/shared';
import type { RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import {
  pageText,
  renderPage,
  testSession,
} from '@/components/document/document-screen-test-utils';
import { NAIL_ITEM } from '@/components/document/line-unit-test-data';
import { itemApi } from './item.api';
import { FULL_ITEM, PLAIN_ITEM } from './item-test-data';
import { ItemViewPage } from './ItemViewPage';

const routes: RouteObject[] = [{ path: '/masters/items/:id', element: <ItemViewPage /> }];
const EDITOR: PermissionKey[] = ['masters.item.view', 'masters.item.edit'];
const REMINDER = 'HSN code is empty. GST invoices need it.';

function view(item: Item, permissions: PermissionKey[] = EDITOR): string {
  return renderPage(`/masters/items/${item.id}`, testSession(permissions), routes, (client) => {
    client.setQueryData(itemApi.keys.detail(item.id), item);
  });
}

describe('item View page: fields', () => {
  it('shows tax type, buying defaults, brand, part number and barcode', () => {
    const text = pageText(view(FULL_ITEM));
    expect(text).toContain('Tax type Taxable');
    expect(text).toContain('Minimum order quantity 50.000 KG');
    expect(text).toContain('Default supplier SUP-0001 – Steel Traders');
    expect(text).toContain('Default warehouse WH-0001 – Main Store');
    expect(text).toContain('Brand Tata');
    expect(text).toContain('Part number PL-10');
    expect(text).toContain('Barcode 8901234567894');
  });

  it('shows no minimum order for 0', () => {
    const text = pageText(view(PLAIN_ITEM));
    expect(text).toContain('Minimum order quantity');
    expect(text).not.toContain('Minimum order quantity 0');
  });

  it('shows the second unit with its size, or nothing', () => {
    expect(pageText(view(NAIL_ITEM))).toContain('Second unit BOX (1 BOX = 12 PCS)');
    const text = pageText(view(PLAIN_ITEM));
    expect(text).toContain('Second unit');
    expect(text).not.toContain('(1 ');
  });

  it('reminds of a missing HSN code only on a taxable item', () => {
    expect(view(PLAIN_ITEM)).toContain(REMINDER);
    expect(view(FULL_ITEM)).not.toContain(REMINDER);
    expect(view({ ...PLAIN_ITEM, taxType: 'EXEMPT', gstRate: 0 })).not.toContain(REMINDER);
  });
});

describe('item View page: photo', () => {
  it('shows the photo at a URL that changes with every upload, with Change and Remove', () => {
    const html = view(FULL_ITEM);
    expect(html).toContain(
      `src="/api/masters/items/${FULL_ITEM.id}/photo?v=2026-12-10T09%3A30%3A00.000Z"`,
    );
    expect(html).toContain('alt="Photo of Steel plate"');
    const text = pageText(html);
    expect(text).toContain('Change photo');
    expect(text).toContain('Remove photo');
    expect(text).toContain('PNG, JPEG or WebP, up to 1 MB.');
  });

  it('without a photo: a placeholder and Upload, nothing to remove', () => {
    const html = view(PLAIN_ITEM);
    expect(html).not.toContain('<img');
    const text = pageText(html);
    expect(text).toContain('No photo');
    expect(text).toContain('Upload photo');
    expect(text).not.toContain('Remove photo');
  });

  it('a user who may not edit sees the photo without any button', () => {
    const html = view(FULL_ITEM, ['masters.item.view']);
    expect(html).toContain('<img');
    expect(html).not.toContain('type="file"');
    const text = pageText(html);
    expect(text).not.toContain('Change photo');
    expect(text).not.toContain('Remove photo');
  });
});
