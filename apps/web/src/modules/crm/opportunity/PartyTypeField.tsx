import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { FieldShell } from '@/core/forms/FieldShell';
import { useFieldProps } from '@/core/forms/use-field-props';
import type { PartyKind } from './opportunity-display';

/**
 * "For a lead / For a customer" switch of the opportunity form (shadcn Tabs as a segmented
 * control). The value is `lead` or `customer`; the matching combobox is shown below it.
 */
export function PartyTypeField({ label }: { label: string }) {
  const props = useFieldProps<PartyKind>(false);

  return (
    <FieldShell props={props} label={label}>
      <Tabs
        value={props.value}
        onValueChange={(value) => {
          props.onChange(value === 'customer' ? 'customer' : 'lead');
        }}
      >
        <TabsList id={props.id} aria-label={label}>
          <TabsTrigger value="lead">For a lead</TabsTrigger>
          <TabsTrigger value="customer">For a customer</TabsTrigger>
        </TabsList>
      </Tabs>
    </FieldShell>
  );
}
