/**
 * Pure parts of the user's announcements: taking a closed banner out of the cached list, and a
 * banner style for every type of the shared fixed list.
 */
import { describe, expect, it } from 'vitest';
import { ANNOUNCEMENT_TYPES, type MyAnnouncement } from '@erp/shared';
import { ANNOUNCEMENT_STYLES } from './announcement-style';
import { withoutAnnouncement } from './announcements.api';

const item = (id: string): MyAnnouncement => ({
  id,
  title: id,
  message: 'm',
  type: 'INFO',
  startsAt: '2026-12-16T04:00:00.000Z',
  endsAt: null,
});

describe('withoutAnnouncement', () => {
  it('drops only the closed banner and keeps the order', () => {
    const data = { items: [item('a'), item('b'), item('c')] };
    expect(withoutAnnouncement(data, 'b')?.items.map((i) => i.id)).toEqual(['a', 'c']);
  });

  it('leaves an unknown id and an empty cache alone', () => {
    const data = { items: [item('a')] };
    expect(withoutAnnouncement(data, 'x')).toEqual(data);
    expect(withoutAnnouncement(undefined, 'a')).toBeUndefined();
  });
});

describe('ANNOUNCEMENT_STYLES', () => {
  it('has a style for every type; warnings and maintenance stand out', () => {
    expect(Object.keys(ANNOUNCEMENT_STYLES).sort()).toEqual(Object.keys(ANNOUNCEMENT_TYPES).sort());
    expect(ANNOUNCEMENT_STYLES.WARNING.variant).toBe('destructive');
    expect(ANNOUNCEMENT_STYLES.MAINTENANCE.variant).toBe('destructive');
    expect(ANNOUNCEMENT_STYLES.INFO.variant).toBe('default');
    expect(ANNOUNCEMENT_STYLES.UPDATE.variant).toBe('default');
  });
});
