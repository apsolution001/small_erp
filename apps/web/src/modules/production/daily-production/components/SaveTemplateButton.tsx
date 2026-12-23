import { BookmarkPlus } from 'lucide-react';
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
import { serverFormErrors } from '@/core/forms/server-errors';
import { useSaveProductionTemplate } from '../daily-production.api';
import { toTemplateInput, type DailyProductionFormValues } from '../daily-production-form';

/**
 * "Save as template" on the production form: names the items chosen so far, to start later entries
 * from. The entry itself is not saved. Wrap it in `<Can permission="production.dailyProduction.create">`.
 */
export function SaveTemplateButton({ getValues }: { getValues: () => DailyProductionFormValues }) {
  const [open, setOpen] = useState(false);
  const [savedName, setSavedName] = useState<string | null>(null);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setSavedName(null);
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant="outline">
          <BookmarkPlus />
          Save as template
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{savedName === null ? 'Save as template' : 'Template saved'}</DialogTitle>
          <DialogDescription>
            {savedName === null
              ? 'Keeps the finished goods, raw materials and scrap items of this form with their warehouses. Quantities are not kept.'
              : `“${savedName}” is now under Templates on the Daily production page. This production entry itself is not saved yet.`}
          </DialogDescription>
        </DialogHeader>
        {savedName === null ? (
          <TemplateNameForm getValues={getValues} onSaved={setSavedName} />
        ) : (
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button">Continue</Button>
            </DialogClose>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Mounted only while the dialog is open, so every opening starts empty. */
function TemplateNameForm({
  getValues,
  onSaved,
}: {
  getValues: () => DailyProductionFormValues;
  onSaved: (name: string) => void;
}) {
  const save = useSaveProductionTemplate();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useAppForm({
    defaultValues: { name: '' },
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      try {
        const saved = await save.mutateAsync(toTemplateInput(value.name, getValues()));
        onSaved(saved.name);
      } catch (error) {
        // Messages about the items belong to the page behind the dialog, so they are listed here.
        const { fields, form: general } = serverFormErrors(error, { fields: () => true });
        const { name, ...others } = fields;
        if (name !== undefined) applyServerFieldErrors(formApi, { name });
        const itemMessages = [...new Set(Object.values(others))].join(' ');
        setFormError(itemMessages === '' ? general : itemMessages);
      }
    },
  });

  return (
    <form.AppForm>
      <form.Form>
        <FieldGroup>
          <FormAlert message={formError} />
          <form.AppField name="name">
            {(field) => <field.TextField label="Template name" required />}
          </form.AppField>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <form.SubmitButton label="Save template" pendingLabel="Saving…" />
          </DialogFooter>
        </FieldGroup>
      </form.Form>
    </form.AppForm>
  );
}
