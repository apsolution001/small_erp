/**
 * "Minimum order is 50 KG." under a purchase order line's quantity. A hint only: the API accepts a
 * smaller order. Pure, unit-tested.
 */
import type { Item } from '@erp/shared';
import { formatQuantity } from './document-format';
import { MAIN_UNIT_FACTOR, typedMainQty } from './document-line-units';

/** A main-unit quantity (up to 6 decimals once converted) as a whole number, so exact. */
function toMillionths(mainQty: string): bigint {
  const [whole = '0', fraction = ''] = mainQty.split('.');
  return BigInt(`${whole}${fraction.padEnd(6, '0')}`);
}

/**
 * The hint while the typed quantity is above 0 and below the item's minimum, else `null`. The
 * minimum is in the main unit; `uomFactor` belongs to the unit the quantity is typed in.
 */
export function minOrderHint(
  qty: string,
  item: Pick<Item, 'minOrderQty' | 'uom'> | undefined,
  uomFactor: string = MAIN_UNIT_FACTOR,
): string | null {
  if (item === undefined) return null;
  const mainQty = typedMainQty(qty, uomFactor);
  if (mainQty === null) return null;
  const ordered = toMillionths(mainQty);
  if (ordered === 0n || ordered >= toMillionths(item.minOrderQty)) return null;
  return `Minimum order is ${formatQuantity(item.minOrderQty, item.uom.decimals)} ${item.uom.code}.`;
}
