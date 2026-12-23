/**
 * The closed searchable dropdown as the server renderer writes it: the chosen label or the
 * placeholder, its accessible name and its states. The list itself opens only in a real browser.
 */
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { pageText } from '@/components/document/document-screen-test-utils';
import { matchesSearch } from '../forms/select-options';
import { SearchableSelect, type SearchableSelectProps } from './SearchableSelect';

const OPTIONS = [
  { value: 'RM', label: 'Raw material' },
  { value: 'FG', label: 'Finished good' },
];

const html = (props: Partial<SearchableSelectProps> = {}) =>
  renderToString(<SearchableSelect value="" onChange={vi.fn()} options={OPTIONS} {...props} />);
const text = (props?: Partial<SearchableSelectProps>) => pageText(html(props));

/** The opening tag of the button. */
function button(props?: Partial<SearchableSelectProps>): string {
  const tag = /<button[^>]*>/.exec(html(props))?.[0];
  if (tag === undefined) throw new Error('The dropdown has no button.');
  return tag;
}

describe('SearchableSelect', () => {
  it('shows the label of the chosen option, and not the closed list', () => {
    expect(text({ value: 'FG', placeholder: 'Choose a type' })).toBe('Finished good');
  });

  it('shows the placeholder while nothing, or a value not in the list, is chosen', () => {
    expect(text()).toBe('Choose…');
    expect(text({ placeholder: 'Choose a type' })).toBe('Choose a type');
    expect(text({ value: 'SCRAP', placeholder: 'Choose a type' })).toBe('Choose a type');
  });

  it('is a closed combobox a label can point at, or that names itself', () => {
    const tag = button({ id: 'itemType', name: 'itemType', 'aria-label': 'Item type' });
    expect(tag).toContain('role="combobox"');
    expect(tag).toContain('aria-expanded="false"');
    expect(tag).toContain(' id="itemType"');
    expect(tag).toContain(' name="itemType"');
    expect(tag).toContain('aria-label="Item type"');
    // Never submits the form it is in.
    expect(tag).toContain('type="button"');
  });

  it('is disabled only when told to', () => {
    expect(button({ disabled: true })).toContain(' disabled=""');
    expect(button()).not.toContain(' disabled=""');
  });

  it('marks required and invalid, and points at its message', () => {
    const tag = button({ required: true, invalid: true, describedBy: 'itemType-error' });
    expect(tag).toContain('aria-required="true"');
    expect(tag).toContain('aria-invalid="true"');
    expect(tag).toContain('aria-describedby="itemType-error"');

    const plain = button();
    for (const attribute of ['aria-required=', 'aria-invalid=', 'aria-describedby=']) {
      expect(plain).not.toContain(attribute);
    }
  });
});

describe('matchesSearch', () => {
  const LABEL = '27 — Maharashtra';

  it('finds every typed word, in any order and letter case', () => {
    for (const search of ['maha', 'MAHA', '27', 'rashtra 27', '  maha  ']) {
      expect(matchesSearch(LABEL, search), search).toBe(true);
    }
  });

  it('keeps everything while nothing is typed, and drops a label missing one word', () => {
    expect(matchesSearch(LABEL, '')).toBe(true);
    expect(matchesSearch(LABEL, '   ')).toBe(true);
    expect(matchesSearch(LABEL, 'maha 24')).toBe(false);
    expect(matchesSearch(LABEL, 'gujarat')).toBe(false);
  });
});
