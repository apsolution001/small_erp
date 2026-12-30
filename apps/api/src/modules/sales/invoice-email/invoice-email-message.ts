/**
 * The email that carries a sales invoice to the customer: subject, HTML (every value escaped by
 * `html```) and plain text from one list of paragraphs, so both say the same. Pure.
 *
 * It speaks for the organization, not for Cipherverse: the sender's mailbox is shared, so the
 * organization's name is in the subject and the sign-off, and a reply goes to its own email address
 * when it has saved one (Company settings).
 */
import type { EmailMessage } from '../../../core/email/email.js';
import { html, toHtmlString } from '../../../core/pdf/html.js';
import { formatAmount, formatDate } from '../../../core/pdf/print-format.js';

export interface InvoiceEmailFacts {
  toEmail: string;
  customerName: string;
  number: string;
  documentDate: string;
  dueDate: string | null;
  grandTotal: string;
  company: { name: string; phone: string | null; email: string | null };
  pdf: { fileName: string; bytes: Buffer };
}

function paragraphsOf(facts: InvoiceEmailFacts): string[] {
  const { company } = facts;
  const dueDate = formatDate(facts.dueDate);
  const contacts = [company.phone, company.email].filter((value) => value !== null && value !== '');
  return [
    `Dear ${facts.customerName},`,
    `Please find attached invoice ${facts.number} dated ${formatDate(facts.documentDate) ?? ''} for ₹${formatAmount(facts.grandTotal)}.`,
    ...(dueDate === null ? [] : [`Payment is due by ${dueDate}.`]),
    ...(contacts.length === 0
      ? []
      : [`For any question about this invoice, contact us: ${contacts.join(', ')}.`]),
    'Thank you for your business.',
    company.name,
  ];
}

export function invoiceEmailMessage(facts: InvoiceEmailFacts): EmailMessage {
  const { company, pdf } = facts;
  const paragraphs = paragraphsOf(facts);
  const body = html`<div style="font-family: Arial, sans-serif; line-height: 1.5">
    ${paragraphs.map((paragraph) => html`<p>${paragraph}</p>`)}
  </div>`;
  return {
    to: [{ address: facts.toEmail }],
    subject: `Invoice ${facts.number} from ${company.name}`,
    html: toHtmlString(body),
    text: paragraphs.join('\n\n'),
    ...(company.email === null || company.email === ''
      ? {}
      : { replyTo: { address: company.email, name: company.name } }),
    attachments: [{ fileName: pdf.fileName, contentType: 'application/pdf', content: pdf.bytes }],
  };
}
