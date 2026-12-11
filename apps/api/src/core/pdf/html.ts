/**
 * Safe HTML building for PDF templates. Every value interpolated into `html\`…\`` is escaped,
 * so a supplier named `<script>` or an item note with `</td>` prints as text and can never change
 * the document's structure. Only another `html\`…\`` result (or a list of them) is inserted as is.
 *
 *   html`<td>${line.itemName}</td>`                       escaped text
 *   html`<tbody>${lines.map((l) => html`<tr>…</tr>`)}</tbody>`   nested fragments
 *
 * There is deliberately no "raw string" escape hatch: CSS and the logo data URI go through their
 * own typed helpers (`cssBlock`, `imageDataUri`).
 *
 * Pure, so it is unit-tested without a browser.
 */

const SAFE = Symbol('erp.safeHtml');

/** A fragment of markup that is already safe to insert. */
export interface SafeHtml {
  readonly [SAFE]: true;
  readonly value: string;
}

/** What a template may interpolate. `null`, `undefined` and `false` print nothing. */
export type HtmlValue =
  SafeHtml | string | number | bigint | boolean | null | undefined | readonly HtmlValue[];

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '`': '&#96;',
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"'`]/g, (char) => ESCAPES[char] ?? char);
}

function trusted(value: string): SafeHtml {
  return { [SAFE]: true, value };
}

export function isSafeHtml(value: unknown): value is SafeHtml {
  return typeof value === 'object' && value !== null && SAFE in value;
}

function render(value: HtmlValue): string {
  if (value === null || value === undefined || value === false) return '';
  if (typeof value === 'string') return escapeHtml(value);
  if (typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean') {
    return escapeHtml(value.toString());
  }
  if (isSafeHtml(value)) return value.value;
  return value.map((item) => render(item)).join('');
}

/** Tagged template: literal markup stays, every interpolated value is escaped. */
export function html(strings: TemplateStringsArray, ...values: readonly HtmlValue[]): SafeHtml {
  let out = strings[0] ?? '';
  values.forEach((value, index) => {
    out += render(value) + (strings[index + 1] ?? '');
  });
  return trusted(out);
}

/**
 * A `<style>` block from a stylesheet written in code (never user data). `</` is refused so the
 * text cannot close the style element.
 */
export function cssBlock(css: string): SafeHtml {
  if (css.includes('</')) throw new Error('A PDF stylesheet must not contain "</"');
  return trusted(`<style>${css}</style>`);
}

const IMAGE_TYPES: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/webp']);

/**
 * An `<img>` of in-memory bytes as a `data:` URI. Images are always embedded: the PDF page has
 * no network access (pdf-renderer.ts), so a URL would never load and could never leak.
 */
export function imageDataUri(
  bytes: Uint8Array,
  contentType: string,
  attributes: { alt: string; className: string },
): SafeHtml {
  if (!IMAGE_TYPES.has(contentType)) throw new Error(`Unsupported image type for a PDF`);
  const base64 = Buffer.from(bytes).toString('base64');
  return html`<img
    class="${attributes.className}"
    alt="${attributes.alt}"
    src="${trusted(`data:${contentType};base64,${base64}`)}"
  />`;
}

/** The full HTML text of a document, ready for the renderer. */
export function toHtmlString(fragment: SafeHtml): string {
  return fragment.value;
}
