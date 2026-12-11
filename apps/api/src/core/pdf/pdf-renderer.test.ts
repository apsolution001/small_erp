/**
 * The real PDF engine: headless Chromium through Playwright. Renders the shared document
 * template to a PDF, and proves the sandbox rules: no network request leaves the page (a local
 * server sees none), JavaScript does not run, and a render past its timeout fails with 503.
 *
 * Needs the Playwright Chromium headless shell (`corepack pnpm --filter @erp/api exec playwright
 * install chromium --only-shell`, see docs/DEVELOPMENT.md). Without it the file is skipped with a
 * warning, like the database and Redis tests.
 */
import Fastify from 'fastify';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppError } from '../http/app-error.js';
import {
  createChromiumPdfRenderer,
  PDF_UNAVAILABLE_MESSAGE,
  type PdfRenderer,
} from './pdf-renderer.js';
import { renderDocumentHtml } from './templates/tax-document.template.js';

async function chromiumInstalled(): Promise<boolean> {
  try {
    const browser = await chromium.launch({ headless: true });
    await browser.close();
    return true;
  } catch {
    console.warn('pdf-renderer.test: no Playwright Chromium installed; skipping the engine test');
    return false;
  }
}

const available = await chromiumInstalled();
/** A logger that writes nothing (Fastify's own, logging disabled). */
const silent = Fastify({ logger: false }).log;

function pdfText(bytes: Buffer): string {
  return bytes.toString('latin1');
}

describe.skipIf(!available)('PDF renderer (headless Chromium)', () => {
  let renderer: PdfRenderer;
  let server: Server;
  let hits = 0;
  let origin = '';

  beforeAll(async () => {
    renderer = createChromiumPdfRenderer({
      maxConcurrent: 2,
      maxQueued: 4,
      timeoutMs: 20_000,
      log: silent,
    });
    server = createServer((_request, response) => {
      hits += 1;
      response.end('x');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  });

  afterAll(async () => {
    await renderer.close();
    await new Promise((resolve) => server.close(resolve));
  });

  it('renders the document template to an A4 PDF', async () => {
    const page = renderDocumentHtml({
      title: 'Purchase Order',
      number: 'POR-1226-0001',
      watermark: 'DRAFT',
      company: {
        name: 'Acme Tools',
        gstin: null,
        pan: null,
        address: null,
        city: null,
        stateCode: '27',
        pincode: null,
        phone: null,
        email: null,
        logo: null,
      },
      parties: [],
      details: [{ label: 'PO date', value: '05 Dec 2026' }],
      body: { kind: 'quantity', lines: [] },
      notes: null,
      signatureLabel: 'Authorised signatory',
    });
    const bytes = await renderer.render(page, { footerText: 'Purchase Order POR-1226-0001' });
    expect(pdfText(bytes.subarray(0, 5))).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(1_000);
    // A4 portrait: 595 × 842 points (Chromium writes 594.96 × 841.92).
    expect(pdfText(bytes)).toMatch(/\/MediaBox \[0 0 59[45][.\d]* 84[12][.\d]*\]/);
  });

  it('runs no script and sends no network request from the page', async () => {
    hits = 0;
    const page = `<!doctype html><html><body>
      <img src="${origin}/logo.png"><link rel="stylesheet" href="${origin}/x.css">
      <iframe src="${origin}/frame"></iframe>
      <script>fetch('${origin}/script'); document.body.innerHTML = 'SCRIPT-RAN';</script>
      <p>static text</p></body></html>`;
    const bytes = await renderer.render(page);
    expect(pdfText(bytes.subarray(0, 5))).toBe('%PDF-');
    expect(hits).toBe(0);
  });

  it('renders several documents at once on the one browser', async () => {
    const pages = await Promise.all(
      Array.from({ length: 4 }, (_unused, index) =>
        renderer.render(`<!doctype html><p>Document ${String(index)}</p>`),
      ),
    );
    for (const bytes of pages) expect(pdfText(bytes.subarray(0, 5))).toBe('%PDF-');
  });

  it('fails with 503 when a render passes its timeout, and recovers afterwards', async () => {
    const slow = createChromiumPdfRenderer({
      maxConcurrent: 1,
      maxQueued: 0,
      timeoutMs: 1,
      log: silent,
    });
    try {
      const error = await slow
        .render('<!doctype html><p>slow</p>')
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(AppError);
      expect(error).toMatchObject({ statusCode: 503, message: PDF_UNAVAILABLE_MESSAGE });
    } finally {
      await slow.close();
    }
    const bytes = await renderer.render('<!doctype html><p>after</p>');
    expect(pdfText(bytes.subarray(0, 5))).toBe('%PDF-');
  });

  it('refuses to render after close', async () => {
    const closed = createChromiumPdfRenderer({
      maxConcurrent: 1,
      maxQueued: 0,
      timeoutMs: 5_000,
      log: silent,
    });
    await closed.close();
    await expect(closed.render('<p>x</p>')).rejects.toMatchObject({ statusCode: 503 });
  });
});
