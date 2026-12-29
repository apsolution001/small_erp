import { monthlyPrice, planName, SUBSCRIPTION_GST_RATE } from '@erp/shared';
import { useSelector } from '@tanstack/react-form';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { formatAmount } from '@/components/document/document-format';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { INTERVAL_OPTIONS, parseSeats, seatsError, type Plan } from './choose-plan-form';

/** Step 1: how many users, and monthly or yearly. The list price is shown, never a total. */
export function PlanStep({
  initial,
  seatsUsed,
  canContinue,
  onNext,
}: {
  initial: Plan;
  seatsUsed: number;
  /** False while online payment is off: the price is still shown. */
  canContinue: boolean;
  onNext: (plan: Plan) => void;
}) {
  const form = useAppForm({
    defaultValues: { seats: String(initial.seats), interval: initial.interval },
    onSubmit: ({ value, formApi }) => {
      const problem = seatsError(value.seats, seatsUsed);
      const seats = parseSeats(value.seats);
      if (problem !== null || seats === null) {
        applyServerFieldErrors(formApi, { seats: problem ?? '' });
        return;
      }
      onNext({ seats, interval: value.interval });
    },
  });
  const seats = parseSeats(useSelector(form.store, (state) => state.values.seats));

  return (
    <Card>
      <CardHeader>
        <CardTitle>1. Choose your plan</CardTitle>
      </CardHeader>
      <CardContent>
        <form.AppForm>
          <form.Form>
            <FieldGroup>
              <form.AppField name="seats">
                {(field) => (
                  <field.NumberField
                    label="Number of users"
                    decimals={0}
                    required
                    description={`Active users now: ${String(seatsUsed)}.`}
                  />
                )}
              </form.AppField>
              <form.AppField name="interval">
                {(field) => (
                  <field.SelectField label="Billing" options={INTERVAL_OPTIONS} required />
                )}
              </form.AppField>
              {seats !== null && (
                <p className="text-sm">
                  {planName(seats)} plan: ₹{formatAmount(String(monthlyPrice(seats)))} per month +{' '}
                  {SUBSCRIPTION_GST_RATE}% GST
                </p>
              )}
              {canContinue && (
                <div>
                  <Button type="submit">Continue</Button>
                </div>
              )}
            </FieldGroup>
          </form.Form>
        </form.AppForm>
      </CardContent>
    </Card>
  );
}
