/**
 * The A4 layout of a subscription GST tax invoice (`SUB-MMYY-NNNN`, owner 2026-12-29). Used for
 * every payment that carries a GST split; older payments keep the plain receipt layout
 * (subscription-receipt.template.ts). Same safe HTML builder and stylesheet as every other printed
 * document, and the same rule: only what the paying organization may see, so no internal note, no
 * cancel reason and no name of who entered it.
 *
 * Every value goes through `html\`…\`` (escaped). Pure, so it is unit-tested without a browser.
 */
import { amountInWords } from '../../../../core/pdf/amount-in-words.js';
import { cssBlock, html, toHtmlString, type SafeHtml } from '../../../../core/pdf/html.js';
import { formatAmount, formatDate, formatState } from '../../../../core/pdf/print-format.js';
import { DOCUMENT_CSS } from '../../../../core/pdf/templates/document.css.js';
import type { InvoiceParty } from '../../../../db/schema/index.js';

export interface InvoiceTaxRow {
  /** "CGST @ 9%". */
  label: string;
  amount: string;
}

export interface PrintableInvoice {
  title: string;
  number: string;
  /** "CANCELLED" for a cancelled payment; null otherwise. */
  watermark: string | null;
  invoiceDate: string;
  seller: InvoiceParty;
  customer: InvoiceParty;
  /** State code of the place of supply. */
  placeOfSupply: string | null;
  sacCode: string;
  /** What was paid for, one line. */
  description: string;
  periodFrom: string;
  periodTo: string;
  seats: number;
  taxableAmount: string;
  taxes: InvoiceTaxRow[];
  totalAmount: string;
  /** The payment mode's label ("UPI", "Card" …). */
  modeLabel: string;
  reference: string | null;
  /** Set for a cancelled payment: the India date it was cancelled. */
  cancelledOn: string | null;
}

const INVOICE_CSS = `
.invoice-note { margin-top: 10px; color: #444; }
.cancelled-note { margin-top: 10px; font-weight: 700; color: #a00; }
`;

function present(value: string | null): value is string {
  return value !== null && value.trim() !== '';
}

function partyBlock(heading: string, party: InvoiceParty): SafeHtml {
  const place = [party.city, party.pincode].filter(present).join(' - ');
  const state = formatState(party.stateCode);
  return html`<div class="party">
    <p class="party-heading">${heading}</p>
    <div class="party-name">${party.name}</div>
    ${present(party.address) ? html`<div>${party.address}</div>` : null}
    ${place === '' ? null : html`<div>${place}</div>`}
    ${present(state) ? html`<div><span class="muted">State:</span> ${state}</div>` : null}
    ${present(party.gstin) ? html`<div><span class="muted">GSTIN:</span> ${party.gstin}</div>` : null}
    ${present(party.email) ? html`<div>${party.email}</div>` : null}
  </div>`;
}

function detailRow(label: string, value: string | null): SafeHtml | null {
  return present(value)
    ? html`<tr>
        <td>${label}</td>
        <td>${value}</td>
      </tr>`
    : null;
}

function headerBlock(invoice: PrintableInvoice): SafeHtml {
  return html`<div class="header">
    <div class="company">
      <div><p class="company-name">${invoice.seller.name}</p></div>
    </div>
    <div class="title-block">
      <p class="title">${invoice.title}</p>
      <table class="details">
        ${detailRow('Invoice no.', invoice.number)}
        ${detailRow('Invoice date', formatDate(invoice.invoiceDate))}
        ${detailRow('Place of supply', formatState(invoice.placeOfSupply))}
        ${detailRow('Payment mode', invoice.modeLabel)} ${detailRow('Reference', invoice.reference)}
      </table>
    </div>
  </div>`;
}

function linesBlock(invoice: PrintableInvoice): SafeHtml {
  const period = `${formatDate(invoice.periodFrom) ?? ''} – ${formatDate(invoice.periodTo) ?? ''}`;
  return html`<table class="lines">
    <thead>
      <tr>
        <th>Description</th>
        <th>SAC</th>
        <th>Period</th>
        <th class="num">Users</th>
        <th class="num">Taxable value</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>${invoice.description}</td>
        <td>${invoice.sacCode}</td>
        <td>${period}</td>
        <td class="num">${invoice.seats}</td>
        <td class="num">${formatAmount(invoice.taxableAmount)}</td>
      </tr>
    </tbody>
  </table>`;
}

function totalRow(label: string, amount: string): SafeHtml {
  return html`<tr>
    <td>${label}</td>
    <td>${formatAmount(amount)}</td>
  </tr>`;
}

function summaryBlock(invoice: PrintableInvoice): SafeHtml {
  return html`<div class="summary">
    <div class="words">
      <div class="words-label">Amount in words</div>
      <div>${amountInWords(invoice.totalAmount)}</div>
    </div>
    <table class="totals">
      ${totalRow('Taxable value', invoice.taxableAmount)}
      ${invoice.taxes.map((tax) => totalRow(tax.label, tax.amount))}
      <tr class="grand">
        <td>Total (INR)</td>
        <td>${formatAmount(invoice.totalAmount)}</td>
      </tr>
    </table>
  </div>`;
}

/** The complete HTML page of a tax invoice, ready for `PdfRenderer.render`. */
export function renderInvoiceHtml(invoice: PrintableInvoice): string {
  const page = html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <title>${invoice.title} ${invoice.number}</title>
        ${cssBlock(DOCUMENT_CSS + INVOICE_CSS)}
      </head>
      <body>
        ${invoice.watermark === null ? null : html`<div class="watermark">${invoice.watermark}</div>`}
        <div class="doc">
          ${headerBlock(invoice)}
          <div class="parties">
            ${partyBlock('Seller', invoice.seller)} ${partyBlock('Bill to', invoice.customer)}
          </div>
          ${linesBlock(invoice)} ${summaryBlock(invoice)}
          ${
            invoice.cancelledOn === null
              ? null
              : html`<div class="cancelled-note">
                  This payment was cancelled on ${formatDate(invoice.cancelledOn)}. This invoice is
                  not valid.
                </div>`
          }
          <div class="invoice-note">
            This is a computer-generated invoice and needs no signature.
          </div>
        </div>
      </body>
    </html>`;
  return toHtmlString(page);
}
