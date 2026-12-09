import type { ReactNode } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Switch } from '@/components/ui/switch';
import { FieldShell } from './FieldShell';
import { useFieldProps } from './use-field-props';

/**
 * Yes / no field: a switch (an on / off setting) or a checkbox (`control="checkbox"`, a choice
 * inside a form). The value is a boolean.
 */
export function SwitchField({
  label,
  description,
  disabled,
  control = 'switch',
}: {
  label: string;
  description?: ReactNode;
  disabled?: boolean;
  control?: 'switch' | 'checkbox';
}) {
  const props = useFieldProps<boolean | null | undefined>(description !== undefined);
  const shared = {
    id: props.id,
    name: props.name,
    disabled,
    checked: props.value === true,
    'aria-invalid': props.invalid || undefined,
    'aria-describedby': props.describedBy,
    onBlur: props.onBlur,
  };

  return (
    <FieldShell props={props} label={label} description={description} orientation="horizontal">
      {control === 'switch' ? (
        <Switch
          {...shared}
          onCheckedChange={(checked) => {
            props.onChange(checked);
          }}
        />
      ) : (
        <Checkbox
          {...shared}
          onCheckedChange={(checked) => {
            props.onChange(checked === true);
          }}
        />
      )}
    </FieldShell>
  );
}
