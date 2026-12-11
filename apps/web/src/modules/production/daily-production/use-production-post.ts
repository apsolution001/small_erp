import { useCallback, useState } from 'react';
import {
  postSectionErrors,
  withSectionMessages,
  type SectionLineErrors,
} from './daily-production-form';

const NO_ERRORS: SectionLineErrors = { fgLines: {}, rmLines: {}, scrapLines: {} };

export interface ProductionPost {
  /** Messages of the last refused post, per section and line index (shown under each line). */
  readonly lineErrors: SectionLineErrors;
  /** For `DocumentActions`' `onPost`: rejects with the server's line messages as its message. */
  readonly post: () => Promise<void>;
}

/**
 * Posting a production entry from its View page. A post refused for a line (an item deactivated or
 * given another type since the save) shows the message in the confirm dialog
 * (`Finished goods, line 1: …`) and under the line, where it stays after the dialog closes. Raw
 * material short of stock (`insufficient_stock`) is listed by the dialog itself. A new attempt
 * clears the line messages.
 */
export function useProductionPost(mutateAsync: () => Promise<unknown>): ProductionPost {
  const [lineErrors, setLineErrors] = useState<SectionLineErrors>(NO_ERRORS);

  const post = useCallback(async () => {
    setLineErrors(NO_ERRORS);
    try {
      await mutateAsync();
    } catch (error) {
      setLineErrors(postSectionErrors(error));
      throw withSectionMessages(error);
    }
  }, [mutateAsync]);

  return { lineErrors, post };
}
