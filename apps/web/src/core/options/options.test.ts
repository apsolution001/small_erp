import type { Option } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import { createApiClient } from '../api/client';
import {
  createOptionsSource,
  optionLabel,
  optionsQuery,
  resolveSelectedOption,
  selectableOptions,
} from './options';

const KG: Option = {
  id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b',
  code: 'KG',
  name: 'Kilogram',
  isActive: true,
};
const NOS: Option = {
  id: '5f1d3a2b-8c4e-4d6f-a1b2-c3d4e5f60718',
  code: 'NOS',
  name: 'Numbers',
  isActive: true,
};
const OLD: Option = {
  id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
  code: 'TON',
  name: 'Tonne',
  isActive: false,
};

describe('optionsQuery', () => {
  it('sends the trimmed search and the saved value, leaving empty parts out', () => {
    expect(optionsQuery('', null)).toEqual({});
    expect(optionsQuery('  ste ', null)).toEqual({ q: 'ste' });
    expect(optionsQuery('', KG.id)).toEqual({ include: KG.id });
    expect(optionsQuery('k', '')).toEqual({ q: 'k' });
    expect(optionsQuery('k', KG.id)).toEqual({ q: 'k', include: KG.id });
  });
});

describe('optionLabel', () => {
  it('shows code and name, or the name alone', () => {
    expect(optionLabel(KG)).toBe('KG — Kilogram');
    expect(optionLabel({ code: null, name: '30 days' })).toBe('30 days');
    expect(optionLabel({ code: '', name: 'Cash' })).toBe('Cash');
  });
});

describe('selectableOptions', () => {
  it('never offers an inactive record for a new choice', () => {
    expect(selectableOptions([KG, OLD, NOS], null)).toEqual([KG, NOS]);
  });

  it('keeps the saved inactive value so it stays chosen', () => {
    expect(selectableOptions([KG, OLD, NOS], OLD.id)).toEqual([KG, OLD, NOS]);
  });

  it('drops duplicates (the included value can also match the search)', () => {
    expect(selectableOptions([KG, NOS, KG], KG.id)).toEqual([KG, NOS]);
  });
});

describe('resolveSelectedOption', () => {
  it('finds the saved value in the latest answer', () => {
    expect(resolveSelectedOption(OLD.id, [KG, OLD], null)).toEqual(OLD);
  });

  it('falls back to the option picked last when the answer lacks it', () => {
    expect(resolveSelectedOption(NOS.id, [KG], NOS)).toEqual(NOS);
    expect(resolveSelectedOption(NOS.id, undefined, NOS)).toEqual(NOS);
  });

  it('never shows an option of another id, and nothing for no value', () => {
    expect(resolveSelectedOption(KG.id, [NOS], NOS)).toBeNull();
    expect(resolveSelectedOption(null, [KG], KG)).toBeNull();
    expect(resolveSelectedOption('', [KG], KG)).toBeNull();
  });
});

describe('createOptionsSource', () => {
  it('calls GET <path>/options with q and include, and checks the answer', async () => {
    const calls: string[] = [];
    const client = createApiClient({
      baseUrl: 'http://api.test/api',
      validateResponses: true,
      fetch: (input) => {
        calls.push(input instanceof Request ? input.url : input.toString());
        return Promise.resolve(
          new Response(JSON.stringify({ items: [KG, OLD], truncated: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      },
    });
    const source = createOptionsSource('/masters/uoms', ['masters', 'uom', 'options'], client);
    const answer = await source.fetch(optionsQuery('k', OLD.id), new AbortController().signal);
    expect(answer).toEqual({ items: [KG, OLD], truncated: true });
    expect(calls).toEqual([`http://api.test/api/masters/uoms/options?q=k&include=${OLD.id}`]);
    expect(source.key).toEqual(['masters', 'uom', 'options']);
  });
});
