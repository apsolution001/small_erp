/**
 * Announcement contract rules: status from the dates, which ones can be deleted, and the input
 * schema (lengths, plain text, audience, organizations de-duplicated / dropped for ALL, empty
 * dates, end after start).
 */
import { describe, expect, it } from 'vitest';
import {
  announcementInputSchema,
  announcementStatus,
  canDeleteAnnouncement,
} from './platform-announcements.js';

const ORG_A = '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b';
const ORG_B = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';

const valid = {
  title: 'New reports',
  message: 'Line one\nLine two',
  type: 'UPDATE',
  audience: 'ALL',
};

function issuePaths(input: unknown): string[] {
  const result = announcementInputSchema.safeParse(input);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'));
}

describe('announcementStatus', () => {
  const now = new Date('2026-12-16T10:00:00Z');
  const at = (iso: string) => new Date(iso);

  it('is scheduled before the start, active from the start, ended from the end', () => {
    expect(announcementStatus({ startsAt: at('2026-12-16T10:00:01Z'), endsAt: null }, now)).toBe(
      'SCHEDULED',
    );
    expect(announcementStatus({ startsAt: now, endsAt: null }, now)).toBe('ACTIVE');
    expect(
      announcementStatus(
        { startsAt: at('2026-12-15T00:00:00Z'), endsAt: at('2026-12-16T10:00:01Z') },
        now,
      ),
    ).toBe('ACTIVE');
    expect(announcementStatus({ startsAt: at('2026-12-15T00:00:00Z'), endsAt: now }, now)).toBe(
      'ENDED',
    );
  });
});

describe('canDeleteAnnouncement', () => {
  it('allows only a scheduled (never shown) announcement', () => {
    expect(canDeleteAnnouncement('SCHEDULED')).toBe(true);
    expect(canDeleteAnnouncement('ACTIVE')).toBe(false);
    expect(canDeleteAnnouncement('ENDED')).toBe(false);
  });
});

describe('announcementInputSchema', () => {
  it('accepts a minimal announcement: start and end empty', () => {
    const parsed = announcementInputSchema.parse({ ...valid, startsAt: '', endsAt: '' });
    expect(parsed.startsAt).toBeUndefined();
    expect(parsed.endsAt).toBeNull();
    expect(parsed.organizationIds).toEqual([]);
    expect(parsed.message).toBe('Line one\nLine two');
  });

  it('trims and limits the title and message', () => {
    expect(announcementInputSchema.parse({ ...valid, title: '  Hi  ' }).title).toBe('Hi');
    expect(issuePaths({ ...valid, title: '' })).toContain('title');
    expect(issuePaths({ ...valid, title: 'x'.repeat(121) })).toContain('title');
    expect(issuePaths({ ...valid, title: 'x'.repeat(120) })).toEqual([]);
    expect(issuePaths({ ...valid, message: 'x'.repeat(1001) })).toContain('message');
    expect(issuePaths({ ...valid, message: '   ' })).toContain('message');
  });

  it('allows only plain text: one-line title, no control characters', () => {
    expect(issuePaths({ ...valid, title: 'a\nb' })).toContain('title');
    expect(issuePaths({ ...valid, message: 'a\u0000b' })).toContain('message');
    expect(issuePaths({ ...valid, message: 'tab\there' })).toEqual([]);
  });

  it('refuses a type or audience outside the fixed lists', () => {
    expect(issuePaths({ ...valid, type: 'PROMO' })).toContain('type');
    expect(issuePaths({ ...valid, audience: 'SOME' })).toContain('audience');
  });

  it('needs organizations for SELECTED, de-duplicates them, and drops them for ALL', () => {
    expect(issuePaths({ ...valid, audience: 'SELECTED' })).toContain('organizationIds');
    const selected = announcementInputSchema.parse({
      ...valid,
      audience: 'SELECTED',
      organizationIds: [ORG_A, ORG_B, ORG_A],
    });
    expect(selected.organizationIds).toEqual([ORG_A, ORG_B]);
    const all = announcementInputSchema.parse({ ...valid, organizationIds: [ORG_A] });
    expect(all.organizationIds).toEqual([]);
    expect(issuePaths({ ...valid, audience: 'SELECTED', organizationIds: ['x'] })).toContain(
      'organizationIds.0',
    );
  });

  it('needs the end after the start when both are given', () => {
    const startsAt = '2026-12-16T10:00:00.000Z';
    expect(issuePaths({ ...valid, startsAt, endsAt: startsAt })).toContain('endsAt');
    expect(issuePaths({ ...valid, startsAt, endsAt: '2026-12-16T09:00:00.000Z' })).toContain(
      'endsAt',
    );
    expect(issuePaths({ ...valid, startsAt, endsAt: '2026-12-16T11:00:00+05:30' })).toContain(
      'endsAt',
    );
    expect(issuePaths({ ...valid, startsAt, endsAt: '2026-12-16T16:00:00+05:30' })).toEqual([]);
    expect(issuePaths({ ...valid, startsAt: 'tomorrow' })).toContain('startsAt');
  });
});
