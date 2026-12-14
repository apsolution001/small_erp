/**
 * HTML → PDF with headless Chromium (Playwright), TECH-STACK "PDF (invoice, PO, challan)".
 *
 * Why inline (in the API process) and not a BullMQ job: a print is interactive. The user clicks
 * "Download PDF" and waits for that one file; a single A4 document renders in well under a
 * second. A queue round trip (enqueue → worker → result back through Redis or disk) would add
 * latency, a second deployable and a Redis dependency to every print, and gain nothing for one
 * small document. What a queue would protect against, an unbounded number of Chromium pages, is
 * handled here: at most `maxConcurrent` pages render at once, at most `maxQueued` wait, the rest
 * get 503 at once, and every render has a hard timeout. Bulk or emailed PDFs (later) are real
 * background work: their BullMQ worker calls this same `PdfRenderer`.
 *
 * - ONE browser per process, launched on the first print (API start-up and tests that never
 *   print do not pay for it), relaunched after a crash, closed with the app.
 * - Every render gets its OWN browser context (separate cookies, storage, cache) that is closed
 *   afterwards, so nothing of one company's document can stay behind for the next one.
 * - The page runs with JavaScript OFF and every network request ABORTED: a template (or data
 *   that slipped through escaping) cannot run script or fetch anything, inside or outside the
 *   server. Images are embedded as `data:` URIs (html.ts).
 */
import type { FastifyBaseLogger } from 'fastify';
import { chromium, type Browser, type BrowserContext } from 'playwright';
import { AppError } from '../http/app-error.js';
import { escapeHtml } from './html.js';
import { RenderSlots, RenderSlotsFullError } from './render-slots.js';

export interface PdfRenderOptions {
  /** Printed at the bottom left of every page, next to "Page X of Y" (e.g. the document number). */
  footerText?: string | null;
}

/** Turns one complete HTML page into PDF bytes. */
export interface PdfRenderer {
  render(html: string, options?: PdfRenderOptions): Promise<Buffer>;
  close(): Promise<void>;
}

export interface ChromiumPdfRendererOptions {
  /** Pages rendering at the same time (`PDF_CONCURRENCY`). */
  maxConcurrent: number;
  /** Prints waiting for a slot before new ones are refused with 503. */
  maxQueued: number;
  /** Hard limit for one render once it has a slot, including starting the browser. */
  timeoutMs: number;
  log: FastifyBaseLogger;
  /** Starts the browser; tests may replace it. */
  launch?: () => Promise<Browser>;
}

export const PDF_BUSY_MESSAGE = 'Printing is busy right now. Try again in a minute.';
export const PDF_UNAVAILABLE_MESSAGE = 'Printing is not available right now. Try again later.';

const PAGE_MARGIN = { top: '12mm', bottom: '16mm', left: '10mm', right: '10mm' };

function footerTemplate(text: string | null | undefined): string {
  const label = text === null || text === undefined ? '' : escapeHtml(text);
  // Chromium renders header/footer templates on their own, with a tiny default font size.
  return `<div style="font-size:7pt;width:100%;padding:0 10mm;display:flex;justify-content:space-between;color:#555;font-family:sans-serif">
<span>${label}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`;
}

function launchChromium(): Promise<Browser> {
  return chromium.launch({ headless: true });
}

class TimeoutError extends Error {
  override readonly name = 'PdfTimeoutError';
}

export function createChromiumPdfRenderer(options: ChromiumPdfRendererOptions): PdfRenderer {
  const slots = new RenderSlots(options.maxConcurrent, options.maxQueued);
  const launch = options.launch ?? launchChromium;
  let browser: Promise<Browser> | null = null;
  let closed = false;

  function browserOf(): Promise<Browser> {
    if (browser !== null) return browser;
    const starting = launch().then((started) => {
      started.on('disconnected', () => {
        // A crash (or our own close): the next print launches a fresh browser.
        if (browser === starting) browser = null;
        if (!closed) options.log.warn('pdf: chromium disconnected; it is relaunched on demand');
      });
      return started;
    });
    // A failed launch is not cached, so the next print tries again.
    void starting.catch(() => {
      if (browser === starting) browser = null;
    });
    browser = starting;
    return starting;
  }

  async function renderInContext(
    context: BrowserContext,
    html: string,
    renderOptions: PdfRenderOptions,
  ): Promise<Buffer> {
    const page = await context.newPage();
    await page.route('**/*', (route) =>
      route.request().url().startsWith('data:') ? route.continue() : route.abort('blockedbyclient'),
    );
    await page.setContent(html, { waitUntil: 'load', timeout: options.timeoutMs });
    return page.pdf({
      format: 'A4',
      printBackground: true,
      margin: PAGE_MARGIN,
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate: footerTemplate(renderOptions.footerText),
    });
  }

  async function renderOnce(html: string, renderOptions: PdfRenderOptions): Promise<Buffer> {
    const state: { context: BrowserContext | null; timedOut: boolean } = {
      context: null,
      timedOut: false,
    };
    const work = (async () => {
      const opened = await (
        await browserOf()
      ).newContext({
        javaScriptEnabled: false,
        offline: true,
        serviceWorkers: 'block',
        acceptDownloads: false,
      });
      // The timeout fired while the context was opening: nobody waits for it any more.
      if (state.timedOut) {
        await opened.close().catch(() => undefined);
        throw new TimeoutError('PDF render timed out');
      }
      state.context = opened;
      return renderInContext(opened, html, renderOptions);
    })();
    // The race below may leave `work` behind; its later failure must not be unhandled.
    void work.catch(() => undefined);

    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        state.timedOut = true;
        reject(new TimeoutError(`PDF render took longer than ${String(options.timeoutMs)} ms`));
      }, options.timeoutMs);
    });
    try {
      return await Promise.race([work, timeout]);
    } finally {
      clearTimeout(timer);
      // Closing the context also aborts a render the timeout gave up on.
      await state.context?.close().catch(() => undefined);
    }
  }

  return {
    async render(html, renderOptions = {}) {
      if (closed) throw new AppError('service_unavailable', PDF_UNAVAILABLE_MESSAGE);
      try {
        return await slots.run(() => renderOnce(html, renderOptions));
      } catch (error) {
        if (error instanceof RenderSlotsFullError) {
          options.log.warn({ load: slots.load }, 'pdf: every render slot is busy');
          throw new AppError('service_unavailable', PDF_BUSY_MESSAGE);
        }
        options.log.error({ err: error }, 'pdf: render failed');
        throw new AppError('service_unavailable', PDF_UNAVAILABLE_MESSAGE, undefined, {
          cause: error,
        });
      }
    },
    async close() {
      closed = true;
      const running = browser;
      browser = null;
      if (running === null) return;
      const started = await running.catch(() => null);
      await started?.close().catch(() => undefined);
    },
  };
}
