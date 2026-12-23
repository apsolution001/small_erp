#!/usr/bin/env node
/**
 * Builds the database ER diagram from the latest Drizzle snapshot.
 *
 *   node docs/db-diagram/build.mjs        (run after `db:generate`)
 *
 * Reads:  apps/api/drizzle/meta/_journal.json  → last entry → <NNNN>_snapshot.json
 *         apps/api/src/db/schema/*.ts           → which schema file (module) defines each table,
 *                                                 plus the JSDoc comment above each pgTable
 * Writes: docs/db-diagram/schema.json           → normalised schema (tables + relations)
 *         docs/db-diagram/index.html            → single-file viewer, schema.json inlined
 *
 * Plain Node ESM, no dependencies. The viewer is vanilla JS + inline SVG, no external assets.
 */
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(OUT_DIR, '..', '..');
const DRIZZLE_META = join(ROOT, 'apps', 'api', 'drizzle', 'meta');
const SCHEMA_DIR = join(ROOT, 'apps', 'api', 'src', 'db', 'schema');

// ---------------------------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------------------------

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`Cannot read JSON ${file}: ${err.message}`);
  }
}

/** The journal's highest idx entry and its snapshot. */
function latestSnapshot() {
  const journal = readJson(join(DRIZZLE_META, '_journal.json'));
  const entries = Array.isArray(journal.entries) ? journal.entries : [];
  if (entries.length === 0) throw new Error('Drizzle journal has no entries.');
  const last = entries.reduce((a, b) => (b.idx > a.idx ? b : a));
  const file = join(DRIZZLE_META, `${String(last.idx).padStart(4, '0')}_snapshot.json`);
  if (!existsSync(file)) throw new Error(`Snapshot for ${last.tag} not found: ${file}`);
  const snapshot = readJson(file);
  if (!snapshot.tables || typeof snapshot.tables !== 'object') {
    throw new Error(`Snapshot ${file} has no tables object.`);
  }
  return { tag: last.tag, snapshot };
}

/** JSDoc body → one plain paragraph. */
function cleanComment(raw) {
  return raw
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*\*\s?/, '').trim())
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** table name → { module, comment } from every `pgTable('<name>'` in the schema folder. */
function scanSchemaFiles() {
  const info = new Map();
  const files = readdirSync(SCHEMA_DIR).filter((f) => f.endsWith('.ts')).sort();
  const tableRe = /pgTable\(\s*['"]([^'"]+)['"]/g;
  const docRe =
    /\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*export\s+const\s+\w+\s*=\s*pgTable\(\s*['"]([^'"]+)['"]/g;
  for (const file of files) {
    const src = readFileSync(join(SCHEMA_DIR, file), 'utf8');
    const module = basename(file, '.ts');
    for (const m of src.matchAll(tableRe)) {
      if (info.has(m[1])) console.warn(`warn: table ${m[1]} defined in more than one schema file`);
      info.set(m[1], { module, comment: null });
    }
    for (const m of src.matchAll(docRe)) {
      const entry = info.get(m[2]);
      if (entry) entry.comment = cleanComment(m[1]) || null;
    }
  }
  return info;
}

// ---------------------------------------------------------------------------------------------
// Normalisation
// ---------------------------------------------------------------------------------------------

/** Columns that are unique on their own (column flag, 1-column constraint or plain unique index). */
function singleUniqueColumns(t) {
  const set = new Set();
  for (const c of Object.values(t.columns ?? {})) if (c.isUnique) set.add(c.name);
  for (const u of Object.values(t.uniqueConstraints ?? {})) {
    if (u.columns?.length === 1) set.add(u.columns[0]);
  }
  for (const i of Object.values(t.indexes ?? {})) {
    const cols = i.columns ?? [];
    if (i.isUnique && !i.where && cols.length === 1 && !cols[0].isExpression) {
      set.add(cols[0].expression);
    }
  }
  return set;
}

function buildColumns(t) {
  const compositePk = new Set(
    Object.values(t.compositePrimaryKeys ?? {}).flatMap((pk) => pk.columns ?? []),
  );
  const unique = singleUniqueColumns(t);
  return Object.values(t.columns ?? {}).map((c) => ({
    name: c.name,
    type: c.type,
    nullable: !c.notNull,
    default: c.default === undefined || c.default === null ? null : String(c.default),
    primaryKey: Boolean(c.primaryKey) || compositePk.has(c.name),
    unique: unique.has(c.name),
  }));
}

function buildForeignKeys(t) {
  return Object.values(t.foreignKeys ?? {})
    .map((fk) => ({
      name: fk.name,
      columns: fk.columnsFrom ?? [],
      refTable: fk.tableTo,
      refColumns: fk.columnsTo ?? [],
      onDelete: fk.onDelete ?? 'no action',
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function buildIndexes(t) {
  const out = Object.values(t.indexes ?? {}).map((i) => {
    const idx = {
      name: i.name,
      columns: (i.columns ?? []).map((c) => c.expression),
      unique: Boolean(i.isUnique),
    };
    if (i.where) idx.where = i.where;
    return idx;
  });
  for (const u of Object.values(t.uniqueConstraints ?? {})) {
    out.push({ name: u.name, columns: u.columns ?? [], unique: true });
  }
  for (const pk of Object.values(t.compositePrimaryKeys ?? {})) {
    out.push({ name: pk.name, columns: pk.columns ?? [], unique: true });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function buildChecks(t) {
  return Object.values(t.checkConstraints ?? {})
    .map((c) => ({ name: c.name, sql: c.value }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Table-level policies plus any top-level snapshot policy whose `on` names this table. */
function buildPolicies(t, snapshot) {
  const names = Object.values(t.policies ?? {}).map((p) => p.name);
  for (const p of Object.values(snapshot.policies ?? {})) {
    const on = String(p.on ?? '').replace(/"/g, '');
    if (on === t.name || on.endsWith(`.${t.name}`)) names.push(p.name);
  }
  return [...new Set(names)].sort();
}

/**
 * Row-level security lives in the hand-written (custom) migrations, which the Drizzle snapshot
 * does not record: read every migration's SQL for ENABLE ROW LEVEL SECURITY and CREATE POLICY,
 * in order, honouring DISABLE and DROP POLICY.
 */
function scanRlsFromMigrations() {
  const dir = join(ROOT, 'apps', 'api', 'drizzle');
  const enabled = new Set();
  const policies = new Map();
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    const sql = readFileSync(join(dir, file), 'utf8');
    const statement =
      /ALTER TABLE\s+"?(\w+)"?\s+(ENABLE|DISABLE) ROW LEVEL SECURITY|CREATE POLICY\s+"?(\w+)"?\s+ON\s+"?(\w+)"?|DROP POLICY(?: IF EXISTS)?\s+"?(\w+)"?\s+ON\s+"?(\w+)"?|DROP TABLE(?: IF EXISTS)?\s+"?(\w+)"?/gi;
    for (const m of sql.matchAll(statement)) {
      if (m[1]) (m[2].toUpperCase() === 'ENABLE' ? enabled.add(m[1]) : enabled.delete(m[1]));
      else if (m[3]) policies.set(m[4], new Set([...(policies.get(m[4]) ?? []), m[3]]));
      else if (m[5]) policies.get(m[6])?.delete(m[5]);
      else if (m[7]) {
        enabled.delete(m[7]);
        policies.delete(m[7]);
      }
    }
  }
  return { enabled, policies };
}

function buildTable(t, snapshot, fileInfo, rls) {
  const info = fileInfo.get(t.name);
  const table = { name: t.name, module: info?.module ?? 'other' };
  if (info?.comment) table.comment = info.comment;
  table.rls = Boolean(t.isRLSEnabled) || rls.enabled.has(t.name);
  table.columns = buildColumns(t);
  table.foreignKeys = buildForeignKeys(t);
  table.indexes = buildIndexes(t);
  table.checks = buildChecks(t);
  table.policies = [...new Set([...buildPolicies(t, snapshot), ...(rls.policies.get(t.name) ?? [])])].sort();
  return table;
}

function buildRelations(tables) {
  return tables.flatMap((t) =>
    t.foreignKeys.map((fk) => ({
      from: t.name,
      fromColumns: fk.columns,
      to: fk.refTable,
      toColumns: fk.refColumns,
      name: fk.name,
    })),
  );
}

function buildSchema() {
  const { tag, snapshot } = latestSnapshot();
  const fileInfo = scanSchemaFiles();
  const rls = scanRlsFromMigrations();
  const tables = Object.values(snapshot.tables)
    .map((t) => buildTable(t, snapshot, fileInfo, rls))
    .sort((a, b) => a.module.localeCompare(b.module) || a.name.localeCompare(b.name));
  return {
    generatedAt: new Date().toISOString(),
    migration: tag,
    tables,
    relations: buildRelations(tables),
  };
}

// ---------------------------------------------------------------------------------------------
// Sanity checks
// ---------------------------------------------------------------------------------------------

/** Every FK must point at an existing table and existing columns on both sides. */
function validate(schema) {
  const errors = [];
  const byName = new Map(schema.tables.map((t) => [t.name, t]));
  for (const r of schema.relations) {
    const from = byName.get(r.from);
    const to = byName.get(r.to);
    if (!to) {
      errors.push(`${r.name}: target table "${r.to}" does not exist`);
      continue;
    }
    const fromCols = new Set(from.columns.map((c) => c.name));
    const toCols = new Set(to.columns.map((c) => c.name));
    for (const c of r.fromColumns) if (!fromCols.has(c)) errors.push(`${r.name}: no ${r.from}.${c}`);
    for (const c of r.toColumns) if (!toCols.has(c)) errors.push(`${r.name}: no ${r.to}.${c}`);
  }
  return errors;
}

function warnings(schema) {
  return schema.tables
    .filter((t) => t.module === 'other')
    .map((t) => `table ${t.name} is not defined in any apps/api/src/db/schema/*.ts file (module "other")`);
}

// ---------------------------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------------------------

/** JSON that is safe inside <script type="application/json">. */
function inlineJson(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(new RegExp(String.fromCharCode(0x2028), 'g'), '\\u2028')
    .replace(new RegExp(String.fromCharCode(0x2029), 'g'), '\\u2029');
}

function renderHtml(schema) {
  return PAGE_HTML.replace('/*__DIAGRAM_CSS__*/', () => DIAGRAM_CSS)
    .replace('/*__PAGE_CSS__*/', () => PAGE_CSS)
    .replace('/*__PAGE_JS__*/', () => PAGE_JS)
    .replace('__SCHEMA_JSON__', () => inlineJson(schema));
}

function main() {
  const schema = buildSchema();
  const errors = validate(schema);
  for (const w of warnings(schema)) console.warn(`warn: ${w}`);
  if (errors.length > 0) {
    for (const e of errors) console.error(`error: ${e}`);
    throw new Error(`${errors.length} broken foreign key reference(s); nothing written.`);
  }
  const json = `${JSON.stringify(schema, null, 2)}\n`;
  const html = renderHtml(schema);
  writeFileSync(join(OUT_DIR, 'schema.json'), json);
  writeFileSync(join(OUT_DIR, 'index.html'), html);
  const columns = schema.tables.reduce((n, t) => n + t.columns.length, 0);
  console.log(
    `ER diagram for ${schema.migration}: ${schema.tables.length} tables, ${columns} columns, ` +
      `${schema.relations.length} relations → schema.json (${json.length} B), index.html (${html.length} B)`,
  );
}

// ---------------------------------------------------------------------------------------------
// Page template. Written without template-literal interpolation or backticks on purpose: the
// client code is plain ES5-style JS kept inside String.raw so its backslashes survive as-is.
// ---------------------------------------------------------------------------------------------

/** Diagram styles. Also embedded in the exported SVG, so the colour variables live here. */
const DIAGRAM_CSS = String.raw`
:root {
  --bg: #f6f7f9; --fg: #1c1f26; --muted: #646b78; --surface: #ffffff; --surface-2: #f1f3f6;
  --border: #d5d9e0; --edge: #8b93a3; --hl: #d9480f; --hl-soft: rgba(217, 72, 15, 0.14);
  --tenant: #fff1c2; --tenant-fg: #8a5300; --pk: #b7791f; --fk: #2b6cb0; --uq: #6b46c1;
  --head-l: 40%; --head-s: 52%; --cluster-a: 0.07; --dim: 0.16;
  --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
  --sans: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #14161b; --fg: #e5e7eb; --muted: #9aa2b1; --surface: #1d2027; --surface-2: #23272f;
    --border: #363b46; --edge: #6d7686; --hl: #ff8a4c; --hl-soft: rgba(255, 138, 76, 0.18);
    --tenant: #3a3017; --tenant-fg: #f3c969; --pk: #f0b429; --fk: #63b3ed; --uq: #b794f4;
    --head-l: 33%; --head-s: 45%; --cluster-a: 0.10; --dim: 0.14;
  }
}
.export-bg { fill: var(--bg); }
.cluster-box { fill: hsl(var(--h) var(--s, 60%) 50% / var(--cluster-a)); stroke: hsl(var(--h) var(--s, 60%) 45% / 0.35); stroke-width: 1; }
.cluster-title { font: 600 20px var(--sans); fill: hsl(var(--h) var(--s, 60%) var(--head-l)); }
.cluster-count { font: 400 13px var(--sans); fill: var(--muted); }
.tbl { cursor: pointer; }
.tbl-bg { fill: var(--surface); }
.tbl-outline { fill: none; stroke: var(--border); stroke-width: 1; }
.tbl-head { fill: hsl(var(--h) var(--s, var(--head-s)) var(--head-l)); }
.tbl-name { font: 600 13px var(--sans); fill: #ffffff; }
.tbl-badge { fill: rgba(255, 255, 255, 0.22); }
.tbl-badge-text { font: 700 10px var(--sans); fill: #ffffff; }
.row-bg { fill: transparent; }
.row.alt .row-bg { fill: var(--surface-2); }
.row.tenant .row-bg { fill: var(--tenant); }
.row:hover .row-bg { fill: var(--hl-soft); }
.row.focus .row-bg { fill: var(--hl-soft); stroke: var(--hl); stroke-width: 1.5; }
.row-key { font: 700 10px var(--mono); fill: var(--muted); }
.row-key.pk { fill: var(--pk); }
.row-key.fk { fill: var(--fk); }
.row-key.tk { fill: var(--tenant-fg); }
.row-name { font: 12px var(--mono); fill: var(--fg); }
.row-name.nullable { fill: var(--muted); }
.row.tenant .row-name { fill: var(--tenant-fg); font-weight: 700; }
.row-type { font: 12px var(--mono); fill: var(--muted); }
.tbl.sel .tbl-outline { stroke: var(--hl); stroke-width: 2.5; }
.tbl.related .tbl-outline { stroke: var(--hl); stroke-width: 1.5; }
.tbl.dim, .rel.dim, .cluster.dim { opacity: var(--dim); }
.rel { fill: none; stroke: var(--edge); stroke-width: 1.3; }
.rel:hover { stroke-width: 3; }
.rel.hl { stroke: var(--hl); stroke-width: 2.2; }
.rel.off { display: none; }
.mk { fill: none; stroke: var(--edge); stroke-width: 1.3; }
.mk-hl { fill: none; stroke: var(--hl); stroke-width: 1.8; }
.mk-dot { fill: var(--surface); }
.empty-note { font: 16px var(--sans); fill: var(--muted); }
`;

const PAGE_CSS = String.raw`
* { box-sizing: border-box; }
html, body { height: 100%; margin: 0; }
body { display: flex; flex-direction: column; background: var(--bg); color: var(--fg); font: 14px/1.45 var(--sans); }
button, input { font: inherit; color: inherit; }
header.bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; padding: 10px 16px; border-bottom: 1px solid var(--border); background: var(--surface); }
header.bar h1 { margin: 0; font-size: 17px; font-weight: 650; }
.meta { color: var(--muted); font-size: 13px; }
.meta code { font-family: var(--mono); font-size: 12px; }
.spacer { flex: 1; }
.search { position: relative; }
.search input { width: 280px; padding: 6px 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg); }
.search ul { position: absolute; z-index: 20; top: calc(100% + 4px); left: 0; width: 380px; max-height: 60vh; overflow: auto; margin: 0; padding: 4px; list-style: none; background: var(--surface); border: 1px solid var(--border); border-radius: 8px; box-shadow: 0 8px 24px rgba(0,0,0,.18); }
.search li { padding: 5px 8px; border-radius: 5px; cursor: pointer; font-family: var(--mono); font-size: 12px; }
.search li.active, .search li:hover { background: var(--hl-soft); }
.search li .kind { float: right; color: var(--muted); font-family: var(--sans); }
.search li.more { cursor: default; color: var(--muted); font-family: var(--sans); }
.btn { padding: 5px 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface); cursor: pointer; }
.btn:hover { background: var(--surface-2); }
.group { display: inline-flex; gap: 4px; align-items: center; }
label.opt { display: inline-flex; gap: 5px; align-items: center; font-size: 13px; cursor: pointer; user-select: none; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px 16px; border-bottom: 1px solid var(--border); background: var(--surface); }
.chip { display: inline-flex; align-items: center; gap: 6px; padding: 2px 10px 2px 6px; border: 1px solid var(--border); border-radius: 999px; background: var(--surface); cursor: pointer; font-size: 12.5px; }
.chip .sw { width: 12px; height: 12px; border-radius: 50%; background: hsl(var(--h) var(--s, 60%) var(--head-l)); }
.chip .n { color: var(--muted); }
.chip.off { opacity: .45; text-decoration: line-through; }
.chip.ctl { padding: 2px 10px; }
main { flex: 1; display: flex; min-height: 0; }
#stage { flex: 1; position: relative; overflow: hidden; }
#canvas { display: block; width: 100%; height: 100%; cursor: grab; user-select: none; -webkit-user-select: none; touch-action: none; }
#canvas.dragging { cursor: grabbing; }
.legend { position: absolute; left: 12px; bottom: 12px; display: flex; flex-wrap: wrap; gap: 4px 12px; max-width: 70%; padding: 6px 10px; font-size: 12px; color: var(--muted); background: var(--surface); border: 1px solid var(--border); border-radius: 8px; opacity: .95; }
.legend b { font-family: var(--mono); font-size: 11px; }
.legend .pk { color: var(--pk); } .legend .fk { color: var(--fk); } .legend .uq { color: var(--uq); } .legend .tk { color: var(--tenant-fg); }
.zoom-level { position: absolute; right: 12px; bottom: 12px; padding: 3px 8px; font-size: 12px; color: var(--muted); background: var(--surface); border: 1px solid var(--border); border-radius: 6px; }
#panel { width: 440px; max-width: 45vw; overflow: auto; padding: 14px 16px 24px; border-left: 1px solid var(--border); background: var(--surface); }
#panel[hidden] { display: none; }
#panel h2 { margin: 0 0 4px; font: 650 16px var(--mono); word-break: break-all; }
#panel h3 { margin: 18px 0 6px; font-size: 13px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); }
#panel .close { float: right; }
#panel p.comment { margin: 6px 0 0; color: var(--fg); }
#panel .tag { display: inline-block; margin-right: 6px; padding: 0 8px; border-radius: 999px; font-size: 12px; border: 1px solid var(--border); }
#panel .tag.mod { color: #fff; border: 0; background: hsl(var(--h) var(--s, 60%) var(--head-l)); }
#panel table { width: 100%; border-collapse: collapse; font-size: 12px; }
#panel th, #panel td { padding: 3px 6px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: top; }
#panel td.mono, #panel code { font-family: var(--mono); font-size: 12px; word-break: break-word; }
#panel tr.tenant td { background: var(--tenant); }
#panel ul { margin: 0; padding-left: 18px; }
#panel li { margin: 2px 0; }
#panel a.link { color: var(--fk); cursor: pointer; text-decoration: underline; }
#panel .none { color: var(--muted); }
.k-pk { color: var(--pk); font-weight: 700; } .k-fk { color: var(--fk); font-weight: 700; } .k-uq { color: var(--uq); font-weight: 700; } .k-tk { color: var(--tenant-fg); font-weight: 700; }
`;

const PAGE_JS = String.raw`
(function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';
  var AUDIT = { created_at: 1, updated_at: 1, created_by: 1, updated_by: 1 };
  var ORDER = ['auth', 'companies', 'platform', 'platform-settings', 'billing', 'announcements',
    'settings', 'masters', 'crm', 'sales', 'purchase', 'inventory', 'stock', 'production',
    'projects', 'accounts', 'documents', 'dashboard', 'audit', 'other'];
  var HUES = { auth: 0, companies: 28, platform: 262, 'platform-settings': 285, billing: 322,
    announcements: 345, settings: 188, masters: 140, crm: 205, sales: 222, purchase: 38,
    inventory: 92, stock: 162, production: 55, projects: 176, accounts: 245, documents: 120,
    dashboard: 302, audit: 12, other: 220 };
  var G = { ROW: 20, HEAD: 30, PADX: 10, GAPX: 70, GAPY: 30, CPAD: 24, CTITLE: 44, CGAP: 120, MINW: 210 };
  var MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';
  var SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
  var FONT = '12px ' + MONO, KFONT = '700 10px ' + MONO, HFONT = '600 13px ' + SANS;

  var S = null, T = {}, MODULES = [], L = null;
  var state = { hidden: {}, hideAudit: true, keysOnly: false, tenantLinks: false, selected: null, focusCol: null };
  var view = { x: 0, y: 0, k: 1 };
  var refs = { tables: {}, edges: [], clusters: {} };
  var $ = function (id) { return document.getElementById(id); };

  /* ---------- DOM helpers ---------- */
  function svg(tag, attrs, kids) { return build(document.createElementNS(NS, tag), attrs, kids); }
  function h(tag, attrs, kids) { return build(document.createElement(tag), attrs, kids); }
  function build(node, attrs, kids) {
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'text') node.textContent = v;
      else if (k === 'on') Object.keys(v).forEach(function (e) { node.addEventListener(e, v[e]); });
      else node.setAttribute(k, v);
    });
    (kids || []).forEach(function (c) { if (c) node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return node;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function hueStyle(mod) { return '--h:' + (HUES[mod] === undefined ? 220 : HUES[mod]) + (mod === 'other' || HUES[mod] === undefined ? ';--s:0%' : ''); }

  /* ---------- text measuring (canvas, same fonts as the SVG) ---------- */
  var ctx = document.createElement('canvas').getContext('2d');
  function textW(s, font) {
    if (!ctx) return Math.ceil(s.length * 7.4);
    ctx.font = font;
    return Math.ceil(ctx.measureText(s).width);
  }
  var KEYW = 0;

  /* ---------- schema ---------- */
  function loadSchema() {
    var inline = function () { return JSON.parse($('schema').textContent); };
    var valid = function (s) { return s && Array.isArray(s.tables) && Array.isArray(s.relations); };
    if (!/^https?:$/.test(location.protocol) || !window.fetch) return Promise.resolve(inline());
    return fetch('schema.json', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (s) { return valid(s) ? s : inline(); })
      .catch(function () { return inline(); });
  }

  function indexSchema() {
    T = {};
    S.tables.forEach(function (t) { T[t.name] = { t: t, fk: {}, out: [], inc: [] }; });
    S.relations.forEach(function (r, i) {
      r.id = i;
      r.tenant = r.to === 'companies' && r.fromColumns.length === 1 && r.fromColumns[0] === 'company_id';
      var a = T[r.from], b = T[r.to];
      if (a) { a.out.push(r); r.fromColumns.forEach(function (c) { a.fk[c] = r; }); }
      if (b) b.inc.push(r);
    });
    var seen = {};
    S.tables.forEach(function (t) { seen[t.module] = (seen[t.module] || 0) + 1; });
    MODULES = Object.keys(seen).sort(function (a, b) {
      var ia = ORDER.indexOf(a), ib = ORDER.indexOf(b);
      ia = ia < 0 ? 999 : ia; ib = ib < 0 ? 999 : ib;
      return ia - ib || a.localeCompare(b);
    }).map(function (m) { return { name: m, count: seen[m] }; });
  }

  function colOf(t, name) { for (var i = 0; i < t.columns.length; i++) if (t.columns[i].name === name) return t.columns[i]; return null; }
  function keyTokens(t, c) {
    var k = [];
    if (c.primaryKey) k.push('PK');
    if (T[t.name].fk[c.name]) k.push('FK');
    if (c.unique && !c.primaryKey) k.push('UQ');
    if (c.name === 'company_id') k.push('TK');
    return k;
  }
  function isKey(t, c) { return keyTokens(t, c).length > 0; }
  function rowsOf(t) {
    return t.columns.filter(function (c) {
      if (state.hideAudit && AUDIT[c.name]) return false;
      return !state.keysOnly || isKey(t, c);
    });
  }
  function shortType(type) {
    return String(type).replace('timestamp with time zone', 'timestamptz')
      .replace('timestamp without time zone', 'timestamp')
      .replace('character varying', 'varchar').replace('double precision', 'float8');
  }

  /* ---------- layout (deterministic: module order, then table name) ---------- */
  function boxSize(t, rows) {
    var w = textW(t.name, HFONT) + 2 * G.PADX + (t.rls ? 44 : 0);
    rows.forEach(function (c) {
      var rw = G.PADX + KEYW + textW(c.name + (c.nullable ? '?' : ''), FONT) + 20 + textW(shortType(c.type), FONT) + G.PADX;
      if (rw > w) w = rw;
    });
    return { w: Math.max(G.MINW, w), h: G.HEAD + rows.length * G.ROW + (rows.length ? 4 : 0) };
  }

  function layoutCluster(mod) {
    var items = S.tables.filter(function (t) { return t.module === mod; })
      .sort(function (a, b) { return a.name.localeCompare(b.name); })
      .map(function (t) { var rows = rowsOf(t); var s = boxSize(t, rows); return { t: t, rows: rows, w: s.w, h: s.h }; });
    var n = items.length, sw = 0, sh = 0, colW = 0;
    items.forEach(function (it) { sw += it.w; sh += it.h; colW = Math.max(colW, it.w); });
    var ncols = Math.max(1, Math.min(n, Math.round(Math.sqrt(n * (sh / n) / (sw / n)))));
    var colH = [];
    for (var i = 0; i < ncols; i++) colH.push(0);
    items.forEach(function (it) {
      var c = 0;
      for (var j = 1; j < ncols; j++) if (colH[j] < colH[c]) c = j;
      it.x = G.CPAD + c * (colW + G.GAPX);
      it.y = G.CTITLE + colH[c];
      colH[c] += it.h + G.GAPY;
    });
    var maxH = Math.max.apply(null, colH) - G.GAPY;
    return { mod: mod, items: items, w: 2 * G.CPAD + ncols * colW + (ncols - 1) * G.GAPX, h: G.CTITLE + maxH + G.CPAD };
  }

  function packClusters(clusters) {
    var area = 0, widest = 0;
    clusters.forEach(function (c) { area += c.w * c.h; widest = Math.max(widest, c.w); });
    var maxW = Math.max(widest, Math.sqrt(area) * 1.5);
    var x = 0, y = 0, rowH = 0;
    clusters.forEach(function (c) {
      if (x > 0 && x + c.w > maxW) { x = 0; y += rowH + G.CGAP; rowH = 0; }
      c.x = x; c.y = y;
      x += c.w + G.CGAP;
      rowH = Math.max(rowH, c.h);
    });
  }

  function layout() {
    var clusters = MODULES.filter(function (m) { return !state.hidden[m.name]; })
      .map(function (m) { return layoutCluster(m.name); });
    packClusters(clusters);
    var boxes = {}, minX = 0, minY = 0, maxX = 0, maxY = 0;
    clusters.forEach(function (c) {
      maxX = Math.max(maxX, c.x + c.w); maxY = Math.max(maxY, c.y + c.h);
      c.items.forEach(function (it) {
        var idx = {};
        it.rows.forEach(function (r, i) { idx[r.name] = i; });
        boxes[it.t.name] = { t: it.t, x: c.x + it.x, y: c.y + it.y, w: it.w, h: it.h, rows: it.rows, rowIdx: idx };
      });
    });
    L = { clusters: clusters, boxes: boxes, bounds: { x: minX, y: minY, w: maxX - minX, h: maxY - minY } };
  }

  /* ---------- relations geometry ---------- */
  function rowY(b, col) {
    var i = b.rowIdx[col];
    return i === undefined ? null : b.y + G.HEAD + i * G.ROW + G.ROW / 2;
  }
  function edgePath(a, ay, b, by) {
    var x1, x2, d1, d2, m;
    if (a === b || (b.x <= a.x + a.w && b.x + b.w >= a.x)) {
      x1 = a.x + a.w; x2 = b.x + b.w;
      m = Math.max(x1, x2) + 34 + Math.min(110, Math.abs(by - ay) * 0.08);
      return 'M' + x1 + ' ' + ay + ' C' + m + ' ' + ay + ' ' + m + ' ' + by + ' ' + x2 + ' ' + by;
    }
    if (b.x > a.x + a.w) { x1 = a.x + a.w; x2 = b.x; d1 = 1; d2 = -1; }
    else { x1 = a.x; x2 = b.x + b.w; d1 = -1; d2 = 1; }
    var dx = Math.max(40, Math.abs(x2 - x1) * 0.45);
    return 'M' + x1 + ' ' + ay + ' C' + (x1 + d1 * dx) + ' ' + ay + ' ' + (x2 + d2 * dx) + ' ' + by + ' ' + x2 + ' ' + by;
  }
  function edgeEnd(r) {
    var c = colOf(T[r.from].t, r.fromColumns[0]);
    return c && c.nullable ? 'zero-one' : 'one';
  }
  function setMarkers(path, r, hl) {
    var sfx = hl ? '-hl' : '';
    path.setAttribute('marker-start', 'url(#m-many' + sfx + ')');
    path.setAttribute('marker-end', 'url(#m-' + edgeEnd(r) + sfx + ')');
  }

  /* ---------- rendering ---------- */
  function drawCluster(c) {
    var g = svg('g', { 'class': 'cluster', style: hueStyle(c.mod), transform: 'translate(' + c.x + ',' + c.y + ')' }, [
      svg('rect', { 'class': 'cluster-box', width: c.w, height: c.h, rx: 14 }),
      svg('text', { 'class': 'cluster-title', x: G.CPAD, y: 30, text: c.mod }),
    ]);
    var tw = textW(c.mod, '600 20px ' + SANS);
    g.appendChild(svg('text', { 'class': 'cluster-count', x: G.CPAD + tw + 10, y: 30, text: c.items.length + (c.items.length === 1 ? ' table' : ' tables') }));
    refs.clusters[c.mod] = g;
    return g;
  }

  function drawRow(b, c, i) {
    var t = b.t, keys = keyTokens(t, c), y = G.HEAD + i * G.ROW;
    var cls = 'row' + (i % 2 ? ' alt' : '') + (c.name === 'company_id' ? ' tenant' : '');
    var keyCls = 'row-key' + (keys.indexOf('PK') >= 0 ? ' pk' : keys.indexOf('TK') >= 0 ? ' tk' : keys.indexOf('FK') >= 0 ? ' fk' : '');
    var tip = t.name + '.' + c.name + '  ' + c.type + (c.nullable ? '  NULL' : '  NOT NULL') +
      (c.default !== null ? '  DEFAULT ' + c.default : '') + (keys.length ? '  [' + keys.join(', ') + ']' : '');
    var fk = T[t.name].fk[c.name];
    if (fk) tip += '\n→ ' + fk.to + '.' + fk.toColumns.join(', ');
    if (c.name === 'company_id') tip += '\nTenant key: every query is scoped by the user’s company.';
    return svg('g', { 'class': cls, 'data-col': c.name }, [
      svg('title', { text: tip }),
      svg('rect', { 'class': 'row-bg', x: 1, y: y, width: b.w - 2, height: G.ROW }),
      svg('text', { 'class': keyCls, x: G.PADX, y: y + 14, text: keys.join(' ') }),
      svg('text', { 'class': 'row-name' + (c.nullable ? ' nullable' : ''), x: G.PADX + KEYW, y: y + 14, text: c.name + (c.nullable ? '?' : '') }),
      svg('text', { 'class': 'row-type', x: b.w - G.PADX, y: y + 14, 'text-anchor': 'end', text: shortType(c.type) }),
    ]);
  }

  function drawTable(b) {
    var t = b.t, rows = {};
    var g = svg('g', { 'class': 'tbl', 'data-table': t.name, style: hueStyle(t.module), transform: 'translate(' + b.x + ',' + b.y + ')' }, [
      svg('title', { text: t.name + ' (' + t.module + ')' + (t.comment ? '\n' + t.comment : '') }),
      svg('rect', { 'class': 'tbl-bg', width: b.w, height: b.h, rx: 6 }),
      svg('rect', { 'class': 'tbl-head', width: b.w, height: G.HEAD, rx: 6 }),
      b.rows.length ? svg('rect', { 'class': 'tbl-head', y: G.HEAD - 6, width: b.w, height: 6 }) : null,
      svg('text', { 'class': 'tbl-name', x: G.PADX, y: 20, text: t.name }),
    ]);
    if (t.rls) {
      g.appendChild(svg('rect', { 'class': 'tbl-badge', x: b.w - 42, y: 7, width: 34, height: 16, rx: 8 }));
      g.appendChild(svg('text', { 'class': 'tbl-badge-text', x: b.w - 25, y: 19, 'text-anchor': 'middle', text: 'RLS' }));
    }
    b.rows.forEach(function (c, i) { var r = drawRow(b, c, i); rows[c.name] = r; g.appendChild(r); });
    g.appendChild(svg('rect', { 'class': 'tbl-outline', width: b.w, height: b.h, rx: 6 }));
    refs.tables[t.name] = { g: g, rows: rows };
    return g;
  }

  function drawEdge(r) {
    var a = L.boxes[r.from], b = L.boxes[r.to];
    if (!a || !b) return null;
    var ay = rowY(a, r.fromColumns[0]), by = rowY(b, r.toColumns[0]);
    if (ay === null || by === null) return null;
    var p = svg('path', { 'class': 'rel', d: edgePath(a, ay, b, by) }, [
      svg('title', { text: r.from + '.' + r.fromColumns.join(', ') + '  →  ' + r.to + '.' + r.toColumns.join(', ') + '\n' + r.name }),
    ]);
    setMarkers(p, r, false);
    refs.edges.push({ r: r, p: p });
    return p;
  }

  function render() {
    var vp = $('viewport');
    clear(vp);
    refs = { tables: {}, edges: [], clusters: {} };
    var gc = svg('g', { 'class': 'clusters' }), ge = svg('g', { 'class': 'edges' }), gt = svg('g', { 'class': 'tables' });
    L.clusters.forEach(function (c) { gc.appendChild(drawCluster(c)); });
    S.relations.forEach(function (r) { var p = drawEdge(r); if (p) ge.appendChild(p); });
    Object.keys(L.boxes).forEach(function (n) { gt.appendChild(drawTable(L.boxes[n])); });
    vp.appendChild(gc); vp.appendChild(ge); vp.appendChild(gt);
    if (!L.clusters.length) vp.appendChild(svg('text', { 'class': 'empty-note', x: 0, y: 0, text: 'All modules are hidden. Turn one on above.' }));
    refs.edgeLayer = ge;
    applyHighlight();
    $('shown').textContent = Object.keys(L.boxes).length + ' shown, ' + refs.edges.length + ' relations drawn';
  }

  /* ---------- selection highlight ---------- */
  function relatedSet(sel) {
    var rel = {};
    if (!sel || !T[sel]) return rel;
    rel[sel] = 1;
    T[sel].out.forEach(function (r) { rel[r.to] = 1; });
    T[sel].inc.forEach(function (r) { rel[r.from] = 1; });
    return rel;
  }

  function applyHighlight() {
    var sel = state.selected && T[state.selected] ? state.selected : null;
    var rel = relatedSet(sel);
    Object.keys(refs.tables).forEach(function (n) {
      var cl = refs.tables[n].g.classList;
      cl.toggle('sel', n === sel);
      cl.toggle('related', !!sel && n !== sel && !!rel[n]);
      cl.toggle('dim', !!sel && !rel[n]);
      Object.keys(refs.tables[n].rows).forEach(function (c) {
        refs.tables[n].rows[c].classList.toggle('focus', n === sel && c === state.focusCol);
      });
    });
    Object.keys(refs.clusters).forEach(function (m) { refs.clusters[m].classList.toggle('dim', !!sel); });
    var top = [];
    refs.edges.forEach(function (e) {
      var touches = !!sel && (e.r.from === sel || e.r.to === sel);
      e.p.classList.toggle('hl', touches);
      e.p.classList.toggle('dim', !!sel && !touches);
      e.p.classList.toggle('off', e.r.tenant && !state.tenantLinks && !touches);
      setMarkers(e.p, e.r, touches);
      if (touches) top.push(e.p);
    });
    top.forEach(function (p) { refs.edgeLayer.appendChild(p); });
  }

  function select(name, col) {
    state.selected = name || null;
    state.focusCol = name ? (col || null) : null;
    applyHighlight();
    if (name) showPanel(name); else $('panel').hidden = true;
  }

  /* ---------- pan / zoom ---------- */
  function applyView() {
    $('viewport').setAttribute('transform', 'translate(' + view.x + ',' + view.y + ') scale(' + view.k + ')');
    $('zoom').textContent = Math.round(view.k * 100) + '%';
  }
  function stageSize() { var s = $('canvas'); return { w: s.clientWidth || 800, h: s.clientHeight || 600 }; }
  function clampK(k) { return Math.max(0.04, Math.min(4, k)); }
  function zoomAt(cx, cy, factor) {
    var k = clampK(view.k * factor);
    var wx = (cx - view.x) / view.k, wy = (cy - view.y) / view.k;
    view.k = k; view.x = cx - wx * k; view.y = cy - wy * k;
    applyView();
  }
  function fit() {
    var s = stageSize(), b = L.bounds, pad = 40;
    if (!b.w || !b.h) { view = { x: s.w / 2, y: s.h / 2, k: 1 }; applyView(); return; }
    var k = clampK(Math.min((s.w - 2 * pad) / b.w, (s.h - 2 * pad) / b.h, 1.5));
    view = { k: k, x: (s.w - b.w * k) / 2 - b.x * k, y: (s.h - b.h * k) / 2 - b.y * k };
    applyView();
  }
  function animateTo(target) {
    var from = { x: view.x, y: view.y, k: view.k }, t0 = null, dur = 280;
    function step(ts) {
      if (t0 === null) t0 = ts;
      var p = Math.min(1, (ts - t0) / dur), e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      view = { x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, k: from.k + (target.k - from.k) * e };
      applyView();
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }
  function centerOn(name, col) {
    var b = L.boxes[name];
    if (!b) return;
    var s = stageSize(), k = view.k < 0.7 ? 1 : view.k;
    var cy = col && rowY(b, col) !== null ? rowY(b, col) : b.y + Math.min(b.h / 2, (s.h / k) / 2 - 40);
    animateTo({ k: k, x: s.w / 2 - (b.x + b.w / 2) * k, y: s.h / 2 - cy * k });
  }

  function bindCanvas() {
    var c = $('canvas'), drag = null;
    c.addEventListener('wheel', function (e) {
      e.preventDefault();
      var r = c.getBoundingClientRect();
      var dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-dy * 0.0015));
    }, { passive: false });
    c.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false, target: e.target };
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      drag.moved = true; c.classList.add('dragging');
      view.x = drag.vx + dx; view.y = drag.vy + dy; applyView();
    });
    c.addEventListener('pointerup', function () {
      if (!drag) return;
      var d = drag; drag = null; c.classList.remove('dragging');
      if (d.moved) return;
      var tg = d.target && d.target.closest ? d.target.closest('.tbl') : null;
      var rowEl = d.target && d.target.closest ? d.target.closest('.row') : null;
      if (!tg) { select(null); return; }
      var name = tg.getAttribute('data-table');
      var col = rowEl ? rowEl.getAttribute('data-col') : null;
      if (name === state.selected && (col === state.focusCol || !col)) select(null);
      else select(name, col);
    });
    c.addEventListener('pointercancel', function () { drag = null; c.classList.remove('dragging'); });
  }

  /* ---------- side panel ---------- */
  function link(name, col) {
    return h('a', { 'class': 'link', text: name + (col ? '.' + col : ''), on: { click: function () { goTo(name, col); } } });
  }
  function section(title, items, empty) {
    return [h('h3', { text: title }), items && items.length ? items : h('p', { 'class': 'none', text: empty || 'None' })];
  }
  function columnsTable(t) {
    var head = h('tr', {}, ['Column', 'Type', 'Null', 'Default', 'Keys'].map(function (x) { return h('th', { text: x }); }));
    var rows = t.columns.map(function (c) {
      var keys = keyTokens(t, c).map(function (k) { return h('span', { 'class': 'k-' + k.toLowerCase(), text: k + ' ' }); });
      return h('tr', { 'class': c.name === 'company_id' ? 'tenant' : null }, [
        h('td', { 'class': 'mono', text: c.name }), h('td', { 'class': 'mono', text: c.type }),
        h('td', { text: c.nullable ? 'yes' : 'no' }), h('td', { 'class': 'mono', text: c.default === null ? '' : c.default }),
        h('td', {}, keys),
      ]);
    });
    return h('table', {}, [h('thead', {}, [head]), h('tbody', {}, rows)]);
  }
  function fkOutList(t) {
    var items = t.foreignKeys.map(function (fk) {
      return h('li', {}, [h('code', { text: fk.columns.join(', ') }), ' → ', link(fk.refTable, fk.refColumns.join(', ')),
        h('span', { 'class': 'none', text: '  on delete ' + fk.onDelete })]);
    });
    return items.length ? h('ul', {}, items) : null;
  }
  function fkInList(t) {
    var items = T[t.name].inc.slice().sort(function (a, b) { return a.from.localeCompare(b.from); }).map(function (r) {
      return h('li', {}, [link(r.from, r.fromColumns.join(', ')), ' → ', h('code', { text: r.toColumns.join(', ') })]);
    });
    return items.length ? h('ul', {}, items) : null;
  }
  function indexList(t) {
    var items = t.indexes.map(function (i) {
      return h('li', {}, [h('code', { text: i.name }), ' (' + i.columns.join(', ') + ')', i.unique ? h('strong', { text: ' unique' }) : null,
        i.where ? h('div', {}, ['where ', h('code', { text: i.where })]) : null]);
    });
    return items.length ? h('ul', {}, items) : null;
  }
  function checkList(t) {
    var items = t.checks.map(function (c) { return h('li', {}, [h('code', { text: c.name }), h('div', {}, [h('code', { text: c.sql })])]); });
    return items.length ? h('ul', {}, items) : null;
  }
  function showPanel(name) {
    var t = T[name].t, p = $('panel');
    clear(p);
    p.appendChild(h('button', { 'class': 'btn close', text: 'Close', on: { click: function () { select(null); } } }));
    p.appendChild(h('h2', { text: t.name }));
    p.appendChild(h('div', {}, [h('span', { 'class': 'tag mod', style: hueStyle(t.module), text: t.module }),
      h('span', { 'class': 'tag', text: t.rls ? 'RLS on' : 'RLS off' }), h('span', { 'class': 'tag', text: t.columns.length + ' columns' })]));
    if (t.comment) p.appendChild(h('p', { 'class': 'comment', text: t.comment }));
    var parts = [].concat(
      section('Columns', columnsTable(t)),
      section('References (FK out)', fkOutList(t)),
      section('Referenced by (FK in)', fkInList(t)),
      section('Indexes', indexList(t)),
      section('Checks', checkList(t)),
      section('Policies', t.policies.length ? h('ul', {}, t.policies.map(function (x) { return h('li', {}, [h('code', { text: x })]); })) : null));
    parts.forEach(function (x) { p.appendChild(x); });
    p.hidden = false;
    p.scrollTop = 0;
  }

  /* ---------- search ---------- */
  var results = [], active = 0;
  function searchMatches(q) {
    q = q.trim().toLowerCase();
    if (!q) return [];
    var out = [];
    S.tables.forEach(function (t) {
      var n = t.name.toLowerCase(), i = n.indexOf(q);
      if (i >= 0) out.push({ table: t.name, col: null, score: n === q ? 0 : i === 0 ? 1 : 2 });
      t.columns.forEach(function (c) {
        var cn = c.name.toLowerCase(), full = n + '.' + cn;
        if (cn.indexOf(q) >= 0 || (q.indexOf('.') >= 0 && full.indexOf(q) >= 0)) {
          out.push({ table: t.name, col: c.name, score: cn === q || full === q ? 3 : cn.indexOf(q) === 0 ? 4 : 5 });
        }
      });
    });
    out.sort(function (a, b) { return a.score - b.score || a.table.localeCompare(b.table) || String(a.col).localeCompare(String(b.col)); });
    return out;
  }
  function renderResults() {
    var ul = $('results');
    clear(ul);
    if (!results.length) { ul.hidden = !$('search').value.trim(); if (!ul.hidden) ul.appendChild(h('li', { 'class': 'more', text: 'No match' })); return; }
    results.slice(0, 60).forEach(function (m, i) {
      ul.appendChild(h('li', { 'class': i === active ? 'active' : null, on: { mousedown: function (e) { e.preventDefault(); pick(i); } } }, [
        h('span', { 'class': 'kind', text: m.col ? 'column' : 'table' }), m.col ? m.table + '.' + m.col : m.table]));
    });
    if (results.length > 60) ul.appendChild(h('li', { 'class': 'more', text: (results.length - 60) + ' more, type more to narrow' }));
    ul.hidden = false;
  }
  function pick(i) {
    var m = results[i];
    if (!m) return;
    $('results').hidden = true;
    goTo(m.table, m.col);
  }
  function bindSearch() {
    var input = $('search');
    input.addEventListener('input', function () { results = searchMatches(input.value); active = 0; renderResults(); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { active = Math.min(active + 1, Math.min(results.length, 60) - 1); renderResults(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { active = Math.max(active - 1, 0); renderResults(); e.preventDefault(); }
      else if (e.key === 'Enter') { pick(active); e.preventDefault(); }
      else if (e.key === 'Escape') { $('results').hidden = true; input.blur(); }
    });
    input.addEventListener('blur', function () { $('results').hidden = true; });
    input.addEventListener('focus', function () { if (input.value.trim()) renderResults(); });
  }

  function goTo(name, col) {
    var t = T[name];
    if (!t) return;
    if (state.hidden[t.t.module]) { delete state.hidden[t.t.module]; renderChips(); relayout(false); }
    select(name, col);
    centerOn(name, col);
  }

  /* ---------- module chips + options ---------- */
  function renderChips() {
    var box = $('chips');
    clear(box);
    MODULES.forEach(function (m) {
      box.appendChild(h('button', { 'class': 'chip' + (state.hidden[m.name] ? ' off' : ''), style: hueStyle(m.name), title: 'Show / hide ' + m.name,
        on: { click: function () { toggleModule(m.name); } } }, [h('span', { 'class': 'sw' }), m.name, h('span', { 'class': 'n', text: String(m.count) })]));
    });
    box.appendChild(h('button', { 'class': 'chip ctl', text: 'All', on: { click: function () { setAll(false); } } }));
    box.appendChild(h('button', { 'class': 'chip ctl', text: 'None', on: { click: function () { setAll(true); } } }));
  }
  function setAll(hidden) {
    state.hidden = {};
    if (hidden) MODULES.forEach(function (m) { state.hidden[m.name] = true; });
    renderChips(); relayout(true);
  }
  function toggleModule(mod) {
    if (state.hidden[mod]) delete state.hidden[mod]; else state.hidden[mod] = true;
    renderChips(); relayout(true);
  }
  function relayout(refit) {
    if (state.selected && state.hidden[T[state.selected].t.module]) { state.selected = null; state.focusCol = null; $('panel').hidden = true; }
    layout(); render();
    if (!refit) return;
    if (state.selected) centerOn(state.selected, state.focusCol); else fit();
  }
  function bindOptions() {
    var opts = { 'opt-audit': 'hideAudit', 'opt-keys': 'keysOnly', 'opt-tenant': 'tenantLinks' };
    Object.keys(opts).forEach(function (id) {
      var el = $(id);
      el.checked = state[opts[id]];
      el.addEventListener('change', function () {
        state[opts[id]] = el.checked;
        if (id === 'opt-tenant') applyHighlight(); else relayout(true);
      });
    });
    $('zoom-in').addEventListener('click', function () { var s = stageSize(); zoomAt(s.w / 2, s.h / 2, 1.25); });
    $('zoom-out').addEventListener('click', function () { var s = stageSize(); zoomAt(s.w / 2, s.h / 2, 0.8); });
    $('zoom-fit').addEventListener('click', fit);
    $('export').addEventListener('click', downloadSvg);
    document.addEventListener('keydown', function (e) {
      if (e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
      if (e.key === '/') { e.preventDefault(); $('search').focus(); }
      else if (e.key === 'Escape') select(null);
      else if (e.key === 'f') fit();
    });
  }

  /* ---------- export ---------- */
  function downloadSvg() {
    var s = stageSize(), clone = $('canvas').cloneNode(true);
    clone.removeAttribute('id'); clone.removeAttribute('class');
    clone.setAttribute('xmlns', NS);
    clone.setAttribute('width', s.w); clone.setAttribute('height', s.h);
    clone.setAttribute('viewBox', '0 0 ' + s.w + ' ' + s.h);
    var style = document.createElementNS(NS, 'style');
    style.textContent = $('diagram-css').textContent;
    clone.insertBefore(svg('rect', { 'class': 'export-bg', width: s.w, height: s.h }), clone.firstChild);
    clone.insertBefore(style, clone.firstChild);
    var data = '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(clone);
    var url = URL.createObjectURL(new Blob([data], { type: 'image/svg+xml;charset=utf-8' }));
    var a = h('a', { href: url, download: 'small-erp-db-' + S.migration + '.svg' });
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1000);
  }

  /* ---------- boot ---------- */
  function header() {
    var cols = S.tables.reduce(function (n, t) { return n + t.columns.length; }, 0);
    var when = new Date(S.generatedAt);
    $('migration').textContent = S.migration;
    $('generated').textContent = isNaN(when) ? S.generatedAt : when.toLocaleString();
    $('counts').textContent = S.tables.length + ' tables · ' + cols + ' columns · ' + S.relations.length + ' relations';
  }
  function boot(schema) {
    S = schema;
    KEYW = textW('PK FK TK', KFONT) + 10;
    indexSchema(); header(); renderChips(); bindOptions(); bindSearch(); bindCanvas();
    layout(); render(); fit();
  }
  loadSchema().then(boot).catch(function (err) {
    document.body.appendChild(h('pre', { style: 'padding:16px;color:#c00', text: 'Could not load the schema: ' + (err && err.message ? err.message : err) }));
  });
})();
`;

const PAGE_HTML = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Small ERP — Database ER diagram</title>
<style id="diagram-css">/*__DIAGRAM_CSS__*/</style>
<style>/*__PAGE_CSS__*/</style>
</head>
<body>
<header class="bar">
  <div>
    <h1>Small ERP — Database ER diagram</h1>
    <div class="meta">Migration <code id="migration"></code> · generated <span id="generated"></span> · <span id="counts"></span> · <span id="shown"></span></div>
  </div>
  <div class="spacer"></div>
  <div class="search">
    <input id="search" type="search" placeholder="Search table or column  ( / )" autocomplete="off" spellcheck="false" aria-label="Search table or column">
    <ul id="results" hidden></ul>
  </div>
  <label class="opt"><input type="checkbox" id="opt-audit"> Hide audit columns</label>
  <label class="opt"><input type="checkbox" id="opt-keys"> Keys only</label>
  <label class="opt" title="company_id → companies on every business table"><input type="checkbox" id="opt-tenant"> Tenant links</label>
  <div class="group">
    <button class="btn" id="zoom-out" title="Zoom out">−</button>
    <button class="btn" id="zoom-in" title="Zoom in">+</button>
    <button class="btn" id="zoom-fit" title="Fit everything (f)">Fit</button>
    <button class="btn" id="export" title="Download the current view as SVG">Download SVG</button>
  </div>
</header>
<nav class="chips" id="chips" aria-label="Modules"></nav>
<main>
  <div id="stage">
    <svg id="canvas" role="img" aria-label="Database ER diagram">
      <defs>
        <marker id="m-many" viewBox="-16 -8 18 16" refX="0" refY="0" markerWidth="18" markerHeight="16" markerUnits="userSpaceOnUse" orient="auto-start-reverse" overflow="visible"><path class="mk" d="M-12 0 L0 -6 M-12 0 L0 6 M-12 0 L0 0"/></marker>
        <marker id="m-one" viewBox="-16 -8 18 16" refX="0" refY="0" markerWidth="18" markerHeight="16" markerUnits="userSpaceOnUse" orient="auto-start-reverse" overflow="visible"><path class="mk" d="M-5 -6 L-5 6 M-9 -6 L-9 6"/></marker>
        <marker id="m-zero-one" viewBox="-16 -8 18 16" refX="0" refY="0" markerWidth="18" markerHeight="16" markerUnits="userSpaceOnUse" orient="auto-start-reverse" overflow="visible"><path class="mk" d="M-5 -6 L-5 6"/><circle class="mk mk-dot" cx="-11" cy="0" r="3"/></marker>
        <marker id="m-many-hl" viewBox="-16 -8 18 16" refX="0" refY="0" markerWidth="18" markerHeight="16" markerUnits="userSpaceOnUse" orient="auto-start-reverse" overflow="visible"><path class="mk-hl" d="M-12 0 L0 -6 M-12 0 L0 6 M-12 0 L0 0"/></marker>
        <marker id="m-one-hl" viewBox="-16 -8 18 16" refX="0" refY="0" markerWidth="18" markerHeight="16" markerUnits="userSpaceOnUse" orient="auto-start-reverse" overflow="visible"><path class="mk-hl" d="M-5 -6 L-5 6 M-9 -6 L-9 6"/></marker>
        <marker id="m-zero-one-hl" viewBox="-16 -8 18 16" refX="0" refY="0" markerWidth="18" markerHeight="16" markerUnits="userSpaceOnUse" orient="auto-start-reverse" overflow="visible"><path class="mk-hl" d="M-5 -6 L-5 6"/><circle class="mk-hl mk-dot" cx="-11" cy="0" r="3"/></marker>
      </defs>
      <g id="viewport"></g>
    </svg>
    <div class="legend">
      <span><b class="pk">PK</b> primary key</span>
      <span><b class="fk">FK</b> foreign key</span>
      <span><b class="uq">UQ</b> unique</span>
      <span><b class="tk">TK</b> tenant key (company_id)</span>
      <span><b>name?</b> nullable</span>
      <span>crow's foot = many side (FK) · || = exactly one · |o = zero or one</span>
      <span>drag to pan · wheel to zoom · click a table</span>
    </div>
    <div class="zoom-level" id="zoom">100%</div>
  </div>
  <aside id="panel" hidden aria-label="Table details"></aside>
</main>
<script type="application/json" id="schema">__SCHEMA_JSON__</script>
<script>/*__PAGE_JS__*/</script>
</body>
</html>
`;

try {
  main();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
