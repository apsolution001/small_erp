import { describe, expect, it } from 'vitest';
import { contactDuplicatesQuerySchema } from './contact-duplicates.js';

const ID = '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b';

describe('contactDuplicatesQuerySchema (lenient values)', () => {
  it('normalises a mobile and an email the way the forms save them', () => {
    expect(
      contactDuplicatesQuerySchema.parse({ mobile: '+91 98765-43210', email: ' Ravi@Shop.IN ' }),
    ).toEqual({ mobile: '9876543210', email: 'ravi@shop.in' });
  });

  it.each([
    ['missing', {}],
    ['empty', { mobile: '', email: '' }],
    ['blank', { mobile: '   ', email: '  ' }],
    ['invalid', { mobile: '12345', email: 'not-an-email' }],
    ['letters', { mobile: 'abcdefghij', email: '@' }],
  ])('turns a %s value into null instead of an error', (_label, query) => {
    const parsed = contactDuplicatesQuerySchema.safeParse(query);
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual({ mobile: null, email: null });
  });

  it('keeps one valid field when the other is invalid', () => {
    expect(contactDuplicatesQuerySchema.parse({ mobile: 'x', email: 'a@b.in' })).toEqual({
      mobile: null,
      email: 'a@b.in',
    });
  });

  it('accepts an exclusion of a known type with a uuid', () => {
    expect(
      contactDuplicatesQuerySchema.parse({ excludeType: 'CONTACT_PERSON', excludeId: ID }),
    ).toMatchObject({ excludeType: 'CONTACT_PERSON', excludeId: ID });
  });

  it('is strict about the exclusion: an unknown type or a malformed id is an error', () => {
    expect(contactDuplicatesQuerySchema.safeParse({ excludeType: 'ITEM' }).success).toBe(false);
    expect(contactDuplicatesQuerySchema.safeParse({ excludeId: 'nope' }).success).toBe(false);
  });
});
