/**
 * "Minimum order is 50 KG." under a purchase order line's quantity. A hint only: the API accepts a
 * smaller order. Pure, unit-tested.
 */
import { quantitySchema, type Item } from '@erp/shared';
import { formatQuantity } from './document-format';

/** A quantity in thousandths (at most 15 digits, so exact), or `null` when it is not valid. */
function toThousandths(text: string): number | null {
  const parsed = quantitySchema.safeParse(text);
  if (!parsed.success) return null;
  const [whole = '0', fraction = ''] = parsed.data.split('.');
  return Number(`${whole}${fraction.padEnd(3, '0')}`);
}

/** The hint while the typed quantity is above 0 and below the item's minimum, else `null`. */
export function minOrderHint(
  qty: string,
  item: Pick<Item, 'minOrderQty' | 'uom'> | undefined,
): string | null {
  if (item === undefined) return null;
  const ordered = toThousandths(qty);
  const minimum = toThousandths(item.minOrderQty);
  if (ordered === null || minimum === null || ordered === 0 || ordered >= minimum) return null;
  return `Minimum order is ${formatQuantity(item.minOrderQty, item.uom.decimals)} ${item.uom.code}.`;
}
