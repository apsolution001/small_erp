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
type BinRef = StockAdjustment['lines'][number]['bin'];

/** A saved line of an inventory document: one bin (opening stock, adjustment) or two (transfer). */
type StockDocumentLine = Omit<StockAdjustment['lines'][number], 'direction' | 'bin'> & {
  readonly direction?: StockAdjustment['lines'][number]['direction'];
  readonly bin?: BinRef;
  readonly fromBin?: BinRef;
  readonly toBin?: BinRef;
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
  const showBin = lines.some((line) => line.bin != null);
  const showFromBin = lines.some((line) => line.fromBin != null);
  const showToBin = lines.some((line) => line.toBin != null);
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>#</TableHead>
            <TableHead>Item</TableHead>
            {showBin && <TableHead>Bin</TableHead>}
            {showFromBin && <TableHead>From bin</TableHead>}
            {showToBin && <TableHead>To bin</TableHead>}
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
                {showBin && <TableCell>{line.bin?.code ?? ''}</TableCell>}
                {showFromBin && <TableCell>{line.fromBin?.code ?? ''}</TableCell>}
                {showToBin && <TableCell>{line.toBin?.code ?? ''}</TableCell>}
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
