/**
 * Server refusals of the inventory screens shown where there is no form to put them under. Pure,
 * unit-tested. Used by `opening-stock/`, `adjustment/` and the reports (their common parent).
 *
 * A `validation_failed` answer carries one message per field (`details.fields`), but its own
 * message is the generic "Some fields are not valid". That is right for a form, whose fields show
 * the messages; it says nothing on a View page (posting a document) or a report (its filters):
 *
 * 1. `postLineErrors`: the messages of a refused post per line, so the View page can show each one
 *    under its line (`lines.2.itemId` → line 3), e.g. the opening stock one-time rule.
 * 2. `withIssueMessages`: the same error with the field messages as its message (`Line 3: …`), so a
 *    confirm dialog or a report's error state names the real problem. Code, status and details are
 *    kept, so nothing that reads them (`stockShortages` …) changes.
 */
import { validationDetailsSchema } from '@erp/shared';
import { ApiError, isApiError } from '@/core/api/api-error';

/** `lines.2`, `lines.2.itemId`, `lines.2.qty` → 2. */
const LINE_PATH = /^lines\.(\d+)(?:\.|$)/;

interface Issue {
  /** Index of the line the message is about; `null` for a header field. */
  readonly line: number | null;
  readonly message: string;
}

function issuesOf(error: unknown): Issue[] {
  if (!isApiError(error) || error.code !== 'validation_failed') return [];
  const details = validationDetailsSchema.safeParse(error.details);
  if (!details.success) return [];
  return details.data.fields.map((field) => {
    const match = LINE_PATH.exec(field.path);
    return { line: match === null ? null : Number(match[1]), message: field.message };
  });
}

/** The first message per line index of a refused action; `{}` for any other error. */
export function postLineErrors(error: unknown): Record<number, string> {
  const lines: Record<number, string> = {};
  for (const issue of issuesOf(error)) {
    if (issue.line !== null) lines[issue.line] ??= issue.message;
  }
  return lines;
}

/**
 * The error with its field messages as the message (`Line 1: ROD-01 already has opening stock …`),
 * each message once; any other error is returned unchanged.
 */
export function withIssueMessages(error: unknown): unknown {
  const issues = issuesOf(error);
  if (!isApiError(error) || issues.length === 0) return error;
  const messages = issues.map((issue) =>
    issue.line === null ? issue.message : `Line ${String(issue.line + 1)}: ${issue.message}`,
  );
  return new ApiError(error.status, error.code, [...new Set(messages)].join(' '), error.details);
}
