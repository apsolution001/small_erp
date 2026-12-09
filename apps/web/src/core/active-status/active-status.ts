/**
 * Active / Inactive records (estate rule): records are deactivated instead of deleted; lists show
 * Active by default with an Active / Inactive / All filter; new-entry dropdowns never offer
 * inactive records.
 */
import type { ActiveFilter } from '@erp/shared';

export const ACTIVE_FILTER_OPTIONS: readonly { value: ActiveFilter; label: string }[] = [
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
  { value: 'all', label: 'All' },
];

/** Texts of the deactivate / activate confirm dialog for one record. */
export function activeToggleTexts(
  isActive: boolean,
  entity: string,
  recordName: string,
): { action: string; pending: string; title: string; description: string } {
  if (isActive) {
    return {
      action: 'Deactivate',
      pending: 'Deactivating…',
      title: `Deactivate ${entity} ${recordName}?`,
      description: `It will no longer be offered when choosing a ${entity}. Records that already use it keep it. You can activate it again at any time.`,
    };
  }
  return {
    action: 'Activate',
    pending: 'Activating…',
    title: `Activate ${entity} ${recordName}?`,
    description: `It will be offered again when choosing a ${entity}.`,
  };
}
