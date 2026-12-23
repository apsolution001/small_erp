import type { SalesPosting } from '@erp/shared';
import { useId } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from '@/components/ui/field';
import { Switch } from '@/components/ui/switch';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { usePermission } from '@/core/permissions/use-permission';
import { useSalesPosting } from '@/modules/sales/use-sales-posting';
import { useUpdateSalesPosting } from './sales-posting.api';

const SETTINGS: readonly {
  readonly name: keyof SalesPosting;
  readonly label: string;
  readonly description: string;
}[] = [
  {
    name: 'quotationPostingRequired',
    label: 'Post quotations before using them',
    description:
      'On: a quotation is saved as a draft and gets its number when it is posted. Off: saving it gives it its number and marks it sent at once; it can be edited until a sales order uses it.',
  },
  {
    name: 'salesOrderPostingRequired',
    label: 'Post sales orders before using them',
    description:
      'On: a sales order is saved as a draft and gets its number when it is posted. Off: saving it gives it its number and marks it confirmed at once; it can be edited until a delivery challan or sales invoice uses it.',
  },
];

/** One setting: a switch saved on change, or "On" / "Off" as text without the permission. */
function PostingSwitch({
  label,
  description,
  checked,
  pending,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  pending: boolean;
  /** `null`: the user may only see the value. */
  onChange: ((checked: boolean) => void) | null;
}) {
  const id = useId();
  const helpId = `${id}-help`;

  return (
    <Field orientation="horizontal">
      <FieldContent>
        {onChange === null ? (
          <FieldTitle>{label}</FieldTitle>
        ) : (
          <FieldLabel htmlFor={id}>{label}</FieldLabel>
        )}
        <FieldDescription id={helpId}>{description}</FieldDescription>
      </FieldContent>
      {onChange === null ? (
        <p className="text-sm">{checked ? 'On' : 'Off'}</p>
      ) : (
        <Switch
          id={id}
          checked={checked}
          disabled={pending}
          aria-describedby={helpId}
          onCheckedChange={onChange}
        />
      )}
    </Field>
  );
}

/**
 * Company settings → Sales: whether quotations and sales orders are posted separately or posted by
 * saving them (owner, 2026-12-23). Everyone who sees the page sees the values; changing them needs
 * `masters.company.edit` (the API checks it too).
 */
export function SalesPostingCard() {
  const canEdit = usePermission('masters.company.edit');
  const saved = useSalesPosting();
  const save = useUpdateSalesPosting();
  // While saving, the new choice is shown; a refusal falls back to the saved one.
  const values = save.isPending ? save.variables : saved;

  return (
    <Card aria-busy={save.isPending}>
      <CardHeader>
        <CardTitle>Sales</CardTitle>
        <CardDescription>
          Whether quotations and sales orders are posted in a separate step. A change applies to the
          next save; documents already saved stay as they are.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <FormAlert
            message={save.isError ? serverFormErrors(save.error, { fields: [] }).form : null}
          />
          {SETTINGS.map(({ name, label, description }) => (
            <PostingSwitch
              key={name}
              label={label}
              description={description}
              checked={values[name]}
              pending={save.isPending}
              onChange={
                canEdit
                  ? (checked) => {
                      save.mutate({ ...saved, [name]: checked });
                    }
                  : null
              }
            />
          ))}
        </FieldGroup>
      </CardContent>
    </Card>
  );
}
