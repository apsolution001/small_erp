import { indiaToday, type OrganizationTrialKind } from '@erp/shared';
import { CalendarPlus } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Field, FieldGroup } from '@/components/ui/field';
import { formatDate } from '@/components/document/document-format';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '@/core/forms/server-errors';
import { extendBase, extendedUntil, type ExtendBase } from '../extend-period';
import { useExtendPeriod } from '../organizations.api';

const ERRORS: ServerFormErrorOptions = { fields: ['until', 'reason'] };

/**
 * Quick "+ N days" choices, counted from the current last day, or from today once the period has
 * ended (extend-period.ts). They only fill the date; the API checks the date itself.
 */
const QUICK_DAYS = [7, 14, 30] as const;

/**
 * "Extend" (owner 2026-12-16): move the last day of a sign-up trial or free period to a later day,
 * with a reason (platform audit). Shown while the period runs, and after it ended for an
 * organization that never paid (`canExtendUnpaidPeriod`, OrganizationActions); the new day must
 * then be after today, and the organization gets full access again. The API refuses paid, grace,
 * expired-after-paid and suspended organizations with its own message, shown in the dialog.
 */
export function ExtendPeriodDialog({
  organizationId,
  trialKind,
  endsOn,
}: {
  organizationId: string;
  trialKind: OrganizationTrialKind;
  /** The current last day (`subscription.trialEndsOn`). */
  endsOn: string;
}) {
  const [open, setOpen] = useState(false);
  const extend = useExtendPeriod(organizationId);
  const period = trialKind === 'FREE' ? 'free period' : 'trial';
  // Worked out at each render: the dialog may stay on screen across India midnight.
  const base = extendBase(endsOn, indiaToday(new Date()));
  const description = base.ended
    ? `Its last day was ${formatDate(endsOn)}, so the organization is read-only now. Choose a day after today: access is full again until then; after it, unless a payment is recorded, the organization becomes read-only at once.`
    : `Its last day is now ${formatDate(endsOn)}. Choose a later day. Access stays full until then; after it, unless a payment is recorded, the organization becomes read-only at once.`;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (extend.isPending) return;
        setOpen(next);
        if (!next) extend.reset();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <CalendarPlus />
          Extend
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Extend the {period}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so every opening starts from the current last day. */}
        <ExtendPeriodForm
          extend={extend}
          base={base}
          onDone={() => {
            setOpen(false);
            extend.reset();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function ExtendPeriodForm({
  extend,
  base,
  onDone,
}: {
  extend: ReturnType<typeof useExtendPeriod>;
  base: ExtendBase;
  onDone: () => void;
}) {
  const form = useAppForm({
    defaultValues: { until: '', reason: '' },
    onSubmit: async ({ value, formApi }) => {
      try {
        await extend.mutateAsync(value);
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
        return;
      }
      onDone();
    },
  });
  const formError = extend.isError ? serverFormErrors(extend.error, ERRORS).form : null;

  return (
    <form.AppForm>
      <form.Form>
        <FieldGroup>
          <FormAlert message={formError} />
          <Field orientation="horizontal">
            {QUICK_DAYS.map((days) => (
              <Button
                key={days}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  form.setFieldValue('until', extendedUntil(base, days));
                }}
              >
                {`+${String(days)} days`}
              </Button>
            ))}
          </Field>
          <form.AppField name="until">
            {(field) => <field.DateField label="New last day" required />}
          </form.AppField>
          <form.AppField name="reason">
            {(field) => <field.TextareaField label="Reason" required />}
          </form.AppField>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={extend.isPending}>
                Cancel
              </Button>
            </DialogClose>
            <form.SubmitButton label="Extend" pendingLabel="Extending…" />
          </DialogFooter>
        </FieldGroup>
      </form.Form>
    </form.AppForm>
  );
}
