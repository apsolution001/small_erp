import { indiaToday, type OrganizationDetail } from '@erp/shared';
import { useSelector } from '@tanstack/react-form';
import { useEffect, useRef, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { isApiError } from '@/core/api/api-error';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '@/core/forms/server-errors';
import { useDebouncedValue } from '@/core/hooks/use-debounced-value';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { PLATFORM_PATHS } from '../platform-paths';
import { AUTO_RENEWAL_ON_MESSAGE, isAutoRenewalLive } from './organization-auto-renewal';
import { useOrganization, usePaymentQuote, useRecordPayment } from './organizations.api';
import {
  emptyRecordPaymentValues,
  MONTH_OPTIONS,
  PAYMENT_KIND_OPTIONS,
  PAYMENT_MODE_OPTIONS,
  describeQuote,
  prefilledAmount,
  RECORD_PAYMENT_FIELDS,
  toRecordPaymentInput,
} from './record-payment-form';

const ERRORS: ServerFormErrorOptions = { fields: RECORD_PAYMENT_FIELDS };
/** Wait this long after the last keystroke in Seats before asking for a new quote. */
const QUOTE_DEBOUNCE_MS = 400;

/** `/platform/organizations/:id/payments/new`: record money received from one organization. */
export function RecordPaymentPage() {
  const id = useRecordId();
  const query = useOrganization(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={PLATFORM_PATHS.organizations}
        backLabel="All organizations"
      />
    );
  }
  // Also for a page opened by its URL: the buttons that lead here are disabled.
  if (isAutoRenewalLive(query.data.autoRenewal)) {
    return <AutoRenewalOn organizationId={id} />;
  }
  return <RecordPaymentForm detail={query.data} />;
}

function AutoRenewalOn({ organizationId }: { organizationId: string }) {
  return (
    <div className="flex flex-col items-start gap-4">
      <PageHeader title="Record payment" />
      <FormAlert message={AUTO_RENEWAL_ON_MESSAGE} />
      <Button asChild variant="outline">
        <Link to={PLATFORM_PATHS.organization(organizationId)}>Open the organization</Link>
      </Button>
    </div>
  );
}

function RecordPaymentForm({ detail }: { detail: OrganizationDetail }) {
  const { organization, subscription } = detail;
  const record = useRecordPayment(organization.id);
  const navigate = useNavigate();
  const backTo = PLATFORM_PATHS.organization(organization.id);

  const form = useAppForm({
    defaultValues: emptyRecordPaymentValues(subscription.seats, indiaToday(new Date())),
    onSubmit: async ({ value, formApi }) => {
      try {
        await record.mutateAsync(toRecordPaymentInput(value));
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
        return;
      }
      await navigate(backTo);
    },
  });
  const formError = record.isError ? serverFormErrors(record.error, ERRORS).form : null;

  const kind = useSelector(form.store, (state) => state.values.kind);
  const seats = useSelector(form.store, (state) => state.values.seats);
  const months = useSelector(form.store, (state) => state.values.months);
  const receivedOn = useSelector(form.store, (state) => state.values.receivedOn);
  // Seats and the date are typed: ask for a quote once typing paused.
  const debouncedSeats = useDebouncedValue(seats.trim(), QUOTE_DEBOUNCE_MS);
  const debouncedReceivedOn = useDebouncedValue(receivedOn.trim(), QUOTE_DEBOUNCE_MS);
  // The received date matters: extra seats are pro-rata from it, and a payment after grace starts
  // a new period on it.
  const quote = usePaymentQuote(organization.id, {
    kind,
    seats: debouncedSeats,
    months: kind === 'SUBSCRIPTION' ? months : '1',
    receivedOn: debouncedReceivedOn,
  });

  // Prefill the amount from each new quote, unless the user typed their own amount meanwhile.
  const lastPrefill = useRef<string | null>(null);
  useEffect(() => {
    if (quote.data === undefined) return;
    const current = form.getFieldValue('amount');
    const next = prefilledAmount(current, lastPrefill.current, quote.data.amount);
    lastPrefill.current = quote.data.amount;
    if (next !== current) form.setFieldValue('amount', next);
  }, [quote.data, form]);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Record payment"
        description={`${organization.name}: ${subscription.planName}, ${String(subscription.seats)} seat(s).`}
      />
      <Card>
        <CardContent>
          <form.AppForm>
            <form.Form>
              <FieldGroup>
                <FormAlert message={formError} />
                <form.AppField name="kind">
                  {(field) => (
                    <field.SelectField
                      label="Payment for"
                      options={PAYMENT_KIND_OPTIONS}
                      required
                      description={
                        kind === 'EXTRA_SEATS'
                          ? 'More users in the middle of the paid period, charged pro-rata by days. The full new price applies from the next period.'
                          : 'The next period(s), renewing on the organization’s own date. Paid before the period starts? Keep today’s number of users.'
                      }
                    />
                  )}
                </form.AppField>
                <form.AppField name="seats">
                  {(field) => (
                    <field.NumberField
                      label={kind === 'EXTRA_SEATS' ? 'New total users' : 'Users (seats)'}
                      decimals={0}
                      required
                    />
                  )}
                </form.AppField>
                {kind === 'SUBSCRIPTION' && (
                  <form.AppField name="months">
                    {(field) => (
                      <field.SelectField label="Months" options={MONTH_OPTIONS} required />
                    )}
                  </form.AppField>
                )}
                <form.AppField name="amount">
                  {(field) => (
                    <field.NumberField
                      label="Amount received (GST included)"
                      decimals={2}
                      required
                      description={<QuoteNote quote={quote} />}
                    />
                  )}
                </form.AppField>
                <form.AppField name="receivedOn">
                  {(field) => <field.DateField label="Received on" required />}
                </form.AppField>
                <form.AppField name="mode">
                  {(field) => (
                    <field.SelectField label="Mode" options={PAYMENT_MODE_OPTIONS} required />
                  )}
                </form.AppField>
                <form.AppField name="reference">
                  {(field) => (
                    <field.TextField
                      label="Reference"
                      description="UPI transaction id, UTR or cheque number."
                    />
                  )}
                </form.AppField>
                <form.AppField name="note">
                  {(field) => <field.TextareaField label="Note" />}
                </form.AppField>
                <form.FormActions
                  label="Record payment"
                  pendingLabel="Recording…"
                  cancelTo={backTo}
                />
              </FieldGroup>
            </form.Form>
          </form.AppForm>
        </CardContent>
      </Card>
    </div>
  );
}

/** Under the amount: the quoted price and the period it covers, or why there is none. */
function QuoteNote({ quote }: { quote: ReturnType<typeof usePaymentQuote> }): ReactNode {
  if (quote.data !== undefined) {
    return `${describeQuote(quote.data)} Change the amount if a different amount was received.`;
  }
  if (isApiError(quote.error) && quote.error.code === 'payments_not_configured') {
    return (
      <>
        {quote.error.message} <Link to={PLATFORM_PATHS.billingSettings}>Open Billing settings</Link>
      </>
    );
  }
  if (quote.isError) {
    const reason = isApiError(quote.error) ? quote.error.message : 'The price is not available.';
    return `${reason} Type the amount received.`;
  }
  if (quote.isFetching) return 'Working out the price…';
  return 'Enter the number of users to see the price.';
}
