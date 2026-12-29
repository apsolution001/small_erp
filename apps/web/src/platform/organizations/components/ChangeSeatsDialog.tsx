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
import { FieldGroup } from '@/components/ui/field';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '@/core/forms/server-errors';
import { useChangeSeats } from '../organizations.api';

const ERRORS: ServerFormErrorOptions = { fields: ['seats'] };

/**
 * "Change seats" without a payment. Billing rules (owner 2026-12-15): seats normally change through
 * payments: more users mid-period = an Extra users payment (pro-rata), fewer users = the next
 * subscription payment. This dialog covers only the changes that cost nothing: more users at the
 * same monthly price during a paid period (e.g. 4 → 5), and any number of users during a free
 * period the team gave (owner 2026-12-16). The API refuses every other change with the payment to
 * record instead, and that message shows in the dialog.
 */
export function ChangeSeatsDialog({
  organizationId,
  seats,
  inFreePeriod,
  disabled = false,
}: {
  disabled?: boolean;
  organizationId: string;
  seats: number;
  /** True while a free period runs: any number of users, nothing to pay. */
  inFreePeriod: boolean;
}) {
  const [open, setOpen] = useState(false);
  const change = useChangeSeats(organizationId);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (change.isPending) return;
        setOpen(next);
        if (!next) change.reset();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" disabled={disabled}>
          Change seats
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change seats</DialogTitle>
          <DialogDescription>
            {inFreePeriod
              ? 'The organization is in its free period, so any number of users costs nothing. Fewer users than are active now: nobody is switched off, but no user can be added or switched on until it is under the limit.'
              : 'Only for a change that costs nothing, such as 4 → 5 users (same monthly price). More users at a higher price: record an Extra users payment. Fewer users: record the next subscription payment with fewer users.'}
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so every opening starts from the current seat count. */}
        <ChangeSeatsForm
          change={change}
          seats={seats}
          onDone={() => {
            setOpen(false);
            change.reset();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function ChangeSeatsForm({
  change,
  seats,
  onDone,
}: {
  change: ReturnType<typeof useChangeSeats>;
  seats: number;
  onDone: () => void;
}) {
  const form = useAppForm({
    defaultValues: { seats: String(seats) },
    onSubmit: async ({ value, formApi }) => {
      try {
        await change.mutateAsync(value.seats);
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
        return;
      }
      onDone();
    },
  });
  const formError = change.isError ? serverFormErrors(change.error, ERRORS).form : null;

  return (
    <form.AppForm>
      <form.Form>
        <FieldGroup>
          <FormAlert message={formError} />
          <form.AppField name="seats">
            {(field) => <field.NumberField label="Users (seats)" decimals={0} required />}
          </form.AppField>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={change.isPending}>
                Cancel
              </Button>
            </DialogClose>
            <form.SubmitButton label="Save" pendingLabel="Saving…" />
          </DialogFooter>
        </FieldGroup>
      </form.Form>
    </form.AppForm>
  );
}
