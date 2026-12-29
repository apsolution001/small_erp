/**
 * The A4 layout of a subscription receipt (`SUB-MMYY-NNNN`). It reuses the print engine's safe
 * HTML builder, formats and the shared document stylesheet, so it looks like every other printed
 * document; it has its own body because a receipt has no item lines or GST. Only payments from
 * before GST (2026-12-29) still print this way; later ones are tax invoices
 * (subscription-invoice.template.ts).
 *
 * Only what the paying organization may see is printed: no internal note, no cancel reason, no
 * name of who entered it (the same rule as its own Settings → Subscription screen), so the
 * organization-side print can use this layout as is.
 *
 * Every value goes through `html\`…\`` (escaped). Pure, so it is unit-tested without a browser.
 */
import { amountInWords } from '../../../../core/pdf/amount-in-words.js';
import { cssBlock, html, toHtmlString, type SafeHtml } from '../../../../core/pdf/html.js';
import { formatAmount, formatDate, formatState } from '../../../../core/pdf/print-format.js';
import { DOCUMENT_CSS } from '../../../../core/pdf/templates/document.css.js';

export interface ReceiptIssuer {
  name: string;
}

export interface ReceiptOrganization {
  name: string;
  gstin: string | null;
  address: string | null;
  city: string | null;
  stateCode: string | null;
  pincode: string | null;
  phone: string | null;
  email: string | null;
}

export interface PrintableReceipt {
  title: string;
  number: string;
  /** "CANCELLED" for a cancelled payment; null otherwise. */
  watermark: string | null;
  issuer: ReceiptIssuer;
  organization: ReceiptOrganization;
  receivedOn: string;
  /** The payment mode's label ("UPI", "Bank transfer" …). */
  modeLabel: string;
  reference: string | null;
  /** What was paid for, one line. */
  description: string;
  periodFrom: string;
  periodTo: string;
  seats: number;
  amount: string;
  /** Set for a cancelled payment: the India date it was cancelled. */
  cancelledOn: string | null;
}

const RECEIPT_CSS = `
.receipt-note { margin-top: 10px; color: #444; }
.cancelled-note { margin-top: 10px; font-weight: 700; color: #a00; }
`;

function present(value: string | null): string | null {
  return value === null || value.trim() === '' ? null : value;
}

function organizationBlock(org: ReceiptOrganization): SafeHtml {
  const place = [org.city, formatState(org.stateCode), org.pincode]
    .filter((part): part is string => present(part) !== null)
    .join(', ');
  const contact = [org.phone, org.email]
    .filter((part): part is string => present(part) !== null)
    .join(' · ');
  return html`<div class="party">
    <p class="party-heading">Received from</p>
    <div class="party-name">${org.name}</div>
    ${present(org.address) === null ? null : html`<div>${org.address}</div>`}
    ${place === '' ? null : html`<div>${place}</div>`}
    ${contact === '' ? null : html`<div>${contact}</div>`}
    ${present(org.gstin) === null ? null : html`<div><span class="muted">GSTIN:</span> ${org.gstin}</div>`}
  </div>`;
}

function detailRow(label: string, value: string | null): SafeHtml | null {
  return present(value) === null
    ? null
    : html`<tr>
        <td>${label}</td>
        <td>${value}</td>
      </tr>`;
}

function headerBlock(receipt: PrintableReceipt): SafeHtml {
  return html`<div class="header">
    <div class="company">
      <div><p class="company-name">${receipt.issuer.name}</p></div>
    </div>
    <div class="title-block">
      <p class="title">${receipt.title}</p>
      <table class="details">
        ${detailRow('Receipt no.', receipt.number)}
        ${detailRow('Received on', formatDate(receipt.receivedOn))}
        ${detailRow('Payment mode', receipt.modeLabel)} ${detailRow('Reference', receipt.reference)}
      </table>
    </div>
  </div>`;
}

function linesBlock(receipt: PrintableReceipt): SafeHtml {
  const period = `${formatDate(receipt.periodFrom) ?? ''} – ${formatDate(receipt.periodTo) ?? ''}`;
  return html`<table class="lines">
      <thead>
        <tr>
          <th>Description</th>
          <th>Period</th>
          <th class="num">Users</th>
          <th class="num">Amount</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>${receipt.description}</td>
          <td>${period}</td>
          <td class="num">${receipt.seats}</td>
          <td class="num">${formatAmount(receipt.amount)}</td>
        </tr>
      </tbody>
    </table>
    <div class="summary">
      <div class="words">
        <div class="words-label">Amount in words</div>
        <div>${amountInWords(receipt.amount)}</div>
      </div>
      <table class="totals">
        <tr class="grand">
          <td>Amount received (INR)</td>
          <td>${formatAmount(receipt.amount)}</td>
        </tr>
      </table>
    </div>`;
}

/** The complete HTML page of a receipt, ready for `PdfRenderer.render`. */
export function renderReceiptHtml(receipt: PrintableReceipt): string {
  const page = html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <title>${receipt.title} ${receipt.number}</title>
        ${cssBlock(DOCUMENT_CSS + RECEIPT_CSS)}
      </head>
      <body>
        ${receipt.watermark === null ? null : html`<div class="watermark">${receipt.watermark}</div>`}
        <div class="doc">
          ${headerBlock(receipt)}
          <div class="parties">${organizationBlock(receipt.organization)}</div>
          ${linesBlock(receipt)}
          ${
            receipt.cancelledOn === null
              ? null
              : html`<div class="cancelled-note">
                  This payment was cancelled on ${formatDate(receipt.cancelledOn)}. This receipt is
                  not valid.
                </div>`
          }
          <div class="receipt-note">
            This is a computer-generated receipt and needs no signature.
          </div>
        </div>
      </body>
    </html>`;
  return toHtmlString(page);
}
