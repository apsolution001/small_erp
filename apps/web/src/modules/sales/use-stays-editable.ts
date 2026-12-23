import { useState } from 'react';

/**
 * Whether an Edit page shows its form: once the document was editable, the form stays open. A
 * background refetch that answers "no longer editable" (someone made its sales order, posted it …)
 * must not close the form and lose what the user typed; the API refuses the save and the form shows
 * that message. Use it in a component keyed by the document's id.
 */
export function useStaysEditable(editable: boolean): boolean {
  const [opened, setOpened] = useState(editable);
  // Opened from an older cached copy that was not editable: the fresh answer opens the form.
  if (editable && !opened) setOpened(true);
  return opened || editable;
}
