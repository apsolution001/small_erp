# Project Knowledge Graph — Small ERP

Built with [Graphify](https://github.com/Graphify-Labs/graphify) (`graphify 0.9.93`, code-only mode, no LLM cost).
The graph is generated from source + Drizzle SQL migrations at commit `ccddb9d5`.

## What is inside

```
graphify/
├─ README.md          this file
├─ ARCHITECTURE.md    curated map: layers, modules, request + stock flows
└─ graphify-out/
   ├─ graph.html      interactive node-level graph (open in a browser)
   ├─ CALLFLOW.html   Mermaid architecture / call-flow diagrams
   ├─ GRAPH_REPORT.md generated report (hubs, communities, paths)
   ├─ graph.json      full graph: 6,496 nodes, 28,034 edges, 158 communities
   └─ cache/          AST cache (safe to delete, speeds up rebuilds)
```

## Query it

```bash
# natural-language query (returns a scoped subgraph)
graphify query "how does stock posting work for a delivery challan?" --graph graphify/graphify-out/graph.json

# what breaks if I change a symbol
graphify affected withTenant --graph graphify/graphify-out/graph.json

# path between two things
graphify path "withTenant" "writeAudit" --graph graphify/graphify-out/graph.json

# explain one node
graphify explain "stock-ledger" --graph graphify/graphify-out/graph.json

# most connected hubs
graphify god-nodes --graph graphify/graphify-out/graph.json --top 20
```

Terse structural lookups (`def`, `callers`, `callees`, `chain`, `importers`, `tests`, `outline`)
accept `--graph graphify/graphify-out/graph.json` too.

## Rebuild / update

Code files are re-extracted locally via tree-sitter AST — no API key needed.

```bash
# full rebuild of the graph into this folder
graphify extract . --code-only --force --out graphify
graphify cluster-only graphify --no-label
graphify export html --graph graphify/graphify-out/graph.json --node-limit 8000
graphify export callflow-html --graph graphify/graphify-out/graph.json \
  --report graphify/graphify-out/GRAPH_REPORT.md \
  --output graphify/graphify-out/CALLFLOW.html
```

After routine code changes, `graphify update .` works only if the graph lives in
`graphify-out/` at the scan root, so for this layout use the full rebuild above.

Requirements: `graphify` CLI and the extra SQL grammar (`uv tool install "graphifyy[sql]"`) so Drizzle
migration SQL contributes schema nodes.

## Notes

- `--no-label` was used: no LLM backend is configured, so communities are named `Community N`.
  Set an API key and run `graphify label graphify --graph graphify/graphify-out/graph.json` to name them.
- `graphify-out/cache/` is gitignored; the large generated files (`graph.json`, `graph.html`,
  `CALLFLOW.html`) are left uncommitted until the owner decides whether to commit them.
