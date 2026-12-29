/** "Hide" of the Getting started card, remembered per company in this browser. */
const key = (companyId: string) => `small-erp:getting-started-hidden:${companyId}`;

export function isGettingStartedHidden(companyId: string): boolean {
  try {
    return window.localStorage.getItem(key(companyId)) === '1';
  } catch {
    return false;
  }
}

export function hideGettingStarted(companyId: string): void {
  try {
    window.localStorage.setItem(key(companyId), '1');
  } catch {
    // Blocked storage: the card stays hidden until the dashboard is opened again.
  }
}
