import { addDaysIso, type OrganizationTrialKind } from '@erp/shared';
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
import { useExtendPeriod } from '../organizations.api';

const ERRORS: ServerFormErrorOptions = { fields: ['until', 'reason'] };

/** Quick "+ N days" choices: they only fill the date; the API checks the date itself. */
const QUICK_DAYS = [7, 14, 30] as const;

/**
 * "Extend" (owner 2026-12-16): move the last day of a running sign-up trial or free period to a
 * later day, with a reason (platform audit). Shown only while the status is `trial`; the API refuses
 * paid, grace, expired and suspended organizations with its own message, shown in the dialog.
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
          <DialogDescription>
            {`Its last day is now ${formatDate(endsOn)}. Choose a later day. Access stays full until then; after it, unless a payment is recorded, the organization becomes read-only at once.`}
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so every opening starts from the current last day. */}
        <ExtendPeriodForm
          extend={extend}
          endsOn={endsOn}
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
  endsOn,
  onDone,
}: {
  extend: ReturnType<typeof useExtendPeriod>;
  endsOn: string;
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
                  form.setFieldValue('until', addDaysIso(endsOn, days));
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
