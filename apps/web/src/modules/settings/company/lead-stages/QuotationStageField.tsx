import type { LeadStage } from '@erp/shared';
import { CircleAlert } from 'lucide-react';
import { useId } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Field, FieldDescription, FieldLabel, FieldTitle } from '@/components/ui/field';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { usePermission } from '@/core/permissions/use-permission';
import { leadStageApi } from '@/modules/crm/lead-stage/lead-stage.api';
import { NO_QUOTATION_STAGE, quotationStage, quotationStageOptions } from './quotation-stage';

const LABEL = 'Move the lead here when a quotation is created';
const HELP =
  'The lead only moves forward, never back: a lead that is already past this stage stays where it is.';

/** A refused choice answers a field error on `stageId` (e.g. the stage was just deactivated). */
function saveMessage(error: unknown): string | null {
  const errors = serverFormErrors(error, { fields: ['stageId'] });
  return errors.fields.stageId ?? errors.form;
}

/**
 * Which stage a lead moves to when a quotation is created for it. Saved on change; without
 * `masters.company.edit` the current choice is shown as text.
 */
export function QuotationStageField({ stages }: { stages: readonly LeadStage[] }) {
  const id = useId();
  const helpId = `${id}-help`;
  const canEdit = usePermission('masters.company.edit');
  const save = leadStageApi.useSetQuotationStage();

  const saved = quotationStage(stages);
  // While saving, the new choice is shown; a refusal falls back to the saved one.
  const stageId = save.isPending ? save.variables.stageId : (saved?.id ?? null);
  const value = stageId ?? NO_QUOTATION_STAGE;
  const options = quotationStageOptions(stages);
  const label = options.find((option) => option.value === value)?.label;

  return (
    <div className="flex flex-col gap-4">
      <FormAlert message={save.isError ? saveMessage(save.error) : null} />
      <Field>
        {canEdit ? (
          <>
            <FieldLabel htmlFor={id}>{LABEL}</FieldLabel>
            <Select
              value={value}
              disabled={save.isPending}
              onValueChange={(next) => {
                save.mutate({ stageId: next === NO_QUOTATION_STAGE ? null : next });
              }}
            >
              <SelectTrigger id={id} className="w-full" aria-describedby={helpId}>
                <SelectValue>{label}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {options.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        ) : (
          <>
            <FieldTitle>{LABEL}</FieldTitle>
            <p className="text-sm">{label}</p>
          </>
        )}
        <FieldDescription id={helpId}>{HELP}</FieldDescription>
      </Field>
      {saved !== null && !saved.isActive && !save.isPending && (
        <Alert>
          <CircleAlert />
          <AlertDescription>
            {`The stage ${saved.name} is inactive. Leads are not moved until it is activated or another stage is chosen.`}
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
