/**
 * Title, description and Save label of the quotation and sales order forms, which depend on the
 * company's posting setting (`use-sales-posting.ts`) and on the document being edited. Pure,
 * unit-testable.
 */

/** The words of one document, e.g. `{ entity: 'quotation', posted: 'sent', postWhen: … }`. */
export interface SalesFormWords {
  /** Lower case: "quotation", "sales order". */
  readonly entity: string;
  /** What a posted one is called: "sent", "confirmed". */
  readonly posted: string;
  /** When to post a draft: "when it is final". */
  readonly postWhen: string;
}

export interface SalesFormTexts {
  readonly title: string;
  readonly description: string;
  readonly saveLabel: string;
}

/**
 * - posting required: "Save draft", posted later from the View page
 * - not required: saving a new document or an older draft posts it
 * - an already posted document (`editable`): saving changes it, whatever the setting is now
 */
export function salesFormTexts(
  words: SalesFormWords,
  record: { readonly status: string; readonly number: string | null } | null,
  postingRequired: boolean,
): SalesFormTexts {
  const { entity, posted, postWhen } = words;
  if (record !== null && record.status !== 'DRAFT') {
    return {
      title: `Edit ${entity} ${record.number ?? ''}`.trimEnd(),
      description: `This ${entity} is already ${posted}. Your changes apply as soon as you save.`,
      saveLabel: `Save ${entity}`,
    };
  }
  const title = record === null ? `New ${entity}` : `Edit draft ${entity}`;
  if (postingRequired) {
    return {
      title,
      description: `Saved as a draft. Post it ${postWhen}: it then gets its number.`,
      saveLabel: 'Save draft',
    };
  }
  return {
    title,
    description: `Saving gives it its number and marks it ${posted}.`,
    saveLabel: `Save ${entity}`,
  };
}
