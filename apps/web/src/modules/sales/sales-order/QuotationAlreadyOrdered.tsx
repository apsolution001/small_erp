import type { Quotation } from '@erp/shared';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { quotationPaths } from '../quotation/quotation.api';
import { openSalesOrderLabel, salesOrderPaths } from './sales-order.api';

/**
 * Shown instead of a new order's form when the quotation already has a sales order (opened from an
 * old link or Back): one quotation makes one sales order, so the API would refuse the save.
 */
export function QuotationAlreadyOrdered({
  quotation,
  order,
}: {
  quotation: Quotation;
  order: NonNullable<Quotation['salesOrder']>;
}) {
  return (
    <div className="flex max-w-xl flex-col items-start gap-4">
      <h1 className="font-heading text-2xl font-semibold">
        This quotation already has a sales order
      </h1>
      <p className="text-muted-foreground">
        {`One quotation makes one sales order. ${quotation.number ?? 'This quotation'} can be used again only after its order is ${order.number === null ? 'deleted' : 'cancelled'}.`}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <Link to={salesOrderPaths.view(order.id)}>{openSalesOrderLabel(order)}</Link>
        </Button>
        <Button variant="outline" asChild>
          <Link to={quotationPaths.view(quotation.id)}>Open the quotation</Link>
        </Button>
      </div>
    </div>
  );
}
