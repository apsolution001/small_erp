/**
 * Login audit page without a browser (rendered to HTML, cache pre-filled), like the other screen
 * tests. The web tests have no DOM, so "clicks" call the handlers the page rendered: the URL hook
 * is replaced by one that records every URL the page writes, and the controls are wrapped (the real
 * component still renders) so their handlers can be called after the render.
 */
import type { ComponentProps, ChangeEvent, MouseEvent, ReactElement } from 'react';
import type * as ReactRouter from 'react-router';
import type { RouteObject } from 'react-router';
import type {
  LoginAuditSourceFilter,
  PlatformLoginAuditListResponse,
  PlatformLoginAuditSummary,
} from '@erp/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ButtonModule from '@/components/ui/button';
import type * as InputModule from '@/components/ui/input';
import type * as DocumentListFiltersModule from '@/components/document/DocumentListFilters';
import type * as ListFilterSelectModule from '@/modules/crm/lead/ListFilterSelect';
import { parseListState } from '@/components/data-table/list-state';
import { readUrlFilters, toDocumentListQuery } from '@/components/document/document-list';
import { renderPage, testSession } from '@/components/document/document-screen-test-utils';
import { platformKeys } from '../platform-queries';
import { LOGIN_AUDIT_LIST, LOGIN_AUDIT_URL_FILTERS } from './login-audit.api';
import { LoginAuditPage } from './LoginAuditPage';
import type * as UrlFilterTextInputModule from './UrlFilterTextInput';

type ButtonProps = ComponentProps<typeof ButtonModule.Button>;
type InputProps = ComponentProps<typeof InputModule.Input>;
type TextInputProps = ComponentProps<typeof UrlFilterTextInputModule.UrlFilterTextInput>;
type SelectProps = Parameters<typeof ListFilterSelectModule.ListFilterSelect>[0];
type ComboboxProps = Parameters<typeof DocumentListFiltersModule.UrlFilterCombobox>[0];
type SetParams = (next: URLSearchParams | ((current: URLSearchParams) => URLSearchParams)) => void;

/** What the page rendered and wrote (filled by the mocks below). */
const seen = vi.hoisted(() => ({
  params: new URLSearchParams(),
  writes: [] as URLSearchParams[],
  buttons: [] as ButtonProps[],
  inputs: new Map<string, InputProps>(),
  textInputs: new Map<string, TextInputProps>(),
  selects: new Map<string, SelectProps>(),
  comboboxes: new Map<string, ComboboxProps>(),
  actual: {
    ListFilterSelect: undefined as typeof ListFilterSelectModule.ListFilterSelect | undefined,
    UrlFilterCombobox: undefined as typeof DocumentListFiltersModule.UrlFilterCombobox | undefined,
  },
}));

vi.mock('react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactRouter>();
  const setParams: SetParams = (next) => {
    seen.writes.push(
      typeof next === 'function'
        ? next(new URLSearchParams(seen.params))
        : new URLSearchParams(next),
    );
  };
  return { ...actual, useSearchParams: () => [seen.params, setParams] };
});

vi.mock('@/components/ui/button', async (importOriginal) => {
  const actual = await importOriginal<typeof ButtonModule>();
  const { createElement } = await import('react');
  return {
    ...actual,
    Button: (props: ButtonProps) => {
      seen.buttons.push(props);
      return createElement(actual.Button, props);
    },
  };
});

vi.mock('@/components/ui/input', async (importOriginal) => {
  const actual = await importOriginal<typeof InputModule>();
  const { createElement } = await import('react');
  return {
    ...actual,
    Input: (props: InputProps) => {
      const label = props['aria-label'];
      if (label !== undefined) seen.inputs.set(label, props);
      return createElement(actual.Input, props);
    },
  };
});

vi.mock('./UrlFilterTextInput', async (importOriginal) => {
  const actual = await importOriginal<typeof UrlFilterTextInputModule>();
  const { createElement } = await import('react');
  return {
    ...actual,
    UrlFilterTextInput: (props: TextInputProps) => {
      seen.textInputs.set(props.label, props);
      return createElement(actual.UrlFilterTextInput, props);
    },
  };
});

vi.mock('@/modules/crm/lead/ListFilterSelect', async (importOriginal) => {
  const actual = await importOriginal<typeof ListFilterSelectModule>();
  const { createElement } = await import('react');
  seen.actual.ListFilterSelect = actual.ListFilterSelect;
  return {
    ...actual,
    ListFilterSelect: (props: SelectProps) => {
      seen.selects.set(props.name, props);
      return createElement(actual.ListFilterSelect, props);
    },
  };
});

vi.mock('@/components/document/DocumentListFilters', async (importOriginal) => {
  const actual = await importOriginal<typeof DocumentListFiltersModule>();
  const { createElement } = await import('react');
  seen.actual.UrlFilterCombobox = actual.UrlFilterCombobox;
  return {
    ...actual,
    UrlFilterCombobox: (props: ComboboxProps) => {
      seen.comboboxes.set(props.name, props);
      return createElement(actual.UrlFilterCombobox, props);
    },
  };
});

const ORG = { id: '5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e', name: 'Ravi Steel Works' };
const RAVI = {
  id: '6c7d8e9f-0a1b-4c2d-9e3f-4a5b6c7d8e9f',
  name: 'Ravi Kumar',
  email: 'ravi@steel.in',
};
const TEAM_MEMBER = {
  id: '7d8e9f0a-1b2c-4d3e-8f4a-5b6c7d8e9f0a',
  name: 'Neha Support',
  email: 'neha@cipherverse.in',
};

const ROWS: PlatformLoginAuditListResponse = {
  items: [
    {
      id: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
      createdAt: '2026-12-15T05:30:10.000Z',
      source: 'organization',
      organization: ORG,
      user: RAVI,
      typedEmail: RAVI.email,
      result: 'failed',
      reason: 'wrong_password',
      reasonLabel: 'Wrong password',
      ip: '203.0.113.7',
      device: 'Chrome on Windows · desktop',
    },
    {
      id: '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e',
      createdAt: '2026-12-15T05:20:00.000Z',
      source: 'organization',
      organization: null,
      user: null,
      typedEmail: 'stranger@typo.in',
      result: 'failed',
      reason: 'unknown_email',
      reasonLabel: 'Unknown email',
      ip: '198.51.100.4',
      device: null,
    },
    {
      id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
      createdAt: '2026-12-14T05:20:00.000Z',
      source: 'organization',
      organization: null,
      user: null,
      typedEmail: null,
      result: 'failed',
      reason: 'unknown_email',
      reasonLabel: 'Unknown email',
      ip: '198.51.100.5',
      device: null,
    },
    {
      id: '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a',
      createdAt: '2026-12-13T05:20:00.000Z',
      source: 'team',
      organization: null,
      user: TEAM_MEMBER,
      typedEmail: null,
      result: 'success',
      reason: null,
      reasonLabel: 'Logged in',
      ip: '192.0.2.10',
      device: 'Safari on macOS · desktop',
    },
  ],
  total: 4,
  page: 1,
  pageSize: 50,
  from: '2026-12-10',
  to: '2026-12-16',
};

const counts = (success: number, failed: number, locked: number) => ({
  total: success + failed,
  success,
  failed,
  locked,
});

const SUMMARY: PlatformLoginAuditSummary = {
  asOf: '2026-12-16',
  today: counts(31, 10, 2),
  last7Days: counts(150, 22, 4),
  last30Days: counts(700, 33, 9),
};

const routes: RouteObject[] = [{ path: '/platform/login-audit', element: <LoginAuditPage /> }];

/** Renders the page at `?search`, with the list and summary the page will ask for pre-filled. */
function render(
  search: string,
  answers: { rows?: PlatformLoginAuditListResponse; summary?: PlatformLoginAuditSummary } = {},
): string {
  seen.params = new URLSearchParams(search);
  const params = seen.params;
  const query = toDocumentListQuery(
    parseListState(params, LOGIN_AUDIT_LIST),
    readUrlFilters(params, LOGIN_AUDIT_URL_FILTERS),
  );
  const sourceParam = params.get('source');
  const source: LoginAuditSourceFilter =
    sourceParam === 'team' || sourceParam === 'organization' ? sourceParam : 'all';
  return renderPage(
    `/platform/login-audit${search === '' ? '' : `?${search}`}`,
    testSession([], true),
    routes,
    (client) => {
      client.setQueryData(platformKeys.loginAudit(query), answers.rows ?? ROWS);
      client.setQueryData(platformKeys.loginAuditSummary(source), answers.summary ?? SUMMARY);
    },
  );
}

/** The URL the page wrote last. */
function lastWrite(): URLSearchParams {
  const last = seen.writes.at(-1);
  if (last === undefined) throw new Error('the page wrote no URL');
  return last;
}

function byTitle(title: string): ButtonProps[] {
  return seen.buttons.filter((button) => button.title === title);
}

function click(button: ButtonProps | undefined): void {
  if (button?.onClick === undefined) throw new Error('no such button');
  button.onClick({} as MouseEvent<HTMLButtonElement>);
}

function typeInto(label: string, value: string): void {
  const input = seen.inputs.get(label);
  if (input?.onChange === undefined) throw new Error(`no input ${label}`);
  input.onChange({ target: { value } } as ChangeEvent<HTMLInputElement>);
}

/** The props of an element a real component returned (to reach its inner control's handler). */
function propsOf<P>(element: ReactElement<P>): P {
  return element.props;
}

beforeEach(() => {
  seen.writes.length = 0;
  seen.buttons.length = 0;
  seen.inputs.clear();
  seen.textInputs.clear();
  seen.selects.clear();
  seen.comboboxes.clear();
});

describe('Login audit page', () => {
  it('shows the three period cards and the table', () => {
    const html = render('');
    expect(html).toContain('Login audit');
    expect(html).toContain('Today: login attempts');
    expect(html).toContain('Last 7 days: login attempts');
    expect(html).toContain('Last 30 days: login attempts');
    for (const total of ['41', '172', '733']) expect(html).toContain(`>${total}<`);
    expect(html).toContain('Successful');
    expect(html).toContain('Locked');
    // Table rows.
    expect(html).toContain('Ravi Kumar');
    expect(html).toContain('ravi@steel.in');
    expect(html).toContain('Ravi Steel Works');
    expect(html).toContain('Wrong password');
    expect(html).toContain('203.0.113.7');
    expect(html).toContain('Chrome on Windows · desktop');
    expect(html).toContain(`href="/platform/organizations/${ORG.id}"`);
    // Without dates in the URL the boxes show the range the API used.
    expect(seen.inputs.get('From date')?.value).toBe('2026-12-10');
    expect(seen.inputs.get('To date')?.value).toBe('2026-12-16');
  });

  it('reads every filter from the URL into the request, and the summary follows the source', () => {
    const url = [
      'from=2026-12-01',
      'to=2026-12-05',
      `companyId=${ORG.id}`,
      'result=failed',
      'source=team',
      'search=ravi',
      'ip=203.0',
      'page=2',
    ].join('&');
    const teamSummary = { ...SUMMARY, today: counts(1, 86, 0) };
    const html = render(url, { summary: teamSummary });
    // The pre-filled answer is found only when the page asks with exactly these filters.
    expect(html).toContain('Ravi Kumar');
    expect(html).toContain('>87<');
    expect(seen.inputs.get('From date')?.value).toBe('2026-12-01');
    expect(seen.inputs.get('To date')?.value).toBe('2026-12-05');
    expect(seen.textInputs.get('User or email')?.value).toBe('ravi');
    expect(seen.textInputs.get('IP address')?.value).toBe('203.0');
    expect(seen.selects.get('result')?.list.state.filters.result).toBe('failed');
    expect(seen.comboboxes.get('companyId')?.urlFilters.values.companyId).toBe(ORG.id);
  });

  describe('each filter writes the URL and goes back to page 1', () => {
    const START = 'page=3&pageSize=100&result=failed';

    it('dates', () => {
      render(START);
      typeInto('From date', '2026-12-01');
      expect(lastWrite().get('from')).toBe('2026-12-01');
      expect(lastWrite().has('page')).toBe(false);
      expect(lastWrite().get('pageSize')).toBe('100');
      expect(lastWrite().get('result')).toBe('failed');
      typeInto('To date', '2026-12-09');
      expect(lastWrite().get('to')).toBe('2026-12-09');
      expect(lastWrite().has('page')).toBe(false);
    });

    it('organization', () => {
      render(START);
      const props = seen.comboboxes.get('companyId');
      const Combobox = seen.actual.UrlFilterCombobox;
      if (props === undefined || Combobox === undefined) throw new Error('no organization filter');
      // <div><OptionsCombobox onChange … /></div>
      type ComboboxElement = ReactElement<{ onChange: (id: string | null) => void }>;
      const combobox = propsOf<{ children: ComboboxElement }>(Combobox(props)).children;
      const { onChange } = propsOf(combobox);
      onChange(ORG.id);
      expect(lastWrite().get('companyId')).toBe(ORG.id);
      expect(lastWrite().has('page')).toBe(false);
      onChange(null);
      expect(lastWrite().has('companyId')).toBe(false);
    });

    it('result and source', () => {
      render(START);
      const Select = seen.actual.ListFilterSelect;
      if (Select === undefined) throw new Error('no select');
      for (const [name, value] of [
        ['result', 'locked'],
        ['source', 'team'],
      ] as const) {
        const props = seen.selects.get(name);
        if (props === undefined) throw new Error(`no ${name} filter`);
        const { onValueChange } = propsOf<{ onValueChange: (value: string) => void }>(
          Select(props),
        );
        onValueChange(value);
        expect(lastWrite().get(name)).toBe(value);
        expect(lastWrite().has('page')).toBe(false);
        // "All …" clears the filter.
        onValueChange('all');
        expect(lastWrite().has(name)).toBe(false);
      }
    });

    it('user or email, and IP', () => {
      render(START);
      seen.textInputs.get('User or email')?.onChange('ravi@steel.in');
      expect(lastWrite().get('search')).toBe('ravi@steel.in');
      expect(lastWrite().has('page')).toBe(false);
      seen.textInputs.get('IP address')?.onChange('203.0');
      expect(lastWrite().get('ip')).toBe('203.0');
      expect(lastWrite().has('page')).toBe(false);
      seen.textInputs.get('IP address')?.onChange('');
      expect(lastWrite().has('ip')).toBe(false);
    });
  });

  describe('cells', () => {
    it('clicking an organization filters by it', () => {
      render('page=2&result=failed');
      const [organization] = byTitle("Show this organization's logins");
      click(organization);
      expect(lastWrite().get('companyId')).toBe(ORG.id);
      expect(lastWrite().get('result')).toBe('failed');
      expect(lastWrite().has('page')).toBe(false);
    });

    it('clicking a user searches by their email; an unknown email by what was typed', () => {
      render('page=2');
      click(byTitle("Show this user's logins")[0]);
      expect(lastWrite().get('search')).toBe(RAVI.email);
      expect(lastWrite().has('page')).toBe(false);
      // The team member's row is a user too.
      click(byTitle("Show this user's logins")[1]);
      expect(lastWrite().get('search')).toBe(TEAM_MEMBER.email);
      click(byTitle("Show this email's logins")[0]);
      expect(lastWrite().get('search')).toBe('stranger@typo.in');
    });

    it('"Unknown email" with the typed email, the badge alone for old rows, the team badge', () => {
      const html = render('');
      expect(html).toContain('stranger@typo.in');
      // Two unknown-email rows (the badge, not the reason line): one with the typed email, one
      // written before the typed email was kept.
      expect(html.match(/data-slot="badge"[^>]*>Unknown email</g)).toHaveLength(2);
      // Only the row with a typed email can be clicked to search by it.
      expect(byTitle("Show this email's logins")).toHaveLength(1);
      expect(html).toMatch(/data-slot="badge"[^>]*>Cipherverse team</);
      expect(html).toContain('Neha Support');
    });
  });
});
