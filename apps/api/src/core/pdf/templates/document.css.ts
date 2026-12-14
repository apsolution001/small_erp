/**
 * The stylesheet of every printed business document (A4 portrait). Plain CSS in code: Chromium
 * prints it as the browser would, with no network access, so nothing here may load a URL (no
 * web fonts, no `url(...)`). The font stack falls back to whatever sans-serif the server has.
 *
 * Page margins are set by the renderer (`pdf-renderer.ts`), which also prints the page footer.
 */
export const DOCUMENT_CSS = `
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  font-family: "Geist", "Inter", "Segoe UI", "Noto Sans", "DejaVu Sans", Arial, sans-serif;
  font-size: 9pt;
  line-height: 1.35;
  color: #111;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.doc { width: 100%; }
.header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px;
  border-bottom: 1.5px solid #111; padding-bottom: 8px; }
.company { display: flex; gap: 12px; align-items: flex-start; }
.logo { max-height: 64px; max-width: 160px; object-fit: contain; }
.company-name { font-size: 14pt; font-weight: 700; margin: 0 0 2px; }
.muted { color: #444; }
.title-block { text-align: right; }
.title { font-size: 15pt; font-weight: 700; letter-spacing: 0.5px; margin: 0 0 4px;
  text-transform: uppercase; }
.details { border-collapse: collapse; margin-left: auto; }
.details td { padding: 1px 0 1px 10px; text-align: right; white-space: nowrap; }
.details td:first-child { color: #444; }
.parties { display: flex; gap: 12px; margin: 10px 0; }
.party { flex: 1; border: 1px solid #bbb; border-radius: 4px; padding: 6px 8px; }
.party-heading { font-size: 7.5pt; font-weight: 700; text-transform: uppercase; color: #444;
  margin: 0 0 2px; letter-spacing: 0.4px; }
.party-name { font-weight: 700; }
table.lines { width: 100%; border-collapse: collapse; margin-top: 4px; }
table.lines th, table.lines td { border: 1px solid #bbb; padding: 3px 4px; vertical-align: top; }
table.lines th { background: #f0f0f0; font-weight: 700; font-size: 8pt; text-align: left; }
table.lines thead { display: table-header-group; }
table.lines tr { break-inside: avoid; }
.num { text-align: right; white-space: nowrap; }
th.num { text-align: right; }
.item-code { color: #444; font-size: 8pt; }
.summary { display: flex; justify-content: space-between; gap: 16px; margin-top: 8px;
  break-inside: avoid; }
.words { flex: 1; }
.words-label { font-size: 7.5pt; font-weight: 700; text-transform: uppercase; color: #444; }
table.totals { border-collapse: collapse; min-width: 240px; }
table.totals td { padding: 2px 6px; }
table.totals td:last-child { text-align: right; white-space: nowrap; }
table.totals tr.grand td { border-top: 1.5px solid #111; font-weight: 700; font-size: 10.5pt;
  padding-top: 4px; }
.notes { margin-top: 10px; break-inside: avoid; }
.notes-label { font-size: 7.5pt; font-weight: 700; text-transform: uppercase; color: #444; }
.notes-text { white-space: pre-wrap; }
.signature { margin-top: 36px; display: flex; justify-content: flex-end; break-inside: avoid; }
.signature-box { min-width: 200px; text-align: center; }
.signature-company { font-weight: 700; margin-bottom: 36px; }
.signature-line { border-top: 1px solid #111; padding-top: 2px; }
.watermark { position: fixed; top: 42%; left: 0; right: 0; text-align: center;
  transform: rotate(-30deg); font-size: 80pt; font-weight: 700; color: rgba(200, 0, 0, 0.12);
  letter-spacing: 8px; z-index: 0; pointer-events: none; }
`;
