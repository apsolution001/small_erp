import { describe, expect, it } from 'vitest';
import {
  RETURN_TO_PARAM,
  readReturnTo,
  returnPathOf,
  safeReturnPath,
  setReturnTo,
  withReturnTo,
} from './return-to';

const LEAD = '/crm/leads/0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b';

describe('safeReturnPath', () => {
  it.each([
    [`${LEAD}?page=2`, `${LEAD}?page=2`],
    ['/crm/leads', '/crm/leads'],
    ['/', '/'],
    ['/masters/customers?q=a%20b&page=3#list', '/masters/customers?q=a%20b&page=3#list'],
  ])('accepts the app path %s', (value, expected) => {
    expect(safeReturnPath(value)).toBe(expected);
  });

  it('normalizes the path it accepts (dot segments, spaces)', () => {
    expect(safeReturnPath('/crm/leads/../activities')).toBe('/crm/activities');
    expect(safeReturnPath('/crm/a b')).toBe('/crm/a%20b');
  });

  it.each([
    ['protocol-relative', '//evil.com'],
    ['protocol-relative with path', '//evil.com/crm/leads'],
    ['backslash host', '/\\evil.com'],
    ['backslash inside', '/a\\b'],
    ['absolute URL', 'https://x'],
    ['absolute URL of another site', 'https://evil.com/crm/leads'],
    ['javascript scheme', 'javascript:alert(1)'],
    ['data scheme', 'data:text/html,hi'],
    ['relative path', 'crm/leads'],
    ['leading space', ' /crm/leads'],
    ['empty', ''],
    ['newline', '/crm\n/leads'],
    ['newline before a host', '/\n/evil.com'],
    ['carriage return', '/crm\r'],
    ['tab', '/\t/evil.com'],
    ['NUL', '/crm\u0000'],
    ['DEL', '/crm\u007f'],
  ])('rejects %s', (_label, value) => {
    expect(safeReturnPath(value)).toBeNull();
  });

  it('rejects null and undefined', () => {
    expect(safeReturnPath(null)).toBeNull();
    expect(safeReturnPath(undefined)).toBeNull();
  });

  it('keeps an encoded %0a encoded: it stays a path of this app, never a new line', () => {
    expect(safeReturnPath('/%0a/evil.com')).toBe('/%0a/evil.com');
    expect(safeReturnPath('/crm/leads?q=%0A')).toBe('/crm/leads?q=%0A');
  });

  it('accepts 2048 characters, rejects one more', () => {
    const at = `/${'a'.repeat(2047)}`;
    expect(safeReturnPath(at)).toBe(at);
    expect(safeReturnPath(`${at}a`)).toBeNull();
  });
});

describe('readReturnTo', () => {
  it('reads the decoded parameter and checks it', () => {
    const encoded = encodeURIComponent(`${LEAD}?page=2`);
    expect(readReturnTo(new URLSearchParams(`${RETURN_TO_PARAM}=${encoded}`))).toBe(
      `${LEAD}?page=2`,
    );
  });

  it('rejects a parameter that decodes to another site or a control character', () => {
    expect(readReturnTo(new URLSearchParams('returnTo=%2F%2Fevil.com'))).toBeNull();
    expect(readReturnTo(new URLSearchParams('returnTo=%2F%5Cevil.com'))).toBeNull();
    // `%0A` in the URL is a real newline once URLSearchParams decodes it.
    expect(readReturnTo(new URLSearchParams('returnTo=%2F%0A%2Fevil.com'))).toBeNull();
    expect(readReturnTo(new URLSearchParams('returnTo=https%3A%2F%2Fevil.com'))).toBeNull();
    expect(readReturnTo(new URLSearchParams('returnTo=javascript%3Aalert(1)'))).toBeNull();
  });

  it('is null without the parameter or when it is empty', () => {
    expect(readReturnTo(new URLSearchParams(''))).toBeNull();
    expect(readReturnTo(new URLSearchParams('returnTo='))).toBeNull();
  });
});

describe('setReturnTo', () => {
  it('adds returnTo to a plain path', () => {
    expect(setReturnTo('/masters/contact-persons/new', LEAD)).toBe(
      `/masters/contact-persons/new?returnTo=${encodeURIComponent(LEAD)}`,
    );
  });

  it('keeps an existing query, and puts returnTo before the hash', () => {
    expect(setReturnTo('/crm/activities/new?leadId=7', '/crm/leads/7')).toBe(
      '/crm/activities/new?leadId=7&returnTo=%2Fcrm%2Fleads%2F7',
    );
    expect(setReturnTo('/crm/activities?status=DONE#list', '/crm/leads')).toBe(
      '/crm/activities?status=DONE&returnTo=%2Fcrm%2Fleads#list',
    );
    expect(setReturnTo('/crm/activities#list', '/crm/leads')).toBe(
      '/crm/activities?returnTo=%2Fcrm%2Fleads#list',
    );
  });

  it('replaces a returnTo already on the path (never two)', () => {
    const result = setReturnTo('/x?returnTo=%2Fold&a=1', '/new');
    expect(new URLSearchParams(result.split('?')[1]).getAll(RETURN_TO_PARAM)).toEqual(['/new']);
    expect(result).toBe('/x?returnTo=%2Fnew&a=1');
  });

  it('leaves the path unchanged for an unsafe or missing page to return to', () => {
    expect(setReturnTo('/crm/activities/new', '//evil.com')).toBe('/crm/activities/new');
    expect(setReturnTo('/crm/activities/new', 'https://evil.com')).toBe('/crm/activities/new');
    expect(setReturnTo('/crm/activities/new', null)).toBe('/crm/activities/new');
  });
});

describe('returnPathOf and withReturnTo', () => {
  it('is the current path with its search', () => {
    expect(returnPathOf({ pathname: '/crm/leads', search: '?page=2&q=steel' })).toBe(
      '/crm/leads?page=2&q=steel',
    );
    expect(returnPathOf({ pathname: LEAD, search: '' })).toBe(LEAD);
  });

  it('strips its own returnTo so URLs never nest', () => {
    expect(returnPathOf({ pathname: LEAD, search: '?returnTo=%2Fcrm%2Fleads&tab=timeline' })).toBe(
      `${LEAD}?tab=timeline`,
    );
    expect(returnPathOf({ pathname: LEAD, search: '?returnTo=%2Fcrm%2Fleads' })).toBe(LEAD);
  });

  it('builds a link back to the opening page, one level only', () => {
    const link = withReturnTo('/masters/contact-persons/new?ownerType=LEAD', {
      pathname: LEAD,
      search: '?returnTo=%2Fcrm%2Fleads',
    });
    expect(link).toBe(
      `/masters/contact-persons/new?ownerType=LEAD&returnTo=${encodeURIComponent(LEAD)}`,
    );
    const back = new URLSearchParams(link.split('?')[1]).get(RETURN_TO_PARAM);
    expect(back).toBe(LEAD);
    expect(back).not.toContain('returnTo');
  });
});
