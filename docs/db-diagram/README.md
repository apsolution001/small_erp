# Database ER diagram

Generated from the latest Drizzle snapshot. Do not edit the output files by hand.

| File | What it is |
|---|---|
| `build.mjs` | Generator (plain Node, no dependencies). Reads `apps/api/drizzle/meta/_journal.json`, takes the last entry's `<NNNN>_snapshot.json`, and maps each table to its module (the `apps/api/src/db/schema/*.ts` file that defines it). |
| `schema.json` | The whole schema: tables, columns, foreign keys, indexes, checks, policies, RLS flag, module, and the relations list. |
| `index.html` | Interactive diagram in a single file. The schema JSON is inlined, so it also works from disk. |

## Regenerate

Run this after every `db:generate`, from the repo root:

```sh
node docs/db-diagram/build.mjs
```

The script stops without writing anything if a foreign key points to a table or column that does not exist.

## Open

Double-click `index.html`. Over `file://` it uses the inlined copy. When served over http it loads `schema.json` first and falls back to the inlined copy.

- Drag to pan. Use the wheel or the `+` / `−` / **Fit** buttons to zoom (`f` = fit).
- Search (`/`) finds tables and columns (`table.column` also works). Picking a result centres it.
- Click a table to highlight it, its relations and the tables it links to. The side panel shows the table's columns, FKs in and out, indexes, checks and policies.
- Module chips turn modules on and off. Relations to hidden tables are hidden too.
- **Hide audit columns** (on by default) hides `created_at`, `updated_at`, `created_by` and `updated_by`. **Keys only** shows only the PK, FK, unique and `company_id` rows. **Tenant links** draws every `company_id → companies` line. These are off by default to cut clutter, but the selected table's links are always drawn.
- **Download SVG** saves the current view.
