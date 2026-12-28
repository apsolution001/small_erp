-- Stock reconcile check (read-only). Every row returned is a stock error; no rows = stock is right.
--
-- From the repo root (Git Bash), dev database:
--   docker exec -i small-erp-dev-postgres-1 sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
--     < .claude/skills/stock-movement/reconcile.sql
--
-- The database user must see every company (bypass row security); the dev container's user does.
-- A new stock document must be added to `docs`, or its ledger rows are reported as DOCUMENT_LEDGER.

begin transaction read only;

with docs (document_type, document_id, company_id, item_id, warehouse_id, bin_id, qty) as (
  -- What each POSTED document should have moved: + is IN, - is OUT.
  select 'openingStock', d.id, d.company_id, l.item_id, d.warehouse_id, l.bin_id, l.qty
    from opening_stocks d join opening_stock_lines l on l.document_id = d.id where d.status = 'POSTED'
  union all
  select 'goodsReceipt', d.id, d.company_id, l.item_id, d.warehouse_id, l.bin_id, l.qty
    from goods_receipts d join goods_receipt_lines l on l.document_id = d.id where d.status = 'POSTED'
  union all
  select 'purchaseReturn', d.id, d.company_id, l.item_id, d.warehouse_id, l.bin_id, -l.qty
    from purchase_returns d join purchase_return_lines l on l.document_id = d.id where d.status = 'POSTED'
  union all
  select 'deliveryChallan', d.id, d.company_id, l.item_id, d.warehouse_id, l.bin_id, -l.qty
    from delivery_challans d join delivery_challan_lines l on l.document_id = d.id where d.status = 'POSTED'
  union all
  select 'salesReturn', d.id, d.company_id, l.item_id, d.warehouse_id, l.bin_id, l.qty
    from sales_returns d join sales_return_lines l on l.document_id = d.id where d.status = 'POSTED'
  union all
  select 'stockAdjustment', d.id, d.company_id, l.item_id, d.warehouse_id, l.bin_id,
         case l.direction when 'IN' then l.qty else -l.qty end
    from stock_adjustments d join stock_adjustment_lines l on l.document_id = d.id where d.status = 'POSTED'
  union all
  select 'stockTransfer', d.id, d.company_id, l.item_id, d.from_warehouse_id, l.from_bin_id, -l.qty
    from stock_transfers d join stock_transfer_lines l on l.document_id = d.id where d.status = 'POSTED'
  union all
  select 'stockTransfer', d.id, d.company_id, l.item_id, d.to_warehouse_id, l.to_bin_id, l.qty
    from stock_transfers d join stock_transfer_lines l on l.document_id = d.id where d.status = 'POSTED'
  union all
  select 'dailyProduction', d.id, d.company_id, l.item_id, l.warehouse_id, l.bin_id,
         case l.kind when 'RM' then -l.qty else l.qty end
    from production_entries d join production_entry_lines l on l.document_id = d.id where d.status = 'POSTED'
),
differences as (
  -- Documents against the ledger. Drafts and cancelled documents must net to zero.
  select 'DOCUMENT_LEDGER' as problem, document_type, document_id, company_id, item_id, warehouse_id,
         bin_id, sum(expected) as expected, sum(actual) as actual
    from (
      select document_type, document_id, company_id, item_id, warehouse_id, bin_id,
             qty as expected, 0 as actual from docs
      union all
      select document_type, document_id, company_id, item_id, warehouse_id, bin_id,
             0, qty_in - qty_out from stock_ledger
    ) m
   group by document_type, document_id, company_id, item_id, warehouse_id, bin_id
  having sum(expected) <> sum(actual)
  union all
  -- The ledger against stock on hand.
  select 'LEDGER_BALANCE', null, null, company_id, item_id, warehouse_id, bin_id,
         sum(ledger), sum(balance)
    from (
      select company_id, item_id, warehouse_id, bin_id, qty_in - qty_out as ledger, 0 as balance
        from stock_ledger
      union all
      select company_id, item_id, warehouse_id, bin_id, 0, qty from stock_balances
    ) m
   group by company_id, item_id, warehouse_id, bin_id
  having sum(ledger) <> sum(balance)
  union all
  select 'NEGATIVE_STOCK', null, null, company_id, item_id, warehouse_id, bin_id, 0, qty
    from stock_balances where qty < 0
)
select x.problem, x.document_type, x.document_id, c.name as company, i.code as item,
       w.code as warehouse, x.bin_id, x.expected, x.actual
  from differences x
  join companies c on c.id = x.company_id
  join items i on i.id = x.item_id
  join warehouses w on w.id = x.warehouse_id
 order by x.problem, c.name, i.code, w.code;

rollback;
