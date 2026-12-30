/**
 * The low-stock alert an Admin gets: the low items with stock, reorder level and shortage, and a
 * link to the Low stock report. HTML (every value escaped by `html```) and plain text. Pure.
 */
import type { EmailMessage } from '../../../core/email/email.js';
import { html, toHtmlString } from '../../../core/pdf/html.js';
import { formatQuantity } from '../../../core/pdf/print-format.js';
import type { LowStockRow } from './low-stock.repo.js';

/** Items listed in the email; the report shows them all. */
export const MAX_LISTED_ITEMS = 50;
export const LOW_STOCK_PATH = '/inventory/low-stock';
const SETTING_NOTE =
  'You get this email because you are an Admin. It can be turned off in Company settings.';
const SIGN_OFF = 'Small ERP, by Cipherverse';

export interface LowStockEmailFacts {
  toEmail: string;
  companyName: string;
  items: readonly LowStockRow[];
  appUrl: string;
}

export function lowStockEmailMessage(facts: LowStockEmailFacts): EmailMessage {
  const { companyName, items } = facts;
  const count = items.length === 1 ? '1 item is' : `${String(items.length)} items are`;
  const intro = `${count} below the reorder level in ${companyName}.`;
  const url = `${facts.appUrl}${LOW_STOCK_PATH}`;
  const listed = items.slice(0, MAX_LISTED_ITEMS).map((item) => {
    const quantity = (value: string) =>
      `${formatQuantity(value, item.uomDecimals)} ${item.uomCode}`;
    return {
      name: `${item.itemCode} — ${item.itemName}`,
      stock: quantity(item.totalQty),
      level: quantity(item.reorderLevel),
      shortage: quantity(item.shortage),
    };
  });
  const hidden = items.length - listed.length;
  const more = hidden === 0 ? [] : [`And ${String(hidden)} more. See the Low stock report.`];
  const body = html`<div style="font-family: Arial, sans-serif; line-height: 1.5">
    <p>${intro}</p>
    <table cellpadding="6" style="border-collapse: collapse" border="1">
      <tr>
        <th align="left">Item</th>
        <th align="right">In stock</th>
        <th align="right">Reorder level</th>
        <th align="right">Short by</th>
      </tr>
      ${listed.map(
        (item) =>
          html`<tr>
            <td>${item.name}</td>
            <td align="right">${item.stock}</td>
            <td align="right">${item.level}</td>
            <td align="right">${item.shortage}</td>
          </tr>`,
      )}
    </table>
    ${more.map((line) => html`<p>${line}</p>`)}
    <p><a href="${url}">Open the Low stock report</a></p>
    <p>${SETTING_NOTE}</p>
    <p>${SIGN_OFF}</p>
  </div>`;
  const lines = listed.map(
    (item) =>
      `${item.name}: ${item.stock} in stock, reorder level ${item.level}, short by ${item.shortage}`,
  );
  return {
    to: [{ address: facts.toEmail }],
    subject: `Low stock: ${count} below the reorder level`,
    html: toHtmlString(body),
    text: [
      intro,
      lines.join('\n'),
      ...more,
      `Low stock report: ${url}`,
      SETTING_NOTE,
      SIGN_OFF,
    ].join('\n\n'),
  };
}
