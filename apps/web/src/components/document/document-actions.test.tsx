/**
 * `DocumentActions` and `DocumentNotEditable`: what every document shows without the options only
 * quotations and sales orders pass, and what those options change. The confirm dialogs are drawn
 * open by a plain stand-in (Radix opens them only in a browser).
 */
import type { PermissionKey } from '@erp/shared';
import { describe, expect, it, vi } from 'vitest';
import type * as ConfirmModule from './ConfirmActionButton';
import { DocumentActions, type DocumentActionsProps } from './DocumentActions';
import { DocumentNotEditable } from './DocumentNotEditable';
import { linkHref, pageText, renderPage, testSession } from './document-screen-test-utils';

vi.mock('./ConfirmActionButton', async () => {
  const { createElement } = await import('react');
  return {
    ConfirmActionButton: ({ texts }: Parameters<typeof ConfirmModule.ConfirmActionButton>[0]) =>
      createElement('section', null, `[${texts.action}] ${texts.title} `, texts.description),
  };
});

const EDIT_URL = '/purchase/orders/1/edit';
const ALL: PermissionKey[] = [
  'purchase.order.view',
  'purchase.order.edit',
  'purchase.order.post',
  'purchase.order.cancel',
];

function actions(props: Partial<DocumentActionsProps>, permissions = ALL): string {
  const done = () => Promise.resolve();
  const element = (
    <DocumentActions
      screen="purchase.order"
      kind="open"
      entity="purchase order"
      number="POR-1226-0001"
      editTo={EDIT_URL}
      listTo="/purchase/orders"
      onDelete={done}
      onPost={done}
      onCancel={done}
      {...props}
    />
  );
  return renderPage('/', testSession(permissions), [{ path: '/', element }]);
}

describe('DocumentActions without the sales options', () => {
  it.each(['open', 'done'] as const)('a posted (%s) document: Cancel, never Edit', (kind) => {
    const html = actions({ kind });
    expect(pageText(html)).toContain('[Cancel document] Cancel POR-1226-0001?');
    expect(linkHref(html, 'Edit')).toBeNull();
  });

  it('a draft: Delete, Edit and Post, which says that it can’t be edited afterwards', () => {
    const html = actions({ kind: 'draft', number: null });
    const text = pageText(html);
    expect(text).toContain('[Delete] Delete this draft purchase order?');
    expect(linkHref(html, 'Edit')).toBe(EDIT_URL);
    expect(text).toContain('[Post] Post this draft purchase order?');
    expect(text).toContain(
      "A posted purchase order can't be edited; cancel it and make a new one instead.",
    );
  });
});

describe('DocumentActions of an editable posted document', () => {
  it('shows Edit next to Cancel', () => {
    const html = actions({ editPosted: true });
    expect(linkHref(html, 'Edit')).toBe(EDIT_URL);
    expect(pageText(html)).toContain('[Cancel document]');
  });

  it('hides Edit without the edit permission, and Cancel without the cancel permission', () => {
    const noEdit = actions({ editPosted: true }, ['purchase.order.view', 'purchase.order.cancel']);
    expect(linkHref(noEdit, 'Edit')).toBeNull();
    expect(pageText(noEdit)).toContain('[Cancel document]');
    const noCancel = actions({ editPosted: true }, ['purchase.order.view', 'purchase.order.edit']);
    expect(linkHref(noCancel, 'Edit')).toBe(EDIT_URL);
    expect(pageText(noCancel)).not.toContain('[Cancel document]');
  });

  it('a cancelled document has no action at all', () => {
    expect(pageText(actions({ kind: 'cancelled', editPosted: true }))).toBe('');
  });

  it('postedEditNote replaces the default sentence of the Post dialog', () => {
    const text = pageText(actions({ kind: 'draft', postedEditNote: 'You can still edit it.' }));
    expect(text).toContain('You can still edit it.');
    expect(text).not.toContain("can't be edited");
  });
});

describe('DocumentNotEditable', () => {
  const render = (reason?: string) =>
    renderPage('/', testSession([]), [
      { path: '/', element: <DocumentNotEditable viewTo="/purchase/orders/1" reason={reason} /> },
    ]);

  it('says by default that only a draft can be changed, and links to the document', () => {
    const html = render();
    expect(pageText(html)).toContain(
      'Only a draft can be changed. A posted document can be cancelled, and a new one made in its place.',
    );
    expect(linkHref(html, 'Open the document')).toBe('/purchase/orders/1');
  });

  it('shows the reason of the document instead', () => {
    const text = pageText(render('This one is cancelled.'));
    expect(text).toContain("This document can't be edited This one is cancelled.");
    expect(text).not.toContain('Only a draft can be changed.');
  });
});
