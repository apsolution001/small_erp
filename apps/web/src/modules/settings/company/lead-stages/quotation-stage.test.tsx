/**
 * Company settings → CRM: "Move the lead here when a quotation is created", without a browser
 * (server render, as in `crm-settings-card.test.tsx`). The web tests have no DOM, so the choice is
 * made by calling the handler the page gave its dropdown, and the options of the closed
 * list are drawn after it by plain stand-ins (the real list shows only once it is open).
 */
import type { LeadStage, PermissionKey } from '@erp/shared';
import type { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderPage, testSession } from '@/components/document/document-screen-test-utils';
import { ApiError } from '@/core/api/api-error';
import type * as SearchableSelectModule from '@/core/options/SearchableSelect';
import type { SearchableSelectProps } from '@/core/options/SearchableSelect';
import { leadStageApi } from '@/modules/crm/lead-stage/lead-stage.api';
import { CrmSettingsCard } from './CrmSettingsCard';
import { quotationStage, quotationStageOptions } from './quotation-stage';

const seen = vi.hoisted(() => ({ selects: [] as unknown[] }));

vi.mock('@/core/options/SearchableSelect', async (importOriginal) => {
  const actual = await importOriginal<typeof SearchableSelectModule>();
  const { createElement, Fragment } = await import('react');
  return {
    ...actual,
    SearchableSelect: (props: SearchableSelectProps) => {
      seen.selects.push(props);
      return createElement(
        Fragment,
        null,
        createElement(actual.SearchableSelect, props),
        createElement(
          'div',
          { role: 'listbox' },
          props.options.map((option) =>
            createElement(
              'div',
              { key: option.value, role: 'option', 'data-value': option.value },
              option.label,
            ),
          ),
        ),
      );
    },
  };
});

const LABEL = 'Move the lead here when a quotation is created';
const NO_MOVE = 'Do not move the lead';

function stage(id: string, name: string, overrides: Partial<LeadStage> = {}): LeadStage {
  return {
    id,
    name,
    kind: 'OPEN',
    sortOrder: 1,
    isActive: true,
    isQuotationStage: false,
    leadCount: 0,
    ...overrides,
  };
}

const NEW = stage('1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', 'New', { sortOrder: 1 });
const VISIT = stage('2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e', 'Site visit', {
  sortOrder: 2,
  isActive: false,
});
const PROPOSAL = stage('3c4d5e6f-7a8b-4c9d-8e0f-2a3b4c5d6e7f', 'Proposal', {
  sortOrder: 3,
  isQuotationStage: true,
});
const WON = stage('4d5e6f7a-8b9c-4d0e-9f1a-3b4c5d6e7f8a', 'Won', { kind: 'WON', sortOrder: 4 });
const LOST = stage('5e6f7a8b-9c0d-4e1f-8a2b-4c5d6e7f8a9b', 'Lost', { kind: 'LOST', sortOrder: 5 });
const STAGES = [NEW, VISIT, PROPOSAL, WON, LOST];
const unmarked = STAGES.map((row) => ({ ...row, isQuotationStage: false }));
const EDITOR: PermissionKey[] = ['masters.company.view', 'masters.company.edit'];

function render(stages: LeadStage[] = STAGES, permissions = EDITOR) {
  let client: QueryClient | undefined;
  const html = renderPage(
    '/',
    testSession(permissions),
    [{ path: '/', element: <CrmSettingsCard /> }],
    (queryClient) => {
      client = queryClient;
      queryClient.setQueryData(leadStageApi.keys.list, { items: stages });
    },
  );
  if (client === undefined) throw new Error('The page was not rendered.');
  return { html, client };
}

/** The dropdown with this label: its opening tag and the text it shows ('' when there is none). */
function combobox(html: string, label: string): { tag: string; text: string } {
  const id = new RegExp(`<label[^>]* for="([^"]+)"[^>]*>${label}</label>`).exec(html)?.[1];
  if (id === undefined) return { tag: '', text: '' };
  const found = [...html.matchAll(/(<button[^>]*>)(.*?)<\/button>/gs)].find(
    ([, tag]) => tag?.includes(`id="${id}"`) && tag.includes('role="combobox"'),
  );
  return { tag: found?.[1] ?? '', text: (found?.[2] ?? '').replace(/<[^>]*>/g, '') };
}

const optionTexts = (html: string) =>
  [...html.matchAll(/<div role="option"[^>]*>([^<]*)<\/div>/g)].map((found) => found[1]);

/** Chooses the option with this text, as a click on it would. */
function choose(html: string, text: string): void {
  const value = new RegExp(`<div role="option" data-value="([^"]*)">${text}</div>`).exec(html)?.[1];
  if (value === undefined) throw new Error(`No option "${text}".`);
  const select = seen.selects.at(-1) as SearchableSelectProps | undefined;
  if (select === undefined) throw new Error('The page has no dropdown.');
  select.onChange(value);
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

/** Stands in for the API; the PUTs it got, as `[url, body]`. */
function serveApi(answer: () => Response) {
  const puts: [string, unknown][] = [];
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    if (init.method === 'PUT') puts.push([url, JSON.parse(init.body as string)]);
    return Promise.resolve(answer());
  });
  return puts;
}

beforeEach(() => {
  seen.selects.length = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('quotation stage options', () => {
  it('"Do not move the lead" first, then the active OPEN stages in pipeline order', () => {
    expect(quotationStageOptions(STAGES).map((option) => option.label)).toEqual([
      NO_MOVE,
      'New',
      'Proposal',
    ]);
  });

  it('keeps a marked stage that is inactive, so the saved choice is never blank', () => {
    const stages = STAGES.map((row) =>
      row.id === PROPOSAL.id ? { ...row, isActive: false } : row,
    );
    expect(quotationStage(stages)?.id).toBe(PROPOSAL.id);
    expect(quotationStageOptions(stages).map((option) => option.label)).toEqual([
      NO_MOVE,
      'New',
      'Proposal (inactive)',
    ]);
  });

  it('no marked stage → null', () => {
    expect(quotationStage(unmarked)).toBeNull();
  });
});

describe('quotation stage dropdown', () => {
  it('shows the marked stage and offers only active OPEN stages and "Do not move the lead"', () => {
    const { html } = render();
    expect(combobox(html, LABEL).tag).not.toBe('');
    expect(combobox(html, LABEL).text).toBe('Proposal');
    expect(optionTexts(html)).toEqual([NO_MOVE, 'New', 'Proposal']);
  });

  it('shows "Do not move the lead" when no stage is marked', () => {
    expect(combobox(render(unmarked).html, LABEL).text).toBe(NO_MOVE);
  });

  it('warns when the marked stage is inactive', () => {
    const stages = STAGES.map((row) =>
      row.id === PROPOSAL.id ? { ...row, isActive: false } : row,
    );
    expect(render(stages).html).toContain('The stage Proposal is inactive.');
    expect(render().html).not.toContain('The stage Proposal is inactive.');
  });

  it('a user without company edit reads the stage as text, with no dropdown', () => {
    const { html } = render(STAGES, ['masters.company.view']);
    expect(html).toContain(LABEL);
    expect(html).toContain('>Proposal</p>');
    expect(html).not.toContain('role="combobox"');
    expect(optionTexts(html)).toEqual([]);
    expect(render(unmarked, ['masters.company.view']).html).toContain(`>${NO_MOVE}</p>`);
  });
});

describe('changing the quotation stage', () => {
  it('sends the chosen stage and shows the pipeline the server answers', async () => {
    const answer = {
      items: STAGES.map((row) => ({ ...row, isQuotationStage: row.id === NEW.id })),
    };
    const puts = serveApi(() => json(200, answer));
    const { html, client } = render();
    choose(html, 'New');
    await vi.waitFor(() => {
      expect(client.getQueryData(leadStageApi.keys.list)).toEqual(answer);
    });
    expect(puts).toEqual([['/api/crm/lead-stages/quotation-stage', { stageId: NEW.id }]]);
  });

  it('sends null for "Do not move the lead"', async () => {
    const puts = serveApi(() => json(200, { items: unmarked }));
    const { html } = render();
    choose(html, NO_MOVE);
    await vi.waitFor(() => {
      expect(puts).toEqual([['/api/crm/lead-stages/quotation-stage', { stageId: null }]]);
    });
  });

  it('a refused change leaves the saved choice in place', async () => {
    const puts = serveApi(() =>
      json(403, { error: { code: 'forbidden', message: 'You cannot change this.' } }),
    );
    const { html, client } = render();
    choose(html, 'New');
    await vi.waitFor(() => {
      expect(client.getMutationCache().getAll()[0]?.state.status).toBe('error');
    });
    expect(puts).toHaveLength(1);
    expect(client.getQueryData(leadStageApi.keys.list)).toEqual({ items: STAGES });
  });

  type Save = ReturnType<typeof leadStageApi.useSetQuotationStage>;
  const saveState = (state: Partial<Record<keyof Save, unknown>>) => {
    vi.spyOn(leadStageApi, 'useSetQuotationStage').mockReturnValue({
      isPending: false,
      isError: false,
      error: null,
      mutate: vi.fn(),
      ...state,
    } as unknown as Save);
  };

  it.each([
    [
      'a field error',
      new ApiError(400, 'validation_failed', 'Check the form.', {
        fields: [{ path: 'stageId', message: 'Choose an active open stage.' }],
      }),
      'Choose an active open stage.',
    ],
    ['any other refusal', new ApiError(403, 'forbidden', 'Not allowed.'), 'Not allowed.'],
  ])('shows the server text of %s, with the saved stage still chosen', (_name, error, text) => {
    saveState({ isError: true, error });
    const { html } = render();
    const alert = /<div[^>]*role="alert"[^>]*>.*?<\/div>\s*<\/div>/s.exec(html)?.[0] ?? '';
    expect(alert).toContain(text);
    expect(combobox(html, LABEL).text).toBe('Proposal');
  });

  it('shows the new choice, locked, while it is being saved', () => {
    saveState({ isPending: true, variables: { stageId: NEW.id } });
    const { tag, text } = combobox(render().html, LABEL);
    expect(tag).toContain('disabled=""');
    expect(text).toBe('New');
  });
});
