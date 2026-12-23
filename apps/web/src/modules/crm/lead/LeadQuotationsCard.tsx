import { LIST_MAX_PAGE_SIZE, QUOTATION_STATUSES } from '@erp/shared';
import { CircleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { formatAmount, formatDate } from '@/components/document/document-format';
import { DocumentStatusBadge } from '@/components/document/DocumentStatusBadge';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { isApiError } from '@/core/api/api-error';
import { UNEXPECTED_ERROR_MESSAGE } from '@/core/forms/server-errors';
import {
  QUOTATION_STATUS_KINDS,
  quotationApi,
  quotationPaths,
  type QuotationRow,
} from '@/modules/sales/quotation/quotation.api';
import { LEAD_QUOTATIONS_SHOWN, leadQuotationsQuery } from './lead-quotations';

/** The rows; a click anywhere on a row opens the quotation, its number is the keyboard link. */
function QuotationsTable({ quotations }: { quotations: readonly QuotationRow[] }) {
  const navigate = useNavigate();

  return (
    <div className="overflow-hidden rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Number</TableHead>
            <TableHead>Date</TableHead>
            <TableHead className="text-right">Grand total</TableHead>
            <TableHead>Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {quotations.map((quotation) => (
            <TableRow
              key={quotation.id}
              className="cursor-pointer"
              onClick={() => {
                void navigate(quotationPaths.view(quotation.id));
              }}
            >
              <TableCell>
                <Link
                  className="underline"
                  to={quotationPaths.view(quotation.id)}
                  onClick={(event) => {
                    // The link opens it (also in a new tab): the row must not open it again.
                    event.stopPropagation();
                  }}
                >
                  {quotation.number ?? 'Draft'}
                </Link>
              </TableCell>
              <TableCell>{formatDate(quotation.documentDate)}</TableCell>
              <TableCell className="text-right">{formatAmount(quotation.grandTotal)}</TableCell>
              <TableCell>
                <DocumentStatusBadge
                  status={quotation.status}
                  labels={QUOTATION_STATUSES}
                  kinds={QUOTATION_STATUS_KINDS}
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/**
 * The quotations of one lead, on the lead's View page, newest first. Its state is NOT in the URL:
 * the Activities table of the same page owns `page`, `q`, `sort`… there. It shows the first few and
 * says how many there are. Render it inside `<Can permission="sales.quotation.view">`.
 */
export function LeadQuotationsCard({ leadId }: { leadId: string }) {
  const [pageSize, setPageSize] = useState(LEAD_QUOTATIONS_SHOWN);
  const query = quotationApi.useList(leadQuotationsQuery(leadId, pageSize));
  const page = query.data;

  return (
    <Card aria-busy={query.isFetching}>
      <CardHeader>
        <CardTitle>Quotations</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {query.isError && (
          <>
            <Alert variant="destructive">
              <CircleAlert />
              <AlertTitle>Could not load the quotations</AlertTitle>
              <AlertDescription>
                {isApiError(query.error) ? query.error.message : UNEXPECTED_ERROR_MESSAGE}
              </AlertDescription>
            </Alert>
            <Button
              variant="outline"
              className="self-start"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              {query.isFetching ? 'Trying again…' : 'Try again'}
            </Button>
          </>
        )}
        {query.isPending && (
          <div role="status" aria-label="Loading">
            <Skeleton className="h-16" />
          </div>
        )}
        {page?.total === 0 && (
          <p className="text-muted-foreground">No quotations for this lead yet.</p>
        )}
        {page !== undefined && page.items.length > 0 && <QuotationsTable quotations={page.items} />}
        {page !== undefined && page.total > page.items.length && (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm text-muted-foreground">
              {`Showing the newest ${String(page.items.length)} of ${String(page.total)} quotations.`}
            </p>
            {pageSize < LIST_MAX_PAGE_SIZE && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setPageSize(LIST_MAX_PAGE_SIZE);
                }}
              >
                Show more
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
