import { BILLING_INTERVALS, type CheckoutQuote } from '@erp/shared';
import { formatAmount, formatDate } from '@/components/document/document-format';
import { DetailItem, DetailList } from '@/core/page/DetailList';

const money = (value: string) => `₹${formatAmount(value)}`;

/** The API's quote as it is: nothing is added up in the browser. */
export function QuoteSummary({ quote }: { quote: CheckoutQuote }) {
  const inState = Number(quote.igstAmount) === 0;
  const half = `${String(quote.gstRate / 2)}%`;

  return (
    <>
      <DetailList>
        <DetailItem label="Plan">
          {quote.planName}, {quote.seats} {quote.seats === 1 ? 'user' : 'users'},{' '}
          {BILLING_INTERVALS[quote.interval]}
        </DetailItem>
        <DetailItem label="Period">
          {formatDate(quote.periodFrom)} to {formatDate(quote.periodTo)}
        </DetailItem>
        <DetailItem label="Price">{money(quote.taxableAmount)}</DetailItem>
        {inState ? (
          <>
            <DetailItem label={`CGST ${half}`}>{money(quote.cgstAmount)}</DetailItem>
            <DetailItem label={`SGST ${half}`}>{money(quote.sgstAmount)}</DetailItem>
          </>
        ) : (
          <DetailItem label={`IGST ${String(quote.gstRate)}%`}>
            {money(quote.igstAmount)}
          </DetailItem>
        )}
        <DetailItem label="Total">
          <span className="text-lg font-semibold">{money(quote.totalAmount)}</span>
        </DetailItem>
        {quote.startsOn !== null && (
          <DetailItem label="First payment">
            First payment on {formatDate(quote.startsOn)}
          </DetailItem>
        )}
      </DetailList>
      <p className="text-sm text-muted-foreground">
        Renews by itself every {quote.interval === 'MONTHLY' ? 'month' : 'year'}. You can turn it
        off at any time.
      </p>
    </>
  );
}
