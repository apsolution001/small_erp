/**
 * Company settings → Sales: the two posting switches. The first render is read as HTML; saving is
 * tested on the mounted card (React's client renderer, mocked API). Radix switches need a real
 * browser, so a plain button stands in and a test flips it through the handler the card gave it.
 */
import {
  salesPostingSchema,
  type PermissionKey,
  type SalesPosting,
  type SessionResponse,
} from '@erp/shared';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  callsTo,
  refusal,
  renderClient,
  serveApi,
  unmountPages,
  type ApiHandler,
  type ClientPage,
} from '@/components/document/client-render-test-utils';
import {
  pageText,
  renderPage,
  testSession,
} from '@/components/document/document-screen-test-utils';
import type * as SwitchModule from '@/components/ui/switch';
import { sessionQueryKey, useSession } from '@/core/auth/session.api';
import { SessionContext } from '@/core/auth/session-context';
import { quotationApi } from '@/modules/sales/quotation/quotation.api';
import { salesOrderApi } from '@/modules/sales/sales-order/sales-order.api';
import { postingSession } from '@/modules/sales/sales-test-data';
import { SalesPostingCard } from './SalesPostingCard';

type SwitchProps = ComponentProps<typeof SwitchModule.Switch>;

/** The latest props of each switch, by its id. */
const seen = vi.hoisted(() => ({ switches: new Map<string, unknown>() }));

vi.mock('@/components/ui/switch', async () => {
  const { createElement } = await import('react');
  return {
    Switch: (props: SwitchProps) => {
      seen.switches.set(props.id ?? '', props);
      return createElement('button', {
        id: props.id,
        type: 'button',
        role: 'switch',
        'aria-checked': props.checked,
        disabled: props.disabled,
      });
    },
  };
});

const QUOTATIONS = 'Post quotations before using them';
const ORDERS = 'Post sales orders before using them';
const PUT = 'PUT /settings/company/sales-posting';
const EDITOR: PermissionKey[] = ['masters.company.view', 'masters.company.edit'];
const VIEWER: PermissionKey[] = ['masters.company.view'];

beforeEach(() => {
  seen.switches.clear();
});
afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

describe('Sales card: what it shows', () => {
  const render = (session: SessionResponse) =>
    renderPage('/', session, [{ path: '/', element: <SalesPostingCard /> }]);
  const checked = (html: string) =>
    [...html.matchAll(/role="switch" aria-checked="(true|false)"/g)].map((found) => found[1]);
  const values = (html: string) =>
    [...html.matchAll(/<p[^>]*>(On|Off)<\/p>/g)].map((found) => found[1]);

  it('an editor gets one switch per document with the saved value', () => {
    const html = render(postingSession(EDITOR, { salesOrderPostingRequired: false }));
    expect(pageText(html)).toContain(QUOTATIONS);
    expect(pageText(html)).toContain(ORDERS);
    expect(checked(html)).toEqual(['true', 'false']);
    expect(values(html)).toEqual([]);
  });

  it('without masters.company.edit the values are text: "On" / "Off", no switch', () => {
    const html = render(postingSession(VIEWER, { quotationPostingRequired: false }));
    expect(pageText(html)).toContain(QUOTATIONS);
    expect(checked(html)).toEqual([]);
    expect(values(html)).toEqual(['Off', 'On']);
  });

  it('a session without the setting means both on', () => {
    expect(testSession(EDITOR).company.salesPosting).toBeUndefined();
    expect(checked(render(testSession(EDITOR)))).toEqual(['true', 'true']);
    expect(values(render(testSession(VIEWER)))).toEqual(['On', 'On']);
  });
});

/** The card with the session from the cache, as `RequireSession` provides it. */
function CardWithSession() {
  const { data } = useSession();
  if (!data) return null;
  return (
    <SessionContext value={data}>
      <SalesPostingCard />
    </SessionContext>
  );
}

/** Mounts the card against an API that keeps the settings; `put` replaces its answer to the PUT. */
async function openCard(posting: Partial<SalesPosting> = {}, put?: ApiHandler) {
  let session = postingSession(EDITOR, posting);
  const calls = serveApi({
    'GET /auth/session': () => session,
    [PUT]:
      put ??
      (({ body }) => {
        const salesPosting = salesPostingSchema.parse(body);
        session = { ...session, company: { ...session.company, salesPosting } };
        return salesPosting;
      }),
  });
  const routes = [{ path: '/', element: <CardWithSession /> }];
  const page = renderClient('/', session, routes, (client) => {
    client.setQueryData(sessionQueryKey, session);
  });
  await vi.waitFor(() => {
    expect(page.elements('label')).toHaveLength(2);
  });
  return { page, calls };
}

/** The switch with this label: what is on the page, and the handler behind it. */
function postingSwitch(page: ClientPage, label: string) {
  const id = page
    .elements('label')
    .find((element) => element.textContent === label)
    ?.getAttribute('for');
  const button = page.elements('button').find((element) => element.getAttribute('id') === id);
  if (!id || !button) throw new Error(`No switch "${label}".`);
  return {
    checked: button.getAttribute('aria-checked') === 'true',
    disabled: button.hasAttribute('disabled'),
    flip: (checked: boolean) => (seen.switches.get(id) as SwitchProps).onCheckedChange?.(checked),
  };
}

const cachedPosting = (page: ClientPage) =>
  page.client.getQueryData<SessionResponse>(sessionQueryKey)?.company.salesPosting;

describe('Sales card: saving', () => {
  it.each([
    [QUOTATIONS, { quotationPostingRequired: false, salesOrderPostingRequired: true }],
    [ORDERS, { quotationPostingRequired: true, salesOrderPostingRequired: false }],
  ])('"%s" sends both values and updates the cached session', async (label, expected) => {
    const { page, calls } = await openCard();
    postingSwitch(page, label).flip(false);
    await vi.waitFor(() => {
      expect(cachedPosting(page)).toEqual(expected);
      expect(postingSwitch(page, label)).toMatchObject({ checked: false, disabled: false });
    });
    expect(callsTo(calls, PUT).map((call) => call.body)).toEqual([expected]);
  });

  it('keeps the other switch as it was saved', async () => {
    const { page, calls } = await openCard({ quotationPostingRequired: false });
    postingSwitch(page, ORDERS).flip(false);
    await vi.waitFor(() => {
      expect(callsTo(calls, PUT).map((call) => call.body)).toEqual([
        { quotationPostingRequired: false, salesOrderPostingRequired: false },
      ]);
    });
  });

  it('asks for quotations and sales orders again: whether they are editable depends on it', async () => {
    const { page } = await openCard();
    const keys = [quotationApi.keys.detail('1'), salesOrderApi.keys.detail('1')];
    for (const key of keys) page.client.setQueryData(key, {});
    postingSwitch(page, QUOTATIONS).flip(false);
    await vi.waitFor(() => {
      expect(keys.map((key) => page.client.getQueryState(key)?.isInvalidated)).toEqual([
        true,
        true,
      ]);
    });
  });

  it('shows the new choice, with both switches disabled, while it is being saved', async () => {
    let answer: (posting: SalesPosting) => void = () => undefined;
    const { page } = await openCard(
      {},
      () =>
        new Promise<SalesPosting>((resolve) => {
          answer = resolve;
        }),
    );
    postingSwitch(page, QUOTATIONS).flip(false);
    await vi.waitFor(() => {
      expect(postingSwitch(page, QUOTATIONS)).toMatchObject({ checked: false, disabled: true });
      expect(postingSwitch(page, ORDERS)).toMatchObject({ checked: true, disabled: true });
    });

    answer({ quotationPostingRequired: false, salesOrderPostingRequired: true });
    await vi.waitFor(() => {
      expect(postingSwitch(page, QUOTATIONS).disabled).toBe(false);
      expect(postingSwitch(page, ORDERS).disabled).toBe(false);
    });
  });

  it('a refused save falls back to the saved value and shows the error', async () => {
    const { page } = await openCard({}, () => refusal(403, 'forbidden', 'You cannot change this.'));
    postingSwitch(page, QUOTATIONS).flip(false);
    await vi.waitFor(() => {
      expect(page.text()).toContain('You cannot change this.');
    });
    expect(postingSwitch(page, QUOTATIONS)).toMatchObject({ checked: true, disabled: false });
    expect(cachedPosting(page)).toEqual({
      quotationPostingRequired: true,
      salesOrderPostingRequired: true,
    });
  });
});
