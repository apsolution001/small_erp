import type { DuplicateMatch } from '@erp/shared';
import { useState } from 'react';
import {
  useContactDuplicates,
  type DuplicateExclude,
  type DuplicateField,
} from './contact-duplicates.api';

/**
 * The duplicate hint of one mobile / email input. The value is checked when the input loses focus
 * (`onBlur`), not on every key, and only when it is not empty. The matches show only while the
 * input still holds the checked value: typing again hides them until the next blur.
 *
 *   const duplicates = useDuplicateCheck('mobile', value, exclude);
 *   <Input value={value} onBlur={() => { field.handleBlur(); duplicates.onBlur(); }} />
 *   <DuplicateWarning matches={duplicates.matches} />
 */
export function useDuplicateCheck(
  field: DuplicateField,
  value: string | null | undefined,
  exclude: DuplicateExclude | null,
): { readonly onBlur: () => void; readonly matches: readonly DuplicateMatch[] } {
  const current = (value ?? '').trim();
  const [checked, setChecked] = useState('');
  const matches = useContactDuplicates(field, checked === current ? checked : '', exclude);
  return {
    onBlur: () => {
      setChecked(current);
    },
    matches,
  };
}
