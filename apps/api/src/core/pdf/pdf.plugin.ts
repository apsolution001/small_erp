/**
 * `app.pdf`: the process's one `PdfRenderer` (pdf-renderer.ts), registered once by `buildApp`.
 * Like the database and Redis it can be injected (`AppDependencies.pdf`): tests pass a recording
 * fake so route tests check permissions, tenant isolation and the HTML without a browser, and
 * one engine test uses the real Chromium.
 *
 * `sendPdf` answers a rendered document: never cached by the browser or a proxy (it holds the
 * company's prices), never sniffed as anything but a PDF, and with a safe file name.
 */
import type { FastifyPluginCallback, FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import { createChromiumPdfRenderer, type PdfRenderer } from './pdf-renderer.js';

declare module 'fastify' {
  interface FastifyInstance {
    readonly pdf: PdfRenderer;
  }
}

/** A render may wait this long for its slot's work (launch + layout + print) before it fails. */
const RENDER_TIMEOUT_MS = 30_000;
/** Prints waiting per render slot before new prints get 503. */
const QUEUED_PER_SLOT = 10;

export interface PdfPluginOptions {
  /** `undefined` = create the Chromium renderer (closed with the app); a value = use it as is. */
  renderer: PdfRenderer | undefined;
  /** `PDF_CONCURRENCY`. */
  maxConcurrent: number;
}

const pdfPlugin: FastifyPluginCallback<PdfPluginOptions> = (app, options, done) => {
  const owned = options.renderer === undefined;
  const renderer =
    options.renderer ??
    createChromiumPdfRenderer({
      maxConcurrent: options.maxConcurrent,
      maxQueued: options.maxConcurrent * QUEUED_PER_SLOT,
      timeoutMs: RENDER_TIMEOUT_MS,
      log: app.log.child({ component: 'pdf' }),
    });
  app.decorate('pdf', renderer);
  if (owned) {
    app.addHook('onClose', async () => {
      await renderer.close();
    });
  }
  done();
};

export default fp(pdfPlugin, { name: 'erp-pdf', fastify: '5.x' });

/** A file name of letters, digits, dot, dash and underscore only (document numbers are). */
function safeFileName(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+/, '');
  return cleaned === '' ? 'document.pdf' : cleaned;
}

/** Sends PDF bytes, shown in the browser (`inline`) under `fileName` when saved. */
export function sendPdf(reply: FastifyReply, fileName: string, bytes: Buffer): FastifyReply {
  return reply
    .type('application/pdf')
    .header('content-disposition', `inline; filename="${safeFileName(fileName)}"`)
    .header('cache-control', 'private, no-store')
    .header('x-content-type-options', 'nosniff')
    .send(bytes);
}
