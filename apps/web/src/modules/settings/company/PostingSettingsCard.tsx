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

/** One switch of the card, named after its setting. */
export interface PostingSetting<TName extends string> {
  readonly name: TName;
  readonly label: string;
  readonly description: string;
}

/** The part of the save mutation the card uses (`useUpdateSalesPosting()`). */
interface PostingSave<TName extends string> {
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly error: unknown;
  readonly variables: Readonly<Record<TName, boolean>> | undefined;
  readonly mutate: (values: Record<TName, boolean>) => void;
}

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
 * Company settings: whether the documents of one module are posted separately or posted by saving
 * them (owner, 2026-12-23). Used by the Sales and Purchase cards, and by Email alerts, whose
 * switches are saved the same way. Everyone who sees the page sees
 * the values; changing them needs `masters.company.edit` (the API checks it too).
 */
export function PostingSettingsCard<TName extends string>({
  title,
  description,
  settings,
  saved,
  save,
}: {
  title: string;
  description: string;
  settings: readonly PostingSetting<TName>[];
  /** The saved values, from the session. */
  saved: Readonly<Record<TName, boolean>>;
  save: PostingSave<TName>;
}) {
  const canEdit = usePermission('masters.company.edit');
  // While saving, the new choice is shown; a refusal falls back to the saved one.
  const values = save.isPending && save.variables !== undefined ? save.variables : saved;

  return (
    <Card aria-busy={save.isPending}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <FormAlert
            message={save.isError ? serverFormErrors(save.error, { fields: [] }).form : null}
          />
          {settings.map((setting) => (
            <PostingSwitch
              key={setting.name}
              label={setting.label}
              description={setting.description}
              checked={values[setting.name]}
              pending={save.isPending}
              onChange={
                canEdit
                  ? (checked) => {
                      save.mutate({ ...saved, [setting.name]: checked });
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
