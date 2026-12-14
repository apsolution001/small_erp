---
name: document-numbering
description: The fixed small_erp document number format (PPP-MMYY-NNNN), per-company prefixes per document type, monthly reset, the 9999 limit and safe concurrent numbering. Use when building or changing any document that gets a number (quotation, order, challan, invoice, PO, GRN, bill, receipt, payment, returns, adjustment, transfer, production entry).
---

# Document numbering

Decided by the owner on 2026-12-09. Applies to **every** numbered document.

## Format

```
PPP-MMYY-NNNN        example: INV-1226-0000
```

| Part | Rule |
|---|---|
| `PPP` | 3-letter prefix, **set by the company for each document type** in settings. Exactly 3 characters, A–Z, stored in upper case |
| `MMYY` | Month (2 digits) + year (2 digits) **of the document date** |
| `NNNN` | 4-digit series. **Starts at `0000`** and goes up to `9999` |
| `-` | Dash between the parts |

## Prefixes

- One prefix per document type, per company. Two document types in the same company **can't share a prefix** (validated in settings).
- New companies get default prefixes, which they can change:

| Document | Default | Document | Default |
|---|---|---|---|
| Quotation | QUO | Purchase Order | POR |
| Sales Order | SOR | Goods Receipt | GRN |
| Delivery Challan | DCH | Purchase Bill | PBL |
| Sales Invoice | INV | Purchase Return | PRT |
| Sales Return | SRT | Payment | PAY |
| Receipt | RCP | Stock Adjustment | ADJ |
| Opening Stock | OPS | Stock Transfer | STR |
| Daily Production Entry | PRD | | |

- Changing a prefix affects **new** numbers only. Existing documents keep their numbers.

## Series

- The series **resets to `0000` every month**, separately for each company + document type.
- If the series for a company + document type + month is already at `9999`, the save is **blocked** with a clear error for the company admin. Nothing is renumbered, and the series never grows to 5 digits.
- A number is never reused: cancelled and deleted documents keep theirs, and editing a document never changes its number.

## How to implement (core numbering service: `apps/api/src/core/numbering/`)

- Counter table: `document_series(company_id, doc_type, period_mmyy, last_no)`, unique on the first three columns, with RLS like every company table.
- The next number is taken **inside the same transaction as the document insert**, with an atomic upsert-and-increment (`INSERT … ON CONFLICT … DO UPDATE SET last_no = last_no + 1 RETURNING last_no`). Two users saving at the same time can never get the same number, and a rolled-back save leaves no gap.
- The first number of a month is `0000` (the counter row is created with `last_no = 0` and returned as-is).
- Store the full number on the document, unique on `(company_id, doc_type, number)`.
- Features call the service and never build numbers themselves.

## Which month

`MMYY` comes from the **document date** the user enters, not the save date (owner, 2026-12-09). A document dated 30 November but entered on 2 December gets `…-1126-…` and takes the next number in **November's** series. The counter row is keyed by the document date's month, so it works the same way.

## Must be tested

First number of a month is `0000` · a back-dated document takes its own month's series · the next month restarts at `0000` · two parallel saves get different numbers · a failed save doesn't use up a number · the save at `9999` is blocked · company A's series doesn't affect company B · duplicate prefixes are rejected in settings.
