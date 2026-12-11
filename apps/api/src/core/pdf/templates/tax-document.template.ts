/**
 * The shared A4 layout of every printed business document: company header with logo, title and
 * details, party blocks, the lines table, GST totals with the amount in words, notes and the
 * signature. A document only supplies a `PrintableDocument` (printable-document.ts).
 *
 * Priced bodies (PO, invoice) show rate, discount, taxable value and GST per line, then
 * CGST + SGST (INTRA) or IGST (INTER) totals. Quantity bodies (delivery challan) show items and
 * quantities only.
 *
 * Every value goes through `html\`…\`` (escaped). Pure, so it is unit-tested without a browser.
 */
import { amountInWords } from '../amount-in-words.js';
import { cssBlock, html, imageDataUri, toHtmlString, type SafeHtml } from '../html.js';
import {
  formatAmount,
  formatPercent,
  formatQuantity,
  formatState,
  sumAmounts,
} from '../print-format.js';
import type {
  PricedPrintLine,
  PrintableDocument,
  PrintBody,
  PrintCompany,
  PrintParty,
  QuantityPrintLine,
} from '../printable-document.js';
import { DOCUMENT_CSS } from './document.css.js';

function joinPresent(parts: readonly (string | null)[], separator: string): string {
  return parts
    .filter((part): part is string => part !== null && part.trim() !== '')
    .join(separator);
}

function addressLines(party: {
  address: string | null;
  city: string | null;
  stateCode: string | null;
  pincode: string | null;
}): SafeHtml {
  const place = joinPresent([party.city, formatState(party.stateCode), party.pincode], ', ');
  return html`${party.address === null ? null : html`<div>${party.address}</div>`}${
    place === '' ? null : html`<div>${place}</div>`
  }`;
}

function labelled(label: string, value: string | null): SafeHtml | null {
  return value === null || value.trim() === ''
    ? null
    : html`<div><span class="muted">${label}:</span> ${value}</div>`;
}

function companyBlock(company: PrintCompany): SafeHtml {
  const contact = joinPresent([company.phone, company.email], ' · ');
  return html`<div class="company">
    ${
      company.logo === null
        ? null
        : imageDataUri(company.logo.bytes, company.logo.contentType, {
            alt: `${company.name} logo`,
            className: 'logo',
          })
    }
    <div>
      <p class="company-name">${company.name}</p>
      ${addressLines(company)} ${contact === '' ? null : html`<div>${contact}</div>`}
      ${labelled('GSTIN', company.gstin)} ${labelled('PAN', company.pan)}
    </div>
  </div>`;
}

function titleBlock(doc: PrintableDocument): SafeHtml {
  const rows = doc.details.filter((row) => row.value !== null && row.value.trim() !== '');
  return html`<div class="title-block">
    <p class="title">${doc.title}</p>
    <table class="details">
      ${rows.map(
        (row) =>
          html`<tr>
            <td>${row.label}</td>
            <td>${row.value}</td>
          </tr>`,
      )}
    </table>
  </div>`;
}

function partyBlock(party: PrintParty): SafeHtml {
  const name = party.code === null ? party.name : `${party.name} (${party.code})`;
  const contact = joinPresent([party.phone, party.email], ' · ');
  return html`<div class="party">
    <p class="party-heading">${party.heading}</p>
    <div class="party-name">${name}</div>
    ${addressLines(party)} ${contact === '' ? null : html`<div>${contact}</div>`}
    ${labelled('GSTIN', party.gstin)}
  </div>`;
}

function itemCell(line: QuantityPrintLine): SafeHtml {
  return html`<td>
    ${line.itemName}
    <div class="item-code">${line.itemCode}</div>
  </td>`;
}

function pricedRows(lines: readonly PricedPrintLine[]): SafeHtml {
  return html`${lines.map(
    (line) =>
      html`<tr>
        <td class="num">${line.lineNo}</td>
        ${itemCell(line)}
        <td>${line.hsnCode}</td>
        <td class="num">${formatQuantity(line.qty, line.uomDecimals)}</td>
        <td>${line.uomCode}</td>
        <td class="num">${formatAmount(line.rate)}</td>
        <td class="num">${formatPercent(line.discountPct)}</td>
        <td class="num">${formatAmount(line.taxableAmount)}</td>
        <td class="num">${formatPercent(line.gstRate)}%</td>
        <td class="num">
          ${formatAmount(sumAmounts([line.cgstAmount, line.sgstAmount, line.igstAmount]))}
        </td>
        <td class="num">${formatAmount(line.lineTotal)}</td>
      </tr>`,
  )}`;
}

function pricedTable(body: Extract<PrintBody, { kind: 'priced' }>): SafeHtml {
  return html`<table class="lines">
    <thead>
      <tr>
        <th class="num">#</th>
        <th>Item</th>
        <th>HSN</th>
        <th class="num">Qty</th>
        <th>UOM</th>
        <th class="num">Rate</th>
        <th class="num">Disc %</th>
        <th class="num">Taxable</th>
        <th class="num">GST %</th>
        <th class="num">GST</th>
        <th class="num">Amount</th>
      </tr>
    </thead>
    <tbody>
      ${pricedRows(body.lines)}
    </tbody>
  </table>`;
}

function quantityTable(lines: readonly QuantityPrintLine[]): SafeHtml {
  return html`<table class="lines">
    <thead>
      <tr>
        <th class="num">#</th>
        <th>Item</th>
        <th>HSN</th>
        <th class="num">Qty</th>
        <th>UOM</th>
      </tr>
    </thead>
    <tbody>
      ${lines.map(
        (line) =>
          html`<tr>
            <td class="num">${line.lineNo}</td>
            ${itemCell(line)}
            <td>${line.hsnCode}</td>
            <td class="num">${formatQuantity(line.qty, line.uomDecimals)}</td>
            <td>${line.uomCode}</td>
          </tr>`,
      )}
    </tbody>
  </table>`;
}

function totalRow(label: string, amount: string): SafeHtml {
  return html`<tr>
    <td>${label}</td>
    <td>${formatAmount(amount)}</td>
  </tr>`;
}

function pricedSummary(body: Extract<PrintBody, { kind: 'priced' }>): SafeHtml {
  const { totals } = body;
  const taxRows =
    body.taxMode === 'INTRA'
      ? [totalRow('CGST', totals.cgstTotal), totalRow('SGST', totals.sgstTotal)]
      : [totalRow('IGST', totals.igstTotal)];
  return html`<div class="summary">
    <div class="words">
      <div class="words-label">Amount in words</div>
      <div>${amountInWords(totals.grandTotal)}</div>
    </div>
    <table class="totals">
      ${totalRow('Taxable value', totals.taxableTotal)} ${taxRows}
      <tr class="grand">
        <td>Grand total (INR)</td>
        <td>${formatAmount(totals.grandTotal)}</td>
      </tr>
    </table>
  </div>`;
}

function bodyOf(body: PrintBody): SafeHtml {
  return body.kind === 'priced'
    ? html`${pricedTable(body)}${pricedSummary(body)}`
    : quantityTable(body.lines);
}

/** The complete HTML page of `doc`, ready for `PdfRenderer.render`. */
export function renderDocumentHtml(doc: PrintableDocument): string {
  const page = html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <title>${joinPresent([doc.title, doc.number], ' ')}</title>
        ${cssBlock(DOCUMENT_CSS)}
      </head>
      <body>
        ${doc.watermark === null ? null : html`<div class="watermark">${doc.watermark}</div>`}
        <div class="doc">
          <div class="header">${companyBlock(doc.company)} ${titleBlock(doc)}</div>
          <div class="parties">${doc.parties.map(partyBlock)}</div>
          ${bodyOf(doc.body)}
          ${
            doc.notes === null || doc.notes.trim() === ''
              ? null
              : html`<div class="notes">
                  <div class="notes-label">Notes</div>
                  <div class="notes-text">${doc.notes}</div>
                </div>`
          }
          <div class="signature">
            <div class="signature-box">
              <div class="signature-company">For ${doc.company.name}</div>
              <div class="signature-line">${doc.signatureLabel}</div>
            </div>
          </div>
        </div>
      </body>
    </html>`;
  return toHtmlString(page);
}
