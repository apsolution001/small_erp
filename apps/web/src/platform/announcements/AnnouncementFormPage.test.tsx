/**
 * The announcement page's life-cycle button, rendered to HTML from a pre-filled cache (no DOM, like
 * the other screen tests): Delete only for a SCHEDULED announcement (never shown), End now only for
 * an ACTIVE one, nothing for an ENDED one (read-only).
 */
import { describe, expect, it } from 'vitest';
import type { AnnouncementStatus, PlatformAnnouncement } from '@erp/shared';
import { renderPage, testSession } from '@/components/document/document-screen-test-utils';
import { ANNOUNCEMENT_PATHS, announcementKeys } from './announcements.api';
import { AnnouncementDetailPage } from './AnnouncementFormPage';

const ID = '0b9a4c8e-6c2f-4f7e-9d43-0f6a3c1d2e5b';

function announcement(status: AnnouncementStatus): PlatformAnnouncement {
  return {
    id: ID,
    title: 'Planned maintenance',
    message: 'The app is down on Sunday 2–3 AM.',
    type: 'MAINTENANCE',
    audience: 'ALL',
    organizationCount: 0,
    organizations: [],
    startsAt: '2026-12-20T04:00:00.000Z',
    endsAt: status === 'ENDED' ? '2026-12-21T04:00:00.000Z' : null,
    status,
    createdAt: '2026-12-16T04:00:00.000Z',
    updatedAt: '2026-12-16T04:00:00.000Z',
  };
}

function render(status: AnnouncementStatus): string {
  return renderPage(
    ANNOUNCEMENT_PATHS.detail(ID),
    testSession([]),
    [{ path: `${ANNOUNCEMENT_PATHS.list}/:id`, element: <AnnouncementDetailPage /> }],
    (client) => {
      client.setQueryData(announcementKeys.detail(ID), announcement(status));
    },
  );
}

/** The text of a button, after its icon. */
const button = (label: string) => new RegExp(`<button[^>]*>(?:<svg.*?</svg>)?${label}</button>`);

describe('AnnouncementDetailPage actions', () => {
  it('shows Delete for a scheduled announcement, and no End now', () => {
    const html = render('SCHEDULED');
    expect(html).toContain('Planned maintenance');
    expect(html).toMatch(button('Delete'));
    expect(html).not.toMatch(button('End now'));
  });

  it('shows End now for an active announcement, and no Delete', () => {
    const html = render('ACTIVE');
    expect(html).toMatch(button('End now'));
    expect(html).not.toMatch(button('Delete'));
  });

  it('shows neither for an ended announcement (read-only)', () => {
    const html = render('ENDED');
    expect(html).toContain('can no longer be changed');
    expect(html).not.toMatch(button('Delete'));
    expect(html).not.toMatch(button('End now'));
  });
});
