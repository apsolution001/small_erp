import { useCallback, useState } from 'react';
import { postLineErrors, withIssueMessages } from './inventory-errors';

export interface StockDocumentPost {
  /** Messages of the last refused post, by line index (shown under each line). */
  readonly lineErrors: Readonly<Record<number, string>>;
  /** For `DocumentActions`' `onPost`: rejects with the server's line messages as its message. */
  readonly post: () => Promise<void>;
}

/**
 * Posting an inventory document (opening stock, stock adjustment) from its View page. A post the
 * server refuses with line errors (the opening stock one-time rule, an inactive item, too many
 * decimals) shows them twice: in the confirm dialog (`Line 2: …`) and under the line itself, where
 * they stay after the dialog closes. A new attempt clears them.
 *
 *   const post = useStockDocumentPost(openingStockApi.usePost(id).mutateAsync);
 */
export function useStockDocumentPost(mutateAsync: () => Promise<unknown>): StockDocumentPost {
  const [lineErrors, setLineErrors] = useState<Record<number, string>>({});

  const post = useCallback(async () => {
    setLineErrors({});
    try {
      await mutateAsync();
    } catch (error) {
      setLineErrors(postLineErrors(error));
      throw withIssueMessages(error);
    }
  }, [mutateAsync]);

  return { lineErrors, post };
}
