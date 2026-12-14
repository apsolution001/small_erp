/**
 * A rupee amount in words, Indian numbering (thousand, lakh, crore), as printed on Indian tax
 * documents:
 *
 *   "125050.75"  → "Rupees One Lakh Twenty-Five Thousand Fifty and Seventy-Five Paise Only"
 *   "0.50"       → "Rupees Zero and Fifty Paise Only"
 *   "1000000000" → "Rupees One Hundred Crore Only"
 *
 * The input is the API's decimal string (numeric(15,2)), read exactly with BigInt: no float.
 * Above 99 crore the crore count is itself spelled in Indian numbering ("One Lakh Crore").
 *
 * Pure, so it is unit-tested without a browser.
 */

const ONES = [
  'Zero',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
] as const;

const TENS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
] as const;

const CRORE = 10_000_000n;
const LAKH = 100_000n;
const THOUSAND = 1_000n;
const HUNDRED = 100n;

/** 1–99 in words ("Forty-Two"). */
function belowHundred(n: number): string {
  if (n < 20) return ONES[n] ?? '';
  const tens = TENS[Math.floor(n / 10)] ?? '';
  const ones = n % 10;
  return ones === 0 ? tens : `${tens}-${ONES[ones] ?? ''}`;
}

/** A positive whole number in Indian-numbering words. */
function wholeInWords(value: bigint): string {
  const parts: string[] = [];
  let rest = value;
  const take = (unit: bigint, label: string, spell: (count: bigint) => string): void => {
    const count = rest / unit;
    if (count > 0n) parts.push(`${spell(count)} ${label}`);
    rest %= unit;
  };
  const small = (count: bigint): string => belowHundred(Number(count));

  take(CRORE, 'Crore', wholeInWords);
  take(LAKH, 'Lakh', small);
  take(THOUSAND, 'Thousand', small);
  take(HUNDRED, 'Hundred', small);
  if (rest > 0n) parts.push(small(rest));
  return parts.join(' ');
}

const AMOUNT = /^(\d+)(?:\.(\d{1,2}))?$/;

/**
 * `amount` ("1234.5", "1234.50", "0") in words. Throws for anything that is not a non-negative
 * amount with at most 2 decimals: a printed document must never show a guessed figure.
 */
export function amountInWords(amount: string): string {
  const match = AMOUNT.exec(amount.trim());
  if (!match) throw new Error(`Not an amount with up to 2 decimals: "${amount}"`);
  const rupees = BigInt(match[1] ?? '0');
  const paise = Number((match[2] ?? '').padEnd(2, '0'));

  const rupeeWords = rupees === 0n ? ONES[0] : wholeInWords(rupees);
  const paiseWords = paise === 0 ? '' : ` and ${belowHundred(paise)} Paise`;
  return `Rupees ${rupeeWords}${paiseWords} Only`;
}
