/** The Templates button next to "New production entry" on the list page: only with create. */
import type { PermissionKey } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import {
  pageText,
  renderPage,
  testSession,
} from '@/components/document/document-screen-test-utils';
import { DailyProductionListPage } from '../DailyProductionListPage';

const URL = '/production/daily-production';

const shown = (...permissions: PermissionKey[]) =>
  pageText(
    renderPage(URL, testSession(permissions), [
      { path: URL, element: <DailyProductionListPage /> },
    ]),
  );

describe('Templates button', () => {
  it('is right of the New button for a user who can create an entry', () => {
    expect(shown('production.dailyProduction.view', 'production.dailyProduction.create')).toContain(
      'New production entry Templates',
    );
  });

  it('is hidden from a view-only user', () => {
    const text = shown('production.dailyProduction.view');
    expect(text).toContain('Daily production');
    expect(text).not.toContain('Templates');
  });
});
