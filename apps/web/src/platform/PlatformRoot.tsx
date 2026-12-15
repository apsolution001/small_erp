import { QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { Outlet } from 'react-router';
import { createPlatformQueryClient } from './platform-query-client';

/**
 * Root of every `/platform` route: gives the master admin area its own QueryClient (why: see
 * `platform-query-client.ts`). Created once per visit to the area; leaving `/platform` drops it,
 * so nothing of the admin's data stays in memory behind the organization app.
 */
export function PlatformRoot() {
  const [queryClient] = useState(createPlatformQueryClient);
  return (
    <QueryClientProvider client={queryClient}>
      <Outlet />
    </QueryClientProvider>
  );
}
