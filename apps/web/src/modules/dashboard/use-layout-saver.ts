/**
 * Saves the dashboard layout while the user arranges it, through one save queue per dashboard
 * (`layout-save-queue.ts`: debounced, one request at a time, newest wins). A layout still waiting
 * when the dashboard unmounts is sent at once (the request outlives the component). A failed save
 * keeps the layout on screen and sets `failed` (the user can retry).
 */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { saveDashboardLayout } from './dashboard.api';
import type { DashboardItems } from './dashboard-grid';
import { createSaveQueue, type SaveQueue } from './layout-save-queue';

export const SAVE_DELAY_MS = 800;

export interface LayoutSaver extends Omit<SaveQueue<DashboardItems>, 'hasWaiting'> {
  failed: boolean;
}

export function useLayoutSaver(): LayoutSaver {
  const queryClient = useQueryClient();
  const [failed, setFailed] = useState(false);
  const [queue] = useState(() =>
    createSaveQueue<DashboardItems>({
      save: (items) => saveDashboardLayout(queryClient, items),
      delayMs: SAVE_DELAY_MS,
      onFailedChange: setFailed,
    }),
  );

  useEffect(
    () => () => {
      if (queue.hasWaiting()) queue.flush();
    },
    [queue],
  );

  return {
    schedule: queue.schedule,
    flush: queue.flush,
    settle: queue.settle,
    retry: queue.retry,
    failed,
  };
}
