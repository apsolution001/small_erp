import {
  computeGstLine,
  GST_RATES,
  MAX_DOCUMENT_LINES,
  STOCK_DIRECTIONS,
  type Item,
  type Option,
  type TaxMode,
} from '@erp/shared';
import { useSelector, type AnyFormApi } from '@tanstack/react-form';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { FieldError } from '@/components/ui/field';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { clearServerFieldError, errorMessages, setFieldFromCode } from '@/core/forms/field-errors';
import type { OptionsSource } from '@/core/options/options';
import { useFieldContext } from '@/core/forms/form-context';
import { listOptions, recordOptions } from '@/core/forms/select-options';
import { cn } from '@/core/lib/cn';
import { formatAmount } from './document-format';
import {
  fetchDocumentItem,
  toDocumentItemRef,
  useCanReadItems,
  useDocumentItem,
  useDocumentItemRecord,
  type DocumentItemRef,
} from './document-items';
import {
  lineUnitChoices,
  MAIN_UNIT_FACTOR,
  prefillRateValues,
  type DocumentLineUnits,
  type LineUnit,
  type RateBasis,
  typedMainQty,
} from './document-line-units';
import type { DocumentLineMode, DocumentLineValues } from './document-lines';
import { toGstLineInput } from './document-math';
import { minOrderHint } from './min-order-hint';
import { LineBinCell, LineItemCell, LineNumberCell, LineSelectCell } from './LineCells';
import { LineQuantityCell } from './LineQuantityCell';
import { binOptionsSource } from '@/modules/inventory/bin/bin.api';

const GST_OPTIONS = listOptions(GST_RATES, (rate) => `${String(rate)}%`);
const DIRECTION_OPTIONS = recordOptions(STOCK_DIRECTIONS);

/**
 * A bin column (Bins): the bin of the line in `warehouseId` (field `binId`, or `fromBinId` /
 * `toBinId` on a transfer). The screen passes it only while that warehouse uses bins.
 */
export interface DocumentLineBinColumn {
  readonly field: 'binId' | 'fromBinId' | 'toBinId';
  readonly header: string;
  readonly warehouseId: string;
}

/** A read-only column a screen adds after the item (e.g. "Pending" on a GRN made from a PO). */
export interface DocumentLineExtraColumn<TLine> {
  readonly header: string;
  /** `mainQty`: the quantity as typed, in the item's main unit; null while it is not valid. */
  readonly cell: (line: TLine, index: number, mainQty: string | null) => ReactNode;
  readonly align?: 'start' | 'end';
}

export interface DocumentLinesEditorProps<TLine extends DocumentLineValues> {
  /** Column set: `qty` (GRN, opening stock), `qty-direction` (adjustment), `priced` (PO, bill). */
  readonly mode: DocumentLineMode;
  /** A new empty row (`emptyPricedLine`, or the screen's own with link ids set to `null`). */
  readonly newLine: () => TLine;
  /** Priced mode: tax mode of the amount preview; `null` when unknown (one "GST" figure). */
  readonly taxMode?: TaxMode | null;
  /** Items the screen already knows (saved lines, a PO's pending lines): unit and locked text. */
  readonly knownItems?: readonly DocumentItemRef[];
  /** A line whose item can't be changed (it is linked to a PO / GRN line). */
  readonly isItemLocked?: (line: TLine) => boolean;
  readonly extraColumns?: readonly DocumentLineExtraColumn<TLine>[];
  /** Bin cells after the item (only for warehouses that use bins). */
  readonly binColumns?: readonly DocumentLineBinColumn[];
  /**
   * Priced mode: also fill an EMPTY rate from this price of the item when an item is chosen
   * (`purchasePrice` on purchase documents, `salePrice` on sales documents). Unset: no rate prefill.
   */
  readonly prefillRate?: 'purchasePrice' | 'salePrice';
  /** Hide "Add line" and "Remove" (lines come only from another document, e.g. a return). */
  readonly fixedLines?: boolean;
  /**
   * The item picker's source; default every item. E.g. only FG items (`itemOptionsByType.FG`), or a
   * function when it depends on the line (its own warehouse, add or remove).
   */
  readonly itemSource?: OptionsSource | ((line: TLine) => OptionsSource);
  /** Called after the user picks an item on a line (e.g. to fill a warehouse). */
  readonly onItemChosen?: (itemId: string, index: number) => void;
  /**
   * Purchase and sales documents: lines may be entered in the item's second unit (field `uomId`).
   * Left out (stock documents): the main unit only. Build it with `useMemo`.
   */
  readonly units?: DocumentLineUnits<TLine>;
  /** Show "Minimum order is …" under a quantity below the item's minimum (purchase orders). */
  readonly showMinOrderHint?: boolean;
}

/**
 * A line's item as the option its closed picker shows. A saved line's item carries no active state,
 * so without the item's master record an inactive item gets its badge only once the list was opened.
 */
function toKnownOption(item: DocumentItemRef | null, record: Item | undefined): Option | null {
  if (item === null) return null;
  return { id: item.id, code: item.code, name: item.name, isActive: record?.isActive ?? true };
}

/** Focus a cell once it is on the screen (the id of a cell is its field name). */
function focusLater(id: string): void {
  requestAnimationFrame(() => {
    document.getElementById(id)?.focus();
  });
}

/**
 * The lines of a document inside its TanStack Form, as a table: item, (add / remove), quantity
 * with its unit (a choice when `units` is set and the item has a second one), and for priced
 * documents rate (per that unit), discount %, GST % (prefilled from the item)
 * and a live amount PREVIEW. Add / remove rows; Enter inside a line never submits the form: on the
 * last line it adds a line, elsewhere it moves to the next line. Server messages show under their
 * cell (`lines.2.qty` → line 3's quantity, mapped by `documentFormErrors`); a message for the whole
 * list ("Add at least one line.") shows under the table. Render it as the top-level `lines` array
 * field (rows follow the array's length in the form store, so a screen may also replace the whole
 * array with `form.setFieldValue('lines', …)`, e.g. when a PO is picked):
 *
 *   <form.AppField name="lines" mode="array">
 *     {() => <DocumentLinesEditor mode="priced" newLine={emptyPricedLine} taxMode={taxMode} />}
 *   </form.AppField>
 */
export function DocumentLinesEditor<TLine extends DocumentLineValues>(
  props: DocumentLinesEditorProps<TLine>,
) {
  const { mode, newLine, extraColumns = [], binColumns = [], fixedLines = false } = props;
  const lines = useFieldContext<TLine[]>();
  const form = lines.form as AnyFormApi;
  const arrayName = lines.name;
  // Read from the store, not the array field: `setFieldValue` of the whole array does not re-render
  // an array-mode field (only push / remove … do).
  const count = useSelector(form.store, (state) => {
    const value = (state.values as Record<string, unknown> | undefined)?.[arrayName];
    return Array.isArray(value) ? value.length : 0;
  });
  // Items picked on any line. Rows are positions, so after "Remove" a row shows its neighbour's item:
  // its picker must know that one too, or every row below would request its name.
  const [pickedItems, setPickedItems] = useState<ReadonlyMap<string, Option>>(new Map());
  const listMessages = errorMessages(lines.state.meta.errors);
  const canAdd = !fixedLines && count < MAX_DOCUMENT_LINES;

  const addLine = () => {
    if (!canAdd) return;
    clearServerFieldError(lines);
    lines.pushValue(newLine());
    focusLater(`${arrayName}[${String(count)}].itemId`);
  };

  const onEnter = (index: number) => {
    if (index === count - 1) addLine();
    else focusLater(`${arrayName}[${String(index + 1)}].qty`);
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>#</TableHead>
              <TableHead className="min-w-64">Item</TableHead>
              {binColumns.map((column) => (
                <TableHead key={column.field} className="min-w-40">
                  {column.header}
                </TableHead>
              ))}
              {extraColumns.map((column) => (
                <TableHead
                  key={column.header}
                  className={cn(column.align === 'end' && 'text-right')}
                >
                  {column.header}
                </TableHead>
              ))}
              {mode === 'qty-direction' && (
                <TableHead className="min-w-32">Add or remove</TableHead>
              )}
              <TableHead className="min-w-32">Quantity</TableHead>
              {mode === 'priced' && (
                <>
                  <TableHead className="min-w-28">Rate</TableHead>
                  <TableHead className="min-w-24">Discount %</TableHead>
                  <TableHead className="min-w-24">GST %</TableHead>
                  <TableHead className="text-right">Amount incl. GST</TableHead>
                </>
              )}
              {!fixedLines && (
                <TableHead>
                  <span className="sr-only">Remove</span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {count === 0 ? (
              <TableRow>
                <TableCell colSpan={99} className="text-muted-foreground">
                  No lines yet.
                </TableCell>
              </TableRow>
            ) : (
              Array.from({ length: count }, (_, index) => (
                <DocumentLineRow
                  // Rows are positions in the array: the values live in the form, not the row.
                  key={index}
                  {...props}
                  form={form}
                  arrayName={arrayName}
                  base={`${arrayName}[${String(index)}]`}
                  index={index}
                  onEnter={onEnter}
                  pickedItems={pickedItems}
                  onItemPicked={(option) => {
                    setPickedItems((items) => new Map(items).set(option.id, option));
                  }}
                  onRemove={() => {
                    lines.removeValue(index);
                  }}
                />
              ))
            )}
          </TableBody>
        </Table>
      </div>
      <FieldError errors={listMessages.map((message) => ({ message }))} />
      {!fixedLines && (
        <div>
          <Button type="button" variant="outline" disabled={!canAdd} onClick={addLine}>
            <Plus />
            Add line
          </Button>
        </div>
      )}
    </div>
  );
}

function DocumentLineRow<TLine extends DocumentLineValues>({
  form,
  arrayName,
  base,
  index,
  mode,
  taxMode = null,
  knownItems,
  isItemLocked,
  extraColumns = [],
  binColumns = [],
  prefillRate,
  fixedLines = false,
  itemSource,
  onItemChosen,
  units: unitSource,
  showMinOrderHint = false,
  onEnter,
  pickedItems,
  onItemPicked,
  onRemove,
}: DocumentLinesEditorProps<TLine> & {
  form: AnyFormApi;
  /** `lines` */
  arrayName: string;
  /** `lines[2]` */
  base: string;
  index: number;
  onEnter: (index: number) => void;
  /** Items picked in this editor, by id. */
  pickedItems: ReadonlyMap<string, Option>;
  onItemPicked: (option: Option) => void;
  onRemove: () => void;
}) {
  const queryClient = useQueryClient();
  const canReadItems = useCanReadItems();
  const line = useSelector(form.store, (state) => {
    const values = state.values as Record<string, TLine[] | undefined> | undefined;
    return values?.[arrayName]?.[index];
  });
  const itemId = line?.itemId ?? '';
  const item = useDocumentItem(itemId, knownItems);
  const record = useDocumentItemRecord(itemId, showMinOrderHint || unitSource !== undefined);
  if (line === undefined) return null;

  const unitsOf = (itemRef: DocumentItemRef | null, itemRecord: Item | undefined) =>
    unitSource === undefined
      ? []
      : lineUnitChoices(itemRef, itemRecord, unitSource, unitSource.sourceLineId?.(line) ?? null);
  const units = unitsOf(item, record);
  const unit = units.find((entry) => entry.uomId === (line.uomId ?? null));

  const knownOption = pickedItems.get(itemId) ?? toKnownOption(item, record);
  const source = typeof itemSource === 'function' ? itemSource(line) : itemSource;
  const lineNo = index + 1;
  const locked = isItemLocked?.(line) ?? false;
  const enter = () => {
    onEnter(index);
  };

  /** Sets the unit; a rate the user did not type follows it (see `document-line-units.ts`). */
  const changeUnit = (next: Pick<LineUnit, 'uomId' | 'uomFactor'>) => {
    setFieldFromCode(form, `${base}.uomId`, next.uomId);
    // The same text, but a message such as "BOX allows no decimals" was about the old unit.
    setFieldFromCode(form, `${base}.qty`, form.getFieldValue(`${base}.qty`));
    const basis = form.getFieldValue(`${base}.rateBasis`) as RateBasis | null | undefined;
    if (!basis) return;
    setFieldFromCode(form, `${base}.rate`, prefillRateValues(basis, next.uomFactor).rate);
  };

  /** Fills an empty rate from the item's price, which is per main unit. */
  const prefillItemRate = (chosen: Item, price: string) => {
    if (form.getFieldValue(`${base}.rate`) !== '') return;
    // The user may already have chosen the item's second unit.
    const uomId = form.getFieldValue(`${base}.uomId`) as string | null | undefined;
    const chosenUnit = unitsOf(toDocumentItemRef(chosen), chosen).find(
      (entry) => entry.uomId === (uomId ?? null),
    );
    const { rate, rateBasis } = prefillRateValues(
      { rate: price, uomFactor: MAIN_UNIT_FACTOR },
      chosenUnit?.uomFactor ?? MAIN_UNIT_FACTOR,
    );
    setFieldFromCode(form, `${base}.rate`, rate);
    setFieldFromCode(form, `${base}.rateBasis`, rateBasis);
  };

  /** Priced lines: GST % (and an empty rate) from the item. A failed read leaves them to the user. */
  const prefill = async (chosenId: string) => {
    if (mode !== 'priced' || !canReadItems) return;
    let chosen: Item;
    try {
      chosen = await fetchDocumentItem(queryClient, chosenId);
    } catch {
      return;
    }
    // The user may have picked another item (or removed the line) meanwhile.
    if (form.getFieldValue(`${base}.itemId`) !== chosenId) return;
    setFieldFromCode(form, `${base}.gstRate`, String(chosen.gstRate));
    if (prefillRate !== undefined) prefillItemRate(chosen, chosen[prefillRate]);
  };

  const factor = unitSource === undefined ? MAIN_UNIT_FACTOR : unit?.uomFactor;
  const typedQty = factor === undefined ? null : typedMainQty(line.qty, factor);

  // Without a known unit the quantity can't be compared with the minimum (in the main unit).
  const minOrder =
    showMinOrderHint && (unitSource === undefined || unit !== undefined)
      ? minOrderHint(line.qty, record, unit?.uomFactor)
      : null;
  const amount = mode === 'priced' ? toGstLineInput(line) : null;
  const preview = amount === null ? null : computeGstLine(amount, taxMode ?? 'INTER');

  return (
    <TableRow>
      <TableCell>{lineNo}</TableCell>
      <TableCell>
        <LineItemCell
          form={form}
          name={`${base}.itemId`}
          label={`Item, line ${String(lineNo)}`}
          locked={locked}
          item={item}
          knownOption={knownOption}
          {...(source === undefined ? {} : { source })}
          onItemChosen={(chosenId, option) => {
            if (option) onItemPicked(option);
            // Another item starts in its main unit.
            if (unitSource !== undefined) changeUnit({ uomId: null, uomFactor: MAIN_UNIT_FACTOR });
            void prefill(chosenId);
            onItemChosen?.(chosenId, index);
          }}
        />
      </TableCell>
      {binColumns.map((column) => (
        <TableCell key={column.field}>
          <LineBinCell
            form={form}
            name={`${base}.${column.field}`}
            label={`${column.header}, line ${String(lineNo)}`}
            source={binOptionsSource(column.warehouseId)}
          />
        </TableCell>
      ))}
      {extraColumns.map((column) => (
        <TableCell key={column.header} className={cn(column.align === 'end' && 'text-right')}>
          {column.cell(line, index, typedQty)}
        </TableCell>
      ))}
      {mode === 'qty-direction' && (
        <TableCell>
          <LineSelectCell
            form={form}
            name={`${base}.direction`}
            label={`Add or remove, line ${String(lineNo)}`}
            options={DIRECTION_OPTIONS}
          />
        </TableCell>
      )}
      <TableCell>
        <LineQuantityCell
          form={form}
          base={base}
          lineNo={lineNo}
          item={item}
          qty={line.qty}
          units={units}
          unit={unit}
          hint={minOrder}
          onEnter={enter}
          onUnitChange={changeUnit}
        />
      </TableCell>
      {mode === 'priced' && (
        <>
          <TableCell>
            <LineNumberCell
              form={form}
              name={`${base}.rate`}
              label={`Rate, line ${String(lineNo)}`}
              decimals={2}
              note={units.length > 1 && unit !== undefined ? `per ${unit.code}` : null}
              onEdited={() => {
                // Typed by the user: from now on the form leaves this rate alone.
                form.setFieldValue(`${base}.rateBasis`, null);
              }}
              onEnter={enter}
            />
          </TableCell>
          <TableCell>
            <LineNumberCell
              form={form}
              name={`${base}.discountPct`}
              label={`Discount %, line ${String(lineNo)}`}
              decimals={2}
              onEnter={enter}
            />
          </TableCell>
          <TableCell>
            <LineSelectCell
              form={form}
              name={`${base}.gstRate`}
              label={`GST %, line ${String(lineNo)}`}
              options={GST_OPTIONS}
            />
          </TableCell>
          <TableCell className="text-right">
            {preview === null ? '—' : formatAmount(preview.lineTotal)}
          </TableCell>
        </>
      )}
      {!fixedLines && (
        <TableCell>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Remove line ${String(lineNo)}`}
            onClick={onRemove}
          >
            <Trash2 />
          </Button>
        </TableCell>
      )}
    </TableRow>
  );
}
