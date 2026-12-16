/**
 * A user agent as one short line for the login audit: "Chrome on Windows · desktop". Our own small
 * parser (stack lock: no user-agent library). Pure, no IO.
 *
 * It looks only for well-known product tokens, in an order that resolves the overlaps every
 * browser builds into its user agent (Edge, Opera and Samsung Internet all also say "Chrome";
 * Chrome on iOS says "Safari"; an iPad says "Mac OS X"). Anything not recognised becomes
 * "Other browser" / "Other"; it never guesses beyond that.
 */

export type DeviceType = 'mobile' | 'tablet' | 'desktop';

/** Checked in this order: the first match wins. */
const BROWSERS: readonly (readonly [name: string, token: RegExp])[] = [
  ['Samsung Internet', /SamsungBrowser\//i],
  ['Opera', /\bOPR\/|\bOPT\/|\bOPiOS\/|\bOpera\b/i],
  ['Edge', /\bEdg(e|A|iOS)?\//i],
  ['Firefox', /\bFirefox\/|\bFxiOS\//i],
  ['Chrome', /\bChrome\/|\bCriOS\/|\bChromium\//i],
  ['Safari', /\bVersion\/[\d.]+.*\bSafari\/|\bMobile\/\w+.*\bSafari\//i],
];

/** Checked in this order: iOS before macOS (iPad), Android before Linux, Chrome OS → Other. */
const SYSTEMS: readonly (readonly [name: string, token: RegExp])[] = [
  ['Windows', /\bWindows\b/i],
  ['iOS', /\biPhone\b|\biPad\b|\biPod\b/i],
  ['Android', /\bAndroid\b/i],
  ['Other', /\bCrOS\b/i],
  ['macOS', /\bMacintosh\b|\bMac OS X\b/i],
  ['Linux', /\bLinux\b|\bX11\b/i],
];

export const OTHER_BROWSER = 'Other browser';
export const OTHER_SYSTEM = 'Other';

function firstMatch(
  userAgent: string,
  table: readonly (readonly [string, RegExp])[],
  fallback: string,
): string {
  return table.find(([, token]) => token.test(userAgent))?.[0] ?? fallback;
}

/** The browser of a user agent (`Other browser` when unknown). */
export function browserOf(userAgent: string): string {
  return firstMatch(userAgent, BROWSERS, OTHER_BROWSER);
}

/** The operating system of a user agent (`Other` when unknown). */
export function systemOf(userAgent: string): string {
  return firstMatch(userAgent, SYSTEMS, OTHER_SYSTEM);
}

/**
 * Tablet: an iPad, an Android device without "Mobile" (Android's own rule for tablets) or a UA
 * that says "Tablet". Mobile: "Mobi" (Mobile, Mobi), iPhone / iPod, or Android with "Mobile".
 * Everything else: desktop (an iPad in desktop mode reports macOS and counts as desktop).
 */
export function deviceTypeOf(userAgent: string): DeviceType {
  if (/\biPad\b|\bTablet\b/i.test(userAgent)) return 'tablet';
  if (/\bAndroid\b/i.test(userAgent) && !/\bMobile\b/i.test(userAgent)) return 'tablet';
  if (/Mobi|\biPhone\b|\biPod\b/i.test(userAgent)) return 'mobile';
  return 'desktop';
}

/** "Chrome on Windows · desktop"; null when the request sent no user agent (or a blank one). */
export function describeDevice(userAgent: string | null | undefined): string | null {
  if (userAgent === null || userAgent === undefined) return null;
  const text = userAgent.trim();
  if (text === '') return null;
  return `${browserOf(text)} on ${systemOf(text)} · ${deviceTypeOf(text)}`;
}
