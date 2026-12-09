import { STOCK_DIRECTIONS, type StockAdjustment } from '@erp/shared';
import { FieldError } from '@/components/ui/field';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatQuantity } from '@/components/document/document-format';

/** A saved line of an opening stock (no direction) or a stock adjustment (with one). */
type StockDocumentLine = Omit<StockAdjustment['lines'][number], 'direction'> & {
  readonly direction?: StockAdjustment['lines'][number]['direction'];
};

/**
 * The lines of an inventory document on its View page: item, "Add or remove" (adjustments) and the
 * quantity in the item's unit. A refused post's message for a line shows under that line
 * (`useStockDocumentPost`).
 */
export function StockDocumentLines({
  lines,
  showDirection = false,
  lineErrors = {},
}: {
  lines: readonly StockDocumentLine[];
  showDirection?: boolean;
  /** Message per line index (position in `lines`). */
  lineErrors?: Readonly<Record<number, string>>;
}) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>#</TableHead>
            <TableHead>Item</TableHead>
            {showDirection && <TableHead>Add or remove</TableHead>}
            <TableHead className="text-right">Quantity</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {lines.map((line, index) => {
            const message = lineErrors[index];
            return (
              <TableRow key={line.id}>
                <TableCell>{line.lineNo}</TableCell>
                <TableCell className="whitespace-normal">
                  {`${line.item.code} — ${line.item.name}`}
                  {message !== undefined && <FieldError errors={[{ message }]} />}
                </TableCell>
                {showDirection && (
                  <TableCell>
                    {line.direction === undefined ? '' : STOCK_DIRECTIONS[line.direction]}
                  </TableCell>
                )}
                <TableCell className="text-right">
                  {`${formatQuantity(line.qty, line.item.uomDecimals)} ${line.item.uomCode}`}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
