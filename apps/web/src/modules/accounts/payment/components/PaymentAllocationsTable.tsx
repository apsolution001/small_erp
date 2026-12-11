import { useSelector, type AnyFormApi } from '@tanstack/react-form';
import { ListOrdered } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatAmount, formatDate } from '@/components/document/document-format';
import { LineNumberCell } from '@/components/document/LineCells';
import { paiseToMoney } from '@erp/shared';
import {
  allocationField,
  allocationRowLabel,
  paiseOrZero,
  type AllocationRow,
} from '../payment-form';

/**
 * The supplier's open bills (and opening balance), oldest due first, each with an amount to settle;
 * "Fill oldest first" spreads the amount paid over them. Below: what the payment settles and what
 * stays on account. Amount inputs are form fields `allocations.<row key>`.
 */
export function PaymentAllocationsTable({
  form,
  rows,
  onFill,
}: {
  form: AnyFormApi;
  rows: readonly AllocationRow[];
  /** Spreads the net amount over the rows (oldest first). */
  onFill: () => void;
}) {
  const totals = useSelector(form.store, (state) => {
    const values = state.values as {
      amount: string;
      tdsAmount: string;
      allocations: Record<string, string>;
    };
    const gross = paiseOrZero(values.amount) + paiseOrZero(values.tdsAmount);
    const allocated = rows.reduce(
      (sum, row) => sum + paiseOrZero(values.allocations[row.key] ?? ''),
      0n,
    );
    return {
      gross: paiseToMoney(gross),
      allocated: paiseToMoney(allocated),
      left: paiseToMoney(gross - allocated),
    };
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Bills dated on or before the payment, oldest due first. Leave an amount empty to leave the
          bill unpaid.
        </p>
        <Button type="button" variant="outline" onClick={onFill} disabled={rows.length === 0}>
          <ListOrdered />
          Fill oldest first
        </Button>
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Bill</TableHead>
              <TableHead>Date</TableHead>
              <TableHead>Due date</TableHead>
              <TableHead className="text-right">Total</TableHead>
              <TableHead className="text-right">Paid</TableHead>
              <TableHead className="text-right">Balance</TableHead>
              <TableHead className="text-right">Pay now</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-muted-foreground">
                  Nothing is open with this supplier. The whole payment stays on account.
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row) => (
                <TableRow key={row.key}>
                  <TableCell>{allocationRowLabel(row)}</TableCell>
                  <TableCell>{formatDate(row.documentDate)}</TableCell>
                  <TableCell>{formatDate(row.dueDate)}</TableCell>
                  <TableCell className="text-right">{formatAmount(row.total)}</TableCell>
                  <TableCell className="text-right">
                    {row.paid === '' ? '' : formatAmount(row.paid)}
                  </TableCell>
                  <TableCell className="text-right">{formatAmount(row.balance)}</TableCell>
                  <TableCell className="text-right">
                    <LineNumberCell
                      form={form}
                      name={allocationField(row.key)}
                      label={`Pay now, ${allocationRowLabel(row)}`}
                    />
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
      <dl className="grid gap-1 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground">Amount + TDS</dt>
          <dd>{formatAmount(totals.gross)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Settles</dt>
          <dd>{formatAmount(totals.allocated)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Stays on account</dt>
          <dd className={totals.left.startsWith('-') ? 'text-destructive' : undefined}>
            {formatAmount(totals.left)}
          </dd>
        </div>
      </dl>
    </div>
  );
}
