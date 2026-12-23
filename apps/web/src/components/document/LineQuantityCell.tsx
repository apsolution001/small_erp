import type { AnyFormApi } from '@tanstack/react-form';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { DocumentItemRef } from './document-items';
import { mainQuantityNote, type LineUnit } from './document-line-units';
import { CellError, LineNumberCell } from './LineCells';
import { useLineField } from './use-line-field';

/** The main unit as a Select value (the form holds it as `null`). */
const MAIN_UNIT_VALUE = 'main';
const valueOf = (unit: LineUnit) => unit.uomId ?? MAIN_UNIT_VALUE;

/** Unit picker of one line, with the server's message for it. */
function LineUnitCell({
  form,
  name,
  label,
  units,
  unit,
  onChange,
}: {
  form: AnyFormApi;
  /** `lines[2].uomId` */
  name: string;
  label: string;
  units: readonly LineUnit[];
  /** The chosen unit; `undefined` when the line's unit is not one of `units` (any more). */
  unit: LineUnit | undefined;
  onChange: (unit: LineUnit) => void;
}) {
  const props = useLineField<string | null>(form, name);
  return (
    <div className="flex flex-col gap-1">
      <Select
        name={props.name}
        value={unit === undefined ? '' : valueOf(unit)}
        onValueChange={(value) => {
          // Radix may report '' while the options change: that is not a choice.
          const next = units.find((entry) => valueOf(entry) === value);
          if (next !== undefined && next.uomId !== unit?.uomId) onChange(next);
        }}
        onOpenChange={(open) => {
          if (!open) props.onBlur();
        }}
      >
        <SelectTrigger
          id={props.id}
          aria-label={label}
          aria-invalid={props.invalid || undefined}
          aria-describedby={props.errorId}
        >
          <SelectValue placeholder="Unit">{unit?.code}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {units.map((entry) => (
            <SelectItem key={valueOf(entry)} value={valueOf(entry)}>
              {entry.code}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <CellError props={props} />
    </div>
  );
}

/**
 * Quantity of a line. With a choice of units: the quantity, the unit, and under the quantity what it
 * is in the main unit ("= 24 PCS"). Without one (the item has no second unit, or the document has no
 * `units`): the quantity with the item's unit after it.
 */
export function LineQuantityCell({
  form,
  base,
  lineNo,
  item,
  qty,
  units,
  unit,
  hint,
  onEnter,
  onUnitChange,
}: {
  form: AnyFormApi;
  /** `lines[2]` */
  base: string;
  lineNo: number;
  item: DocumentItemRef | null;
  /** The quantity as typed. */
  qty: string;
  /** What the line offers (`lineUnitChoices`). */
  units: readonly LineUnit[];
  unit: LineUnit | undefined;
  hint: string | null;
  onEnter: () => void;
  onUnitChange: (unit: LineUnit) => void;
}) {
  const quantity = {
    form,
    name: `${base}.qty`,
    label: `Quantity, line ${String(lineNo)}`,
    hint,
    onEnter,
  };
  // A line whose unit is no longer offered also gets the picker, to choose another one.
  const hasChoice = units.length > 1 || (units.length === 1 && unit === undefined);
  if (!hasChoice) {
    return <LineNumberCell {...quantity} decimals={item?.uomDecimals} suffix={item?.uomCode} />;
  }
  return (
    <div className="flex items-start gap-2">
      <div className="min-w-24 flex-1">
        <LineNumberCell
          {...quantity}
          decimals={unit?.decimals}
          note={mainQuantityNote(qty, unit, item)}
        />
      </div>
      <LineUnitCell
        form={form}
        name={`${base}.uomId`}
        label={`Unit, line ${String(lineNo)}`}
        units={units}
        unit={unit}
        onChange={onUnitChange}
      />
    </div>
  );
}
