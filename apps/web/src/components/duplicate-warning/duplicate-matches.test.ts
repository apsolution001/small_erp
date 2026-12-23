import type { DuplicateMatch } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import { contactDuplicatesKeys } from './contact-duplicates.api';
import { duplicateMatchLabel, duplicateMatchPath } from './duplicate-matches';

const ID = '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b';
const OWNER = '1c0b5d9f-7d3a-4a8f-8e54-1a7b4d2e3f6c';

function match(overrides: Partial<DuplicateMatch>): DuplicateMatch {
  return {
    type: 'CUSTOMER',
    id: ID,
    name: 'Acme Traders',
    code: 'CUS-0001',
    owner: null,
    isActive: true,
    ...overrides,
  };
}

describe('duplicateMatchLabel', () => {
  it('names a customer or supplier with its kind and code', () => {
    expect(duplicateMatchLabel(match({}))).toBe('Acme Traders (Customer CUS-0001)');
    expect(
      duplicateMatchLabel(match({ type: 'SUPPLIER', name: 'Shree Steels', code: 'SUP-0002' })),
    ).toBe('Shree Steels (Supplier SUP-0002)');
  });

  it('names a lead by its kind only (a lead has no code)', () => {
    expect(duplicateMatchLabel(match({ type: 'LEAD', name: 'Meena Shah', code: null }))).toBe(
      'Meena Shah (Lead)',
    );
  });

  it('names a contact person with its owner', () => {
    expect(
      duplicateMatchLabel(
        match({
          type: 'CONTACT_PERSON',
          name: 'Ravi Patel',
          code: null,
          owner: { type: 'SUPPLIER', id: OWNER, name: 'Shree Steels' },
        }),
      ),
    ).toBe('Ravi Patel (Contact person of Shree Steels)');
  });

  it('marks an inactive customer, supplier or contact person "(inactive)"', () => {
    expect(duplicateMatchLabel(match({ isActive: false }))).toBe(
      'Acme Traders (Customer CUS-0001) (inactive)',
    );
    expect(
      duplicateMatchLabel(
        match({
          type: 'CONTACT_PERSON',
          name: 'Ravi Patel',
          code: null,
          owner: { type: 'CUSTOMER', id: OWNER, name: 'Acme Traders' },
          isActive: false,
        }),
      ),
    ).toBe('Ravi Patel (Contact person of Acme Traders) (inactive)');
  });
});

describe('duplicateMatchPath', () => {
  it.each([
    ['CUSTOMER', `/masters/customers/${ID}`],
    ['SUPPLIER', `/masters/suppliers/${ID}`],
    ['LEAD', `/crm/leads/${ID}`],
    ['CONTACT_PERSON', `/masters/contact-persons/${ID}`],
  ] as const)('opens a %s on its View page', (type, path) => {
    expect(duplicateMatchPath(match({ type }))).toBe(path);
  });
});

describe('contactDuplicatesKeys', () => {
  it('caches each field, value and exclusion on its own', () => {
    expect(contactDuplicatesKeys.check('mobile', '9876543210', null)).toEqual([
      'masters',
      'contact-duplicates',
      'mobile',
      '9876543210',
      null,
      null,
    ]);
    expect(contactDuplicatesKeys.check('email', 'a@b.in', { type: 'LEAD', id: ID })).toEqual([
      'masters',
      'contact-duplicates',
      'email',
      'a@b.in',
      'LEAD',
      ID,
    ]);
  });
});
