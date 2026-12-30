/**
 * One run of an email outbox that belongs to organizations: one email per company in turn, so an
 * organization that sends many never holds up the others.
 */

/** Emails one run may send; the rest follow a minute later. */
const BATCH_SIZE = 50;

export interface CompanyOutbox<Row> {
  /** The companies with an email due. */
  companies: () => Promise<string[]>;
  /** Claims the company's next due email. */
  claim: (companyId: string) => Promise<Row | undefined>;
  /** Sends it. False when the mailbox is broken, so the run should stop. */
  deliver: (row: Row) => Promise<boolean>;
}

export async function sendByCompany<Row>(outbox: CompanyOutbox<Row>): Promise<void> {
  let waiting = await outbox.companies();
  let handled = 0;
  while (waiting.length > 0) {
    const more: string[] = [];
    for (const companyId of waiting) {
      if (handled >= BATCH_SIZE) return;
      const row = await outbox.claim(companyId);
      if (row === undefined) continue;
      if (!(await outbox.deliver(row))) return;
      handled += 1;
      more.push(companyId);
    }
    waiting = more;
  }
}
