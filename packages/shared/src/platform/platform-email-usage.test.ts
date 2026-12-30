/** Email usage contract: a label for every kind, and which months may be asked for. */
import { describe, expect, it } from 'vitest';
import {
  emailUsageQuerySchema,
  ORGANIZATION_EMAIL_KINDS,
  organizationEmailKindSchema,
} from './platform-email-usage.js';

describe('email usage', () => {
  it('has a label for every kind', () => {
    expect(Object.keys(ORGANIZATION_EMAIL_KINDS)).toEqual(organizationEmailKindSchema.options);
  });

  it('takes a month or none, and refuses anything else', () => {
    expect(emailUsageQuerySchema.parse({ month: '2026-12' })).toEqual({ month: '2026-12' });
    expect(emailUsageQuerySchema.parse({})).toEqual({});
    for (const month of ['', '2026-13', '2026-00', '2026-1', '2026-12-01']) {
      expect(emailUsageQuerySchema.safeParse({ month }).success, month).toBe(false);
    }
  });
});
