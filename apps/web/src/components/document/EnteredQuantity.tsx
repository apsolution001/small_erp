import { formatAmount, formatQuantity } from './document-format';
import type { DocumentItemRef } from './document-items';
import { isInMainUnit, type AnswerUnitLine } from './document-line-units';

type QuantityLine = AnswerUnitLine & {
  readonly item: DocumentItemRef;
  readonly qty: string;
  readonly enteredQty: string;
};

/**
 * Quantity of a saved line on a View page, as entered ("2 BOX"); a line in the item's second unit
 * also shows the main-unit quantity that moves stock ("= 24 PCS").
 */
export function EnteredQuantity({ line }: { line: QuantityLine }) {
  const { item, enteredUom } = line;
  const mainQty = `${formatQuantity(line.qty, item.uomDecimals)} ${item.uomCode}`;
  if (isInMainUnit(line)) return mainQty;
  return (
    <div className="flex flex-col">
      <span>{`${formatQuantity(line.enteredQty, enteredUom.decimals)} ${enteredUom.code}`}</span>
      <span className="text-muted-foreground">{`= ${mainQty}`}</span>
    </div>
  );
}

/** Rate of a saved line on a View page; a line in the second unit names the unit ("per BOX"). */
export function EnteredRate({ line }: { line: AnswerUnitLine & { readonly rate: string } }) {
  if (isInMainUnit(line)) return formatAmount(line.rate);
  return (
    <div className="flex flex-col">
      <span>{formatAmount(line.rate)}</span>
      <span className="text-muted-foreground">{`per ${line.enteredUom.code}`}</span>
    </div>
  );
}
