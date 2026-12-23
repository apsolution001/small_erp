import type { LeadStage } from '@erp/shared';
import { Pencil, Plus } from 'lucide-react';
import { useState, type ReactNode } from 'react';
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
import { leadStageApi } from '@/modules/crm/lead-stage/lead-stage.api';

const ERRORS: ServerFormErrorOptions = { fields: ['name'] };

/** Create and rename have the same shape: `{ name }` in, the list refetched after. */
type NameMutation = ReturnType<typeof leadStageApi.useCreate>;

/**
 * "Add stage" (a new OPEN stage, placed before Won) or "Rename" of one stage, as a dialog with the
 * name field; the server's field errors show under it. Wrap it in
 * `<Can permission="masters.company.edit">`.
 */
export function LeadStageNameDialog({ stage }: { stage: LeadStage | null }) {
  return stage === null ? <AddStageDialog /> : <RenameStageDialog stage={stage} />;
}

function AddStageDialog() {
  const create = leadStageApi.useCreate();
  return (
    <NameDialog
      mutation={create}
      initialName=""
      title="Add a lead stage"
      description="The new stage is added after the other open stages, before Won and Lost."
      submitLabel="Add stage"
      pendingLabel="Adding…"
      trigger={
        <Button variant="outline">
          <Plus />
          Add stage
        </Button>
      }
    />
  );
}

function RenameStageDialog({ stage }: { stage: LeadStage }) {
  const rename = leadStageApi.useRename(stage.id);
  return (
    <NameDialog
      mutation={rename}
      initialName={stage.name}
      title={`Rename the stage ${stage.name}`}
      description="Every lead in this stage shows the new name."
      submitLabel="Rename"
      pendingLabel="Renaming…"
      trigger={
        <Button variant="outline" size="sm" aria-label={`Rename ${stage.name}`}>
          <Pencil />
          Rename
        </Button>
      }
    />
  );
}

function NameDialog({
  mutation,
  initialName,
  title,
  description,
  submitLabel,
  pendingLabel,
  trigger,
}: {
  mutation: NameMutation;
  initialName: string;
  title: string;
  description: string;
  submitLabel: string;
  pendingLabel: string;
  trigger: ReactNode;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (mutation.isPending) return;
        setOpen(next);
        if (!next) mutation.reset();
      }}
    >
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so every opening starts from the saved name. */}
        <NameForm
          mutation={mutation}
          initialName={initialName}
          submitLabel={submitLabel}
          pendingLabel={pendingLabel}
          onDone={() => {
            setOpen(false);
            mutation.reset();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function NameForm({
  mutation,
  initialName,
  submitLabel,
  pendingLabel,
  onDone,
}: {
  mutation: NameMutation;
  initialName: string;
  submitLabel: string;
  pendingLabel: string;
  onDone: () => void;
}) {
  const form = useAppForm({
    defaultValues: { name: initialName },
    onSubmit: async ({ value, formApi }) => {
      try {
        await mutation.mutateAsync(value);
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
        return;
      }
      onDone();
    },
  });
  const formError = mutation.isError ? serverFormErrors(mutation.error, ERRORS).form : null;

  return (
    <form.AppForm>
      <form.Form>
        <FieldGroup>
          <FormAlert message={formError} />
          <form.AppField name="name">
            {(field) => <field.TextField label="Stage name" required />}
          </form.AppField>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={mutation.isPending}>
                Cancel
              </Button>
            </DialogClose>
            <form.SubmitButton label={submitLabel} pendingLabel={pendingLabel} />
          </DialogFooter>
        </FieldGroup>
      </form.Form>
    </form.AppForm>
  );
}
