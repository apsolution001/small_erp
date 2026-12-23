import type { AnyFormApi } from '@tanstack/react-form';
import { CellError, LineBinCell } from '@/components/document/LineCells';
import { useLineField } from '@/components/document/use-line-field';
import { setFieldFromCode } from '@/core/forms/field-errors';
import { useFieldContext } from '@/core/forms/form-context';
import { OptionsCombobox } from '@/core/options/OptionsCombobox';
import { binOptionsSource, useWarehouseUsesBins } from '@/modules/inventory/bin/bin.api';
import { warehouseApi } from '@/modules/masters/warehouse/warehouse.api';
import type { ProductionLineValues } from '../daily-production-form';

/**
 * The warehouse of one production line, and under it the bin while that warehouse uses bins. Render
 * it in a `DocumentLinesEditor` column (it reads the section from the array field around it).
 */
export function ProductionWarehouseCell({
  index,
  singleWarehouseId,
}: {
  index: number;
  /** The company's only active warehouse: a line that has it can't be changed. */
  singleWarehouseId: string | null;
}) {
  const section = useFieldContext<ProductionLineValues[]>();
  const form = section.form as AnyFormApi;
  const base = `${section.name}[${String(index)}]`;
  const lineNo = String(index + 1);
  const field = useLineField<string>(form, `${base}.warehouseId`);
  const usesBins = useWarehouseUsesBins(field.value);

  return (
    <div className="flex min-w-48 flex-col gap-1">
      <OptionsCombobox
        id={field.id}
        source={warehouseApi.options}
        value={field.value === '' ? null : field.value}
        placeholder="Choose a warehouse"
        disabled={singleWarehouseId !== null && field.value === singleWarehouseId}
        invalid={field.invalid}
        describedBy={field.errorId}
        onBlur={field.onBlur}
        onChange={(id) => {
          const next = id ?? '';
          if (next === field.value) return;
          field.onChange(next);
          // A bin belongs to one warehouse.
          setFieldFromCode(form, `${base}.binId`, '');
        }}
      />
      <span className="sr-only">{`Warehouse, line ${lineNo}`}</span>
      <CellError props={field} />
      {usesBins === true && (
        <LineBinCell
          form={form}
          name={`${base}.binId`}
          label={`Bin, line ${lineNo}`}
          source={binOptionsSource(field.value)}
        />
      )}
    </div>
  );
}
