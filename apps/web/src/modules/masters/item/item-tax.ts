/** Tax rules the item screens show (the API enforces them). Pure, unit-tested. */
import { CURRENT_GST_RATES, ITEM_TAX_TYPES, type ItemTaxType } from '@erp/shared';
import type { SelectOption } from '@/core/forms/select-options';

/** `NIL_RATED` → "Nil-rated" (the backend's fixed list). */
export function itemTaxTypeLabel(type: ItemTaxType): string {
  return ITEM_TAX_TYPES[type];
}

/**
 * The GST rates an item can choose: today's rates, plus the rate it was saved with when that is an
 * old one (12% or 28%), marked, so the item can be edited without changing its rate.
 */
export function itemGstRateOptions(savedRate: number | null): SelectOption[] {
  const current: readonly number[] = CURRENT_GST_RATES;
  const isOld = savedRate !== null && !current.includes(savedRate);
  const rates = isOld ? [...current, savedRate].sort((a, b) => a - b) : current;
  return rates.map((rate) => ({
    value: String(rate),
    label: isOld && rate === savedRate ? `${String(rate)}% (old rate)` : `${String(rate)}%`,
  }));
}

/**
 * The GST rate after the tax type changed: 0 for every type but Taxable; back on Taxable nothing is
 * chosen, so a 0% rate is never saved by accident.
 */
export function gstRateForTaxType(taxType: string): string {
  return taxType === 'TAXABLE' ? '' : '0';
}

/** A taxable item without an HSN code: allowed, but a GST invoice needs the code. */
export function isHsnMissing(taxType: string, hsnCode: string | null | undefined): boolean {
  return taxType === 'TAXABLE' && (hsnCode ?? '').trim() === '';
}
