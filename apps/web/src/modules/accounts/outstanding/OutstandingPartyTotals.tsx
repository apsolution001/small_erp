import { AGEING_BUCKETS, type AgeingBucket, type Outstanding } from '@erp/shared';
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatAmount } from '@/components/document/document-format';

const BUCKETS = Object.keys(AGEING_BUCKETS) as AgeingBucket[];

/**
 * Totals per party (balance per ageing bucket, money on account, net) and for all of them. A
 *  summary of the report, not a list of records: every party of the filter, on one table.
 */
export function OutstandingPartyTotals({
  answer,
  partyLabel,
}: {
  answer: Outstanding;
  /** "Supplier" / "Customer". */
  partyLabel: string;
}) {
  if (answer.parties.length === 0) {
    return <p className="text-sm text-muted-foreground">Nothing is outstanding.</p>;
  }
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{partyLabel}</TableHead>
            {BUCKETS.map((bucket) => (
              <TableHead key={bucket} className="text-right">
                {AGEING_BUCKETS[bucket]}
              </TableHead>
            ))}
            <TableHead className="text-right">Balance</TableHead>
            <TableHead className="text-right">On account</TableHead>
            <TableHead className="text-right">Net</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {answer.parties.map((line) => (
            <TableRow key={line.party.id}>
              <TableCell>{`${line.party.code} — ${line.party.name}`}</TableCell>
              {BUCKETS.map((bucket) => (
                <TableCell key={bucket} className="text-right">
                  {formatAmount(line.buckets[bucket])}
                </TableCell>
              ))}
              <TableCell className="text-right">{formatAmount(line.balance)}</TableCell>
              <TableCell className="text-right">{formatAmount(line.onAccount)}</TableCell>
              <TableCell className="text-right">{formatAmount(line.net)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell>Total</TableCell>
            {BUCKETS.map((bucket) => (
              <TableCell key={bucket} className="text-right">
                {formatAmount(answer.totals.buckets[bucket])}
              </TableCell>
            ))}
            <TableCell className="text-right">{formatAmount(answer.totals.balance)}</TableCell>
            <TableCell className="text-right">{formatAmount(answer.totals.onAccount)}</TableCell>
            <TableCell className="text-right">{formatAmount(answer.totals.net)}</TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  );
}
