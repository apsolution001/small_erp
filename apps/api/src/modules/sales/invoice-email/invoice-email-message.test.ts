/** The words of the invoice email and what a failed try changes (pure, no database). */
import { describe, expect, it } from 'vitest';
import { EmailError, EmailNotConfiguredError } from '../../../core/email/email.js';
import { invoiceEmailFailureOutcome } from './invoice-email-outbox.js';
import { invoiceEmailMessage, type InvoiceEmailFacts } from './invoice-email-message.js';

const FACTS: InvoiceEmailFacts = {
  toEmail: 'accounts@pune.com',
  customerName: 'Pune Engineering',
  number: 'INV-1226-0007',
  documentDate: '2026-12-09',
  dueDate: '2027-01-08',
  grandTotal: '112750.50',
  balanceDue: null,
  company: { name: 'Ravi Steel', phone: '9876543210', email: 'sales@ravi.com' },
  pdf: { fileName: 'INV-1226-0007.pdf', bytes: Buffer.from('%PDF') },
};

describe('invoice email message', () => {
  it('names the invoice, the amount and the due date, with the PDF attached', () => {
    const message = invoiceEmailMessage(FACTS);
    expect(message.to).toEqual([{ address: 'accounts@pune.com' }]);
    expect(message.subject).toBe('Invoice INV-1226-0007 from Ravi Steel');
    for (const body of [message.html, message.text ?? '']) {
      expect(body).toContain('Dear Pune Engineering');
      expect(body).toContain('invoice INV-1226-0007 dated 09 Dec 2026 for ₹1,12,750.50');
      expect(body).toContain('Payment is due by 08 Jan 2027.');
      expect(body).toContain('9876543210, sales@ravi.com');
    }
    expect(message.attachments).toEqual([
      {
        fileName: 'INV-1226-0007.pdf',
        contentType: 'application/pdf',
        content: FACTS.pdf.bytes,
      },
    ]);
  });

  it('a reply goes to the company, or nowhere special when it has no email', () => {
    expect(invoiceEmailMessage(FACTS).replyTo).toEqual({
      address: 'sales@ravi.com',
      name: 'Ravi Steel',
    });
    const message = invoiceEmailMessage({
      ...FACTS,
      company: { name: 'Ravi Steel', phone: null, email: null },
    });
    expect(message.replyTo).toBeUndefined();
    expect(message.text).not.toContain('contact us');
  });

  it('leaves the due date out when there is none', () => {
    expect(invoiceEmailMessage({ ...FACTS, dueDate: null }).text).not.toContain('Payment is due');
  });

  it('a reminder says it is overdue and what is still owed, with the PDF attached', () => {
    const message = invoiceEmailMessage({ ...FACTS, balanceDue: '50000.00' });
    expect(message.subject).toBe('Payment reminder: invoice INV-1226-0007 from Ravi Steel');
    for (const body of [message.html, message.text ?? '']) {
      expect(body).toContain('payment for invoice INV-1226-0007 dated 09 Dec 2026 is overdue');
      expect(body).toContain('It was due on 08 Jan 2027.');
      expect(body).toContain('Balance due: ₹50,000.00 (invoice total ₹1,12,750.50)');
      expect(body).not.toContain('Please find attached');
    }
    expect(message.attachments).toHaveLength(1);
  });

  it('escapes names in the HTML', () => {
    const { html } = invoiceEmailMessage({ ...FACTS, customerName: '<script>x</script> & Co' });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt; &amp; Co');
  });
});

describe('a failed try', () => {
  const NOW = new Date('2026-12-30T06:00:00Z');

  it('waits and tries again when the mail server was busy', () => {
    expect(invoiceEmailFailureOutcome(new EmailError('busy', true), 0, NOW)).toEqual({
      attempts: 1,
      lastError: 'busy',
      nextAttemptAt: new Date('2026-12-30T06:01:00Z'),
    });
  });

  it('is given up at once when the address was refused, and after the 8th try otherwise', () => {
    expect(invoiceEmailFailureOutcome(new EmailError('no such user', false), 0, NOW)).toEqual({
      status: 'FAILED',
      failure: 'REFUSED',
      attempts: 1,
      lastError: 'no such user',
    });
    expect(invoiceEmailFailureOutcome(new Error('PDF busy'), 7, NOW)).toMatchObject({
      status: 'FAILED',
      failure: 'GAVE_UP',
      attempts: 8,
    });
  });

  it('uses up no try while the mailbox is not set up', () => {
    const outcome = invoiceEmailFailureOutcome(new EmailNotConfiguredError(), 7, NOW);
    expect(outcome.status).toBeUndefined();
    expect(outcome.attempts).toBeUndefined();
    expect(outcome.nextAttemptAt).toEqual(new Date('2026-12-30T06:15:00Z'));
  });
});
