import type { DailyProductionLine } from '@erp/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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

/**
 * One section of a production entry on its View page (finished goods, raw material used, scrap
 * generated): item and quantity in the item's unit, and the warehouse each line moves in or out of. A
 * refused post's message for a line shows under that line.
 */
export function ProductionSectionLines({
  title,
  description,
  lines,
  lineErrors = {},
}: {
  title: string;
  /** e.g. "Added to stock" */
  description: string;
  lines: readonly DailyProductionLine[];
  /** Message per line index (position in `lines`). */
  lineErrors?: Readonly<Record<number, string>>;
}) {
  const showBin = lines.some((line) => line.bin !== null);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        {lines.length === 0 ? (
          <p className="text-sm text-muted-foreground">None.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>#</TableHead>
                  <TableHead>Item</TableHead>
                  <TableHead>Warehouse</TableHead>
                  {showBin && <TableHead>Bin</TableHead>}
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
                      <TableCell>{line.warehouse.name}</TableCell>
                      {showBin && <TableCell>{line.bin?.code ?? ''}</TableCell>}
                      <TableCell className="text-right">
                        {`${formatQuantity(line.qty, line.item.uomDecimals)} ${line.item.uomCode}`}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
