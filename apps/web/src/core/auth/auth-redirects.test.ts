import type { SessionResponse } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import {
  afterLoginPath,
  changePasswordPath,
  currentTarget,
  HOME_PATH,
  loginPath,
  safeNextPath,
  forgotPasswordPath,
  isPasswordResetState,
  signupPath,
} from './auth-redirects';

function session(mustChangePassword: boolean): SessionResponse {
  return {
    user: {
      id: '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b',
      name: 'Ravi',
      email: 'ravi@shop.com',
      mobile: null,
      mustChangePassword,
    },
    company: {
      id: '5f1d3a2b-8c4e-4d6f-a1b2-c3d4e5f60718',
      name: 'Ravi Steel',
      logoUpdatedAt: null,
    },
    role: null,
    permissions: [],
  };
}

describe('safeNextPath', () => {
  it.each([
    ['/', '/'],
    ['/sales/invoices', '/sales/invoices'],
    ['/sales/invoices?page=2&q=rod', '/sales/invoices?page=2&q=rod'],
    ['/items#stock', '/items#stock'],
    ['/a/../b', '/b'],
    ['/javascript:alert(1)', '/javascript:alert(1)'],
    ['/%E0%A4%85', '/%E0%A4%85'],
  ])('keeps the same-site path %j', (next, expected) => {
    expect(safeNextPath(next)).toBe(expected);
  });

  it.each([
    [null],
    [undefined],
    [''],
    ['sales'],
    ['./sales'],
    [' /sales'],
    ['//evil.com'],
    ['//evil.com/path'],
    ['///evil.com'],
    ['https://evil.com'],
    ['http://evil.com/'],
    ['HTTPS://evil.com'],
    ['javascript:alert(1)'],
    ['data:text/html,<script>alert(1)</script>'],
    ['/\\evil.com'],
    ['\\\\evil.com'],
    ['/\\/evil.com'],
    ['/sales\\..\\x'],
    ['/\t/evil.com'],
    ['/\n/evil.com'],
    ['/%2F%2Fevil.com'],
    ['/%2f%2fevil.com'],
    ['/%5Cevil.com'],
    ['/%5cevil.com'],
    ['/%2F'],
    ['/%E0%A4%A'],
    ['/' + 'a'.repeat(2048)],
  ])('refuses %j and falls back to the dashboard', (next) => {
    expect(safeNextPath(next)).toBe(HOME_PATH);
  });

  it.each([
    ['/login'],
    ['/login?next=/x'],
    ['/signup'],
    ['/forgot-password'],
    ['/change-password'],
    ['/change-password#x'],
  ])('refuses the auth page %j (it would loop)', (next) => {
    expect(safeNextPath(next)).toBe(HOME_PATH);
  });
});

describe('login / sign-up / change-password links', () => {
  it('carries the safe target in ?next=, encoded', () => {
    expect(loginPath('/sales/invoices?page=2')).toBe('/login?next=%2Fsales%2Finvoices%3Fpage%3D2');
    expect(signupPath('/items')).toBe('/signup?next=%2Fitems');
    expect(forgotPasswordPath('/items')).toBe('/forgot-password?next=%2Fitems');
    expect(changePasswordPath('/items')).toBe('/change-password?next=%2Fitems');
  });

  it('leaves ?next= out for the home page and for unsafe targets', () => {
    expect(loginPath(HOME_PATH)).toBe('/login');
    expect(loginPath('')).toBe('/login');
    expect(loginPath('//evil.com')).toBe('/login');
    expect(signupPath('https://evil.com')).toBe('/signup');
    expect(forgotPasswordPath('//evil.com')).toBe('/forgot-password');
    expect(changePasswordPath('/login')).toBe('/change-password');
  });

  it('builds the target from the current location', () => {
    expect(currentTarget({ pathname: '/items', search: '?q=rod', hash: '#top' })).toBe(
      '/items?q=rod#top',
    );
    expect(currentTarget({ pathname: '/login', search: '', hash: '' })).toBe(HOME_PATH);
  });
});

describe('isPasswordResetState', () => {
  it('accepts only the state the password reset sends', () => {
    expect(isPasswordResetState({ passwordReset: true })).toBe(true);
    expect([null, undefined, 'x', {}, { passwordReset: 'yes' }].some(isPasswordResetState)).toBe(
      false,
    );
  });
});

describe('afterLoginPath', () => {
  it('goes to the safe next page, or home', () => {
    expect(afterLoginPath(session(false), '/items')).toBe('/items');
    expect(afterLoginPath(session(false), '//evil.com')).toBe(HOME_PATH);
    expect(afterLoginPath(session(false), null)).toBe(HOME_PATH);
  });

  it('goes to change password first while the password must be changed', () => {
    expect(afterLoginPath(session(true), '/items')).toBe('/change-password?next=%2Fitems');
    expect(afterLoginPath(session(true), 'https://evil.com')).toBe('/change-password');
  });

  it('round-trips: the next read back from the login URL is the original target', () => {
    const url = new URL(loginPath('/sales/invoices?page=2&q=a b'), 'http://app.test');
    expect(safeNextPath(url.searchParams.get('next'))).toBe('/sales/invoices?page=2&q=a%20b');
  });
});
