---
name: daily-production-entry
description: Exact behaviour of small_erp's Daily Production Entry (FG + RM + Scrap, Copy to New, a warehouse per line, stock posting). Use when building, changing, testing or reviewing the production module, or when anyone asks for BOM, work order or job card in small_erp.
---

# Daily Production Entry

This is the **only** production feature in Small ERP. There's **no BOM, no Work Order, no Job Card**. Those are Big / Custom ERP. "Copy to New" works as a lightweight recipe instead.

## What the user enters (daily or per shift)

| Section | Fields |
|---|---|
| Header | Date, shift (optional, from the **Shift master**, owner 2026-12-23), remarks |
| Finished good | **One or many** FG items + quantity made for each |
| Raw material used | RM item(s) + quantity used |
| Scrap generated | Scrap item(s) + quantity |

- Item pickers are filtered by item type: the FG section shows only **FG** items, RM shows only **RM**, Scrap shows only **Scrap**. Item type is the fixed backend list RM / FG / Scrap.
- Scrap is a normal item in the Item master (type Scrap), so it has stock and can be sold later on a Sales Invoice.
- **A warehouse on every line** (owner 2026-12-23, replaces one RM and one FG warehouse per entry): each raw material is taken from its line's warehouse; each finished good and scrap item goes into its line's warehouse. Choosing an item fills its default warehouse while the line has none.
- If the company has only one warehouse, every line has it and it is read-only.
- **Negative stock is blocked:** if an RM quantity is more than the stock in its line's warehouse, the save is rejected and the user sees the available quantity.
- Quantities must be greater than 0. At least one FG line and one RM line are required.

## Copy to New

- From the list or view of any earlier entry, **Copy to New** opens a new form with the same FG, RM and scrap items (and their warehouses) filled in. **The quantities are empty.**
- The user types today's quantities and saves. The result is a **new** entry, and the original never changes.
- The date defaults to today.

## Saved templates (owner, 2026-12-23)

"Save as template" on the form stores a **name** with the FG, RM and scrap items and their warehouses, never quantities. **Templates** beside "New production entry" searches them by name or item and opens a new entry with the items filled in. A template moves no stock.

## Stock posting (one transaction, through the core stock service)

| Line | Ledger |
|---|---|
| FG | IN to the line's warehouse |
| RM | OUT from the line's warehouse |
| Scrap | IN to the line's warehouse (scrap is a normal stock item) |

Edit reverses and reposts. Cancel reverses. Follow the `stock-movement` skill.

## Screens

List (date, FG items, quantities, warehouse; filter by date and item) · Form (create / edit / copy) · View (with a **Copy to New** button).

## Decided by the owner (2026-12-09)

- Replaced on 2026-12-23: the warehouse is chosen per line (see above).
- One entry can hold **one or many** FG items. At least one FG line is required.

## Must be tested

Copy to New keeps items and warehouses and clears quantities · RM over stock is blocked · single-warehouse auto-pick · FG/RM/Scrap ledger rows are correct · rollback when a save fails · cross-company isolation.
