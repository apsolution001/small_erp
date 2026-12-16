/**
 * The login audit's user-agent parser: one line "<browser> on <system> · <device type>". Real user
 * agents of the browsers that build their name into a Chrome / Safari string (Edge, Opera, Samsung
 * Internet, Chrome on iOS), iPad vs iPhone, Android with and without "Mobile", and anything else.
 */
import { describe, expect, it } from 'vitest';
import { browserOf, describeDevice, deviceTypeOf, systemOf } from './device.js';

const UA = {
  chromeWindows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  edgeWindows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.70',
  edgeAndroid:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 EdgA/131.0.2903.87',
  operaWindows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/116.0.0.0',
  samsungInternet:
    'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36',
  firefoxWindows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
  firefoxAndroidMobile: 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0',
  firefoxAndroidTablet: 'Mozilla/5.0 (Android 14; Tablet; rv:133.0) Gecko/133.0 Firefox/133.0',
  safariMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  safariIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  chromeIos:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  safariIpad:
    'Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  chromeAndroidPhone:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  chromeAndroidTablet:
    'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  chromeLinux:
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  chromeOs:
    'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  curl: 'curl/8.5.0',
} as const;

describe('describeDevice', () => {
  it.each([
    ['Chrome on Windows', UA.chromeWindows, 'Chrome on Windows · desktop'],
    ['Edge (Edg/, not Chrome)', UA.edgeWindows, 'Edge on Windows · desktop'],
    ['Edge on Android (EdgA/)', UA.edgeAndroid, 'Edge on Android · mobile'],
    ['Opera (OPR/, not Chrome)', UA.operaWindows, 'Opera on Windows · desktop'],
    ['Samsung Internet (not Chrome)', UA.samsungInternet, 'Samsung Internet on Android · mobile'],
    ['Firefox desktop', UA.firefoxWindows, 'Firefox on Windows · desktop'],
    ['Firefox on an Android phone', UA.firefoxAndroidMobile, 'Firefox on Android · mobile'],
    ['Firefox on an Android tablet', UA.firefoxAndroidTablet, 'Firefox on Android · tablet'],
    ['Safari on macOS', UA.safariMac, 'Safari on macOS · desktop'],
    ['Safari on an iPhone', UA.safariIphone, 'Safari on iOS · mobile'],
    ['Chrome on iOS (CriOS, not Safari)', UA.chromeIos, 'Chrome on iOS · mobile'],
    ['iPad (iOS tablet, not macOS)', UA.safariIpad, 'Safari on iOS · tablet'],
    ['Android with "Mobile" = phone', UA.chromeAndroidPhone, 'Chrome on Android · mobile'],
    ['Android without "Mobile" = tablet', UA.chromeAndroidTablet, 'Chrome on Android · tablet'],
    ['Linux X11 (not Android)', UA.chromeLinux, 'Chrome on Linux · desktop'],
    ['Chrome OS → Other', UA.chromeOs, 'Chrome on Other · desktop'],
    ['curl → nothing recognised', UA.curl, 'Other browser on Other · desktop'],
  ])('%s', (_case, userAgent, expected) => {
    expect(describeDevice(userAgent)).toBe(expected);
  });

  it('is null without a user agent or with a blank one', () => {
    expect(describeDevice(null)).toBeNull();
    expect(describeDevice(undefined)).toBeNull();
    expect(describeDevice('')).toBeNull();
    expect(describeDevice('   ')).toBeNull();
    expect(describeDevice('\t\n')).toBeNull();
  });

  it('ignores spaces around the user agent', () => {
    expect(describeDevice(`  ${UA.chromeWindows}  `)).toBe('Chrome on Windows · desktop');
  });
});

describe('the parts of a user agent', () => {
  it('browserOf resolves the overlaps in order', () => {
    expect(browserOf(UA.edgeWindows)).toBe('Edge');
    expect(browserOf(UA.operaWindows)).toBe('Opera');
    expect(browserOf(UA.samsungInternet)).toBe('Samsung Internet');
    expect(browserOf(UA.chromeIos)).toBe('Chrome');
    expect(browserOf(UA.safariIphone)).toBe('Safari');
    expect(browserOf(UA.curl)).toBe('Other browser');
  });

  it('systemOf puts iOS before macOS and Android before Linux', () => {
    expect(systemOf(UA.safariIpad)).toBe('iOS');
    expect(systemOf(UA.safariMac)).toBe('macOS');
    expect(systemOf(UA.chromeAndroidPhone)).toBe('Android');
    expect(systemOf(UA.chromeLinux)).toBe('Linux');
    expect(systemOf(UA.chromeOs)).toBe('Other');
    expect(systemOf(UA.curl)).toBe('Other');
  });

  it('deviceTypeOf: iPad and Android without "Mobile" are tablets', () => {
    expect(deviceTypeOf(UA.safariIpad)).toBe('tablet');
    expect(deviceTypeOf(UA.chromeAndroidTablet)).toBe('tablet');
    expect(deviceTypeOf(UA.firefoxAndroidTablet)).toBe('tablet');
    expect(deviceTypeOf(UA.safariIphone)).toBe('mobile');
    expect(deviceTypeOf(UA.chromeAndroidPhone)).toBe('mobile');
    expect(deviceTypeOf(UA.chromeWindows)).toBe('desktop');
    expect(deviceTypeOf(UA.curl)).toBe('desktop');
  });
});
