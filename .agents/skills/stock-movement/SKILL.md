---
name: stock-movement
description: "Rules, checklist and fault-finding for anything in small_erp that changes stock: opening stock, goods receipt (GRN), purchase return, delivery challan, sales return, stock adjustment, stock transfer, daily production entry. Use before building, changing, testing or reviewing anything that moves stock or reads stock on hand, and when the user says stock increase, stock decrease, stock in / out, stock not updating, wrong stock, stock mismatch or negative stock."
---

# Stock movement

Stock on hand must always be traceable to the documents that caused it. **One rule above all: every stock change is a stock-ledger row, written in the same database transaction as its document.**

## When to use this

- You build or change a document, a Post / Cancel action, a posting setting, a unit conversion or a report that touches stock.
- Someone says stock did not go up or down, or the number is wrong: go to "Stock did not change".
- To test a stock change, use the `stock-tester` agent.

## Which documents move stock

| Document | Effect |
|---|---|
| Opening Stock | IN (one time per item + warehouse) |
| Goods Receipt (GRN) | IN |
| Purchase Return | OUT |
| Delivery Challan | OUT |
| Sales Return | IN |
| Stock Adjustment | IN or OUT |
| Stock Transfer | OUT from one warehouse + IN to another (both rows in one transaction) |
| Daily Production Entry | RM OUT, FG IN, Scrap IN, each in its line's own warehouse |

Quotation, Sales Order, Purchase Order, Sales Invoice and Purchase Bill **do not** move stock. (Stock leaves on the Delivery Challan and arrives on the GRN.)

## When stock moves

| Status | Stock |
|---|---|
| DRAFT (create, edit, delete) | Nothing moves |
| POSTED | The full effect of the document, once |
| CANCELLED (from POSTED only) | Opposite rows, so the document's total effect is zero |

- **Post is a separate step by default.** Company settings can make **goods receipts** and **purchase returns** post when they are saved. The other six documents always need Post.
- **A posted stock document is never edited.** To correct it, cancel it and make a new one.

## Stock ledger row

Each row has `company_id`, item, warehouse, bin (only when the warehouse uses bins), `qty_in` or `qty_out` (one is positive, the other is 0), document type, document id, document line id, posting date (the **document date**, not the save time) and the user who created it.

Quantities are always in the item's **main unit**. Purchase and sales lines can be entered in the second unit: `qty = entered_qty × uom_factor`. Always post `qty`, never `entered_qty`.

## How to post

- Use the **core stock service** (`apps/api/src/core/stock/stock.service.ts`). Only `stock.repo.ts` beside it writes `stock_ledger` and `stock_balances`. Never write to them from a feature.
- The document save and the ledger post happen in **one transaction**. If either fails, both roll back.
- **Post:** `postStock`. It refuses a document that already has stock posted.
- **Cancel:** `reverseStock`. It writes opposite rows with the original posting date. Ledger rows are never changed or deleted.
- **Edit:** `replaceStock` reverses the old effect and posts the new one as one net change. No feature calls it today, because posted documents are not edited.
- Quantities use `numeric(15,3)` and decimal strings, never float.
- **Stock on hand** is kept in `stock_balances`, one row per company + item + warehouse + bin. The service updates it in the same transaction as the ledger, and it must always equal sum(qty_in) − sum(qty_out). The ledger is the source of truth.
- **Negative stock** is stopped twice: the service locks the balance rows (`FOR UPDATE`) and checks them, and the database has a `CHECK (qty >= 0)`.
- **Low stock:** the Low Stock report, its menu count and a dashboard card read `stock_balances` live. The planned notification job after posting is **not built yet**, so don't rely on it.

## Checklist: change or add a stock document

1. **Scope.** Is it in the README and the table above? If not, stop and ask the owner.
2. **Direction.** Write down for each line: item, warehouse, bin, IN or OUT, and what cancel does.
3. **Type.** For a new document, add its key to `DOCUMENT_TYPES` (`packages/shared/src/masters/company.ts`) and to `STOCK_DOCUMENT_TYPES` (`core/stock/stock.types.ts`). The service refuses any other type.
4. **Post.** In one `withTenant` transaction: lock the document, check its status, call `postStock`, take the number, set POSTED, write the audit row. Copy `modules/inventory/adjustment/adjustment.service.ts`.
5. **Cancel.** Same transaction rules, with `reverseStock`. Only a POSTED document can be cancelled.
6. **Post on save.** If a setting can skip the Post step, both ways must use the same posting function (see `postReceipt` in `modules/purchase/receipt/receipt.service.ts`).
7. **Stock Ledger report.** Add the document's number to `modules/inventory/stock-ledger/stock-ledger.repo.ts` and its page link to `ledger-documents.ts` in the web app.
8. **Reconcile.** Add the document to `docs` in [`reconcile.sql`](../../../.claude/skills/stock-movement/reconcile.sql). If you changed a direction, warehouse, bin or quantity rule, change it there too.
9. **Tests.** Cover every row of the matrix in `.claude/agents/stock-tester.md`, then verify as below.

## Stock did not change: check in this order

1. **Is it still a draft?** Drafts move nothing. Open the document and press Post.
2. **Is it the right document?** Orders, invoices and bills never move stock. Look for the challan or the GRN.
3. **Is it cancelled?** Then its IN and OUT rows cancel each other out.
4. **Are you looking at the right place?** Check the company, item, warehouse and bin. A transfer or production entry can use more than one warehouse.
5. **Is it the date or the unit?** The Stock Ledger filters by document date. 2 BOX of 12 shows as 24 pieces.
6. **Was Post refused?** `insufficient_stock` (422) means nothing was saved. The message names the item, the warehouse and what is available.
7. **Is the screen old?** Reload the page. If that fixes it, the web app is not refreshing its cached data after Post.
8. **Is the data wrong?** Run `reconcile.sql`. Any row is a real fault:
   - `DOCUMENT_LEDGER`: the document and the ledger disagree. Look at the feature's post / cancel code.
   - `LEDGER_BALANCE`: the ledger and stock on hand disagree. Something wrote around the stock service.
   - `NEGATIVE_STOCK`: a balance is below zero.

Fix the cause in the code. Never correct `stock_ledger` or `stock_balances` by hand.

## How to verify

1. Run the stock tests (`stock-tester` has the commands). They use the `small_erp_test` database only.
2. Run [`reconcile.sql`](../../../.claude/skills/stock-movement/reconcile.sql) on the dev database (the command is at the top of the file). It is read-only. **No rows = stock is right.**

Both are needed: tests check the code, reconcile checks the data already saved.

## Warehouses

- Every row has a warehouse. If the company has **only one** warehouse, the UI picks it automatically and doesn't ask.
- Bins and multiple locations are for stock tracking only. Production is central.

## Decided by the owner (2026-12-09)

1. **Negative stock is blocked.** Any save (or edit or cancel) that would make stock on hand go below zero for an item + warehouse (+ bin) is rejected with a clear validation error naming the item, the warehouse and the available quantity. Check this **inside the same transaction**, after locking the affected item + warehouse rows (for example `SELECT … FOR UPDATE` on a per-item-warehouse row), so two users saving at the same time can't both pass the check.
2. **Quantity only for now.** No stock valuation (no average cost, no FIFO). Reports show quantities only. Don't add cost columns to the stock ledger until the owner decides.
3. **Daily Production Entry takes RM from a warehouse the user chooses.**

## Decided by the owner (2026-12-28)

4. **Returned material is not usable.** What goes back to the supplier on a posted purchase return, all or part of it, leaves stock at once and cannot be used in any document.
5. **Show an item only if stock is available**, in lists used to take stock out: delivery challan, stock transfer (From warehouse), production raw material (the line's warehouse) and stock adjustment "Remove". Use `inStockItemOptions` (web), which calls `GET /api/masters/items/options?inStock=true&warehouseId=…`. The return forms list only receipts and challans with something left to return (`returnable=true`). Lists that bring stock in, and orders and quotations, are not filtered by stock.

## Standard rules (2026-12-28, chosen by Claude because the owner delegated them)

6. **Returns lower what can be billed.** Purchase bill: received − returned − billed. Sales invoice: delivered − returned − invoiced. A bill already posted is not changed by a later return.
7. **Fixed after use:** an item's main unit and a unit's decimals (no lowering) once any document uses the item, drafts too; a warehouse's "Uses bins" once it has stock history.
8. **An item or warehouse holding stock can't be deactivated.** A cancel is still allowed later and can put stock back there; reactivate it to use that stock.
9. **No future date on a stock posting** (India date, checked in the stock service, field `documentDate`). Drafts may have one. Cancels are not checked.
10. **The default warehouse** is prefilled on stock-out lines only when it has stock of the item.
11. **The purchase return's receipt list** also needs stock of the item in the receipt's warehouse.

A new document line table with a quantity must be added to `QUANTITY_TABLES` in `modules/masters/item/item-usage.repo.ts`.
