---
name: stock-movement
description: Rules for any small_erp document or action that changes stock (opening stock, GRN, purchase return, delivery challan, sales return, stock adjustment, stock transfer, daily production entry). Use before building, changing or reviewing anything that moves stock or reads stock on hand.
---

# Stock movement

Stock on hand must always be traceable to the documents that caused it. **One rule above all: every stock change is a stock-ledger row, written in the same database transaction as its document.**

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
| Daily Production Entry | RM OUT (chosen RM warehouse), FG IN (chosen FG warehouse), Scrap IN |

Quotation, Sales Order, Purchase Order, Sales Invoice and Purchase Bill **do not** move stock. (Stock leaves on the Delivery Challan and arrives on the GRN.)

## Stock ledger row

Each row has `company_id`, item, warehouse, optional bin, `qty_in` or `qty_out` (positive numbers, in the item's UOM), document type, document id, document line id, date, and the user who created it.

## How to post

- Use the **core stock service** (`apps/api/src/core/stock/`). Never insert ledger rows directly from a feature.
- The document save and the ledger post happen in **one transaction**. If either fails, both roll back.
- **Edit:** reverse the document's old ledger rows and post the new ones, in one transaction.
- **Cancel / delete:** reverse its ledger rows. Never leave orphan rows.
- Quantities use `numeric` with fixed precision, never float.
- Stock on hand = sum(qty_in) − sum(qty_out) per company + item + warehouse (+ bin). Don't store a running balance that can drift. If a balance table is added later for speed, it's updated in the same transaction.
- Low-stock alert: after posting, compare stock on hand with the item's reorder level, and queue a notification job when it drops below.

## Warehouses

- Every row has a warehouse. If the company has **only one** warehouse, the UI picks it automatically and doesn't ask.
- Bins and multiple locations are for stock tracking only. Production is central.

## Decided by the owner (2026-12-09)

1. **Negative stock is blocked.** Any save (or edit or cancel) that would make stock on hand go below zero for an item + warehouse (+ bin) is rejected with a clear validation error naming the item, the warehouse and the available quantity. Check this **inside the same transaction**, after locking the affected item + warehouse rows (for example `SELECT … FOR UPDATE` on a per-item-warehouse row), so two users saving at the same time can't both pass the check.
2. **Quantity only for now.** No stock valuation (no average cost, no FIFO). Reports show quantities only. Don't add cost columns to the stock ledger until the owner decides.
3. **Daily Production Entry takes RM from a warehouse the user chooses.**
