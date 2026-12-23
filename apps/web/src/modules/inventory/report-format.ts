/**
 * Quantities of the inventory reports, in the item's unit. Pure, unit-tested. Quantities stay
 * decimal strings all the way (`formatQuantity`): never a JavaScript number, so nothing is rounded.
 */
import { formatQuantity } from '@/components/document/document-format';

interface Unit {
  readonly uomCode: string;
  readonly uomDecimals: number;
}

const ZERO = /^-?0*(?:\.0*)?$/;

/** `"12.500"` with KG (3 decimals) → `"12.500 KG"`; with NOS (0) `"10.000"` → `"10 NOS"`. */
export function formatStockQty(value: string, unit: Unit): string {
  return `${formatQuantity(value, unit.uomDecimals)} ${unit.uomCode}`;
}

/**
 * Empty for zero: a ledger's In / Out cell (the row moved stock the other way), or an item without
 * a minimum order.
 */
export function formatMovementQty(value: string, unit: Unit): string {
  return ZERO.test(value.trim()) ? '' : formatStockQty(value, unit);
}
