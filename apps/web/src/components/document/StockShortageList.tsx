import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { StockShortage } from './document-errors';
import { formatQuantity } from './document-format';

/**
 * The items an `insufficient_stock` answer names (`details.shortages`): item, warehouse, what is
 * in stock and what the action needed. Nothing when the list is empty.
 */
export function StockShortageList({ shortages }: { shortages: readonly StockShortage[] }) {
  if (shortages.length === 0) return null;
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Item</TableHead>
            <TableHead>Warehouse</TableHead>
            <TableHead className="text-right">In stock</TableHead>
            <TableHead className="text-right">Needed</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shortages.map((shortage) => (
            <TableRow key={`${shortage.itemId}|${shortage.warehouseId}|${shortage.binCode ?? ''}`}>
              <TableCell>{`${shortage.itemCode} — ${shortage.itemName}`}</TableCell>
              <TableCell>
                {shortage.binCode == null
                  ? shortage.warehouseName
                  : `${shortage.warehouseName}, bin ${shortage.binCode}`}
              </TableCell>
              <TableCell className="text-right">
                {`${formatQuantity(shortage.available, 0)} ${shortage.uom}`}
              </TableCell>
              <TableCell className="text-right">
                {`${formatQuantity(shortage.requested, 0)} ${shortage.uom}`}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
