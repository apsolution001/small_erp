/**
 * Title, description and Save label of a document form, which depend on the company's posting
 * setting (`use-sales-posting.ts`, `use-purchase-posting.ts`) and on the document being edited.
 * Pure, unit-tested.
 */

/** The words of one document. */
export interface DocumentFormWords {
  /** Lower case: "quotation", "goods receipt". */
  readonly entity: string;
  /** What a posted one is called: "sent", "confirmed", "posted". */
  readonly posted: string;
  /** Posting required: what saving does and when to post. */
  readonly draftNote: string;
  /** Posting not required: what saving does. */
  readonly savedNote: string;
}

export interface DocumentFormTexts {
  readonly title: string;
  readonly description: string;
  readonly saveLabel: string;
}

/**
 * - posting required: "Save draft", posted later from the View page
 * - not required: saving a new document or an older draft posts it
 * - an already posted document (`editable`): saving changes it, whatever the setting is now
 */
export function documentFormTexts(
  words: DocumentFormWords,
  record: { readonly status: string; readonly number: string | null } | null,
  postingRequired: boolean,
): DocumentFormTexts {
  const { entity, posted } = words;
  if (record !== null && record.status !== 'DRAFT') {
    return {
      title: `Edit ${entity} ${record.number ?? ''}`.trimEnd(),
      description: `This ${entity} is already ${posted}. Your changes apply as soon as you save.`,
      saveLabel: `Save ${entity}`,
    };
  }
  return {
    title: record === null ? `New ${entity}` : `Edit draft ${entity}`,
    description: postingRequired ? words.draftNote : words.savedNote,
    saveLabel: postingRequired ? 'Save draft' : `Save ${entity}`,
  };
}
