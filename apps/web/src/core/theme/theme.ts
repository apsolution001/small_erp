/**
 * Light / Dark / System theme: the rules, kept free of React so they can be tested.
 *
 * - The choice is saved per browser (localStorage); System is the default and follows the OS.
 * - Dark = the `dark` class on `<html>` (shadcn `.dark` colours in index.css) plus `color-scheme`,
 *   so native controls and scrollbars match.
 * - `index.html` runs the same rule inline before the first paint (no white flash); it reads the
 *   same storage key, so keep the two in step (`theme.test.ts` checks the key).
 */
export const THEMES = ['light', 'dark', 'system'] as const;
export type Theme = (typeof THEMES)[number];
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'small-erp-theme';
export const DEFAULT_THEME: Theme = 'system';
export const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)';

export function isTheme(value: unknown): value is Theme {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value);
}

/** The saved choice, or System when nothing (or something unknown) is saved or storage is blocked. */
export function readStoredTheme(storage: Pick<Storage, 'getItem'> | null): Theme {
  try {
    const value = storage?.getItem(THEME_STORAGE_KEY);
    return isTheme(value) ? value : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

/** Saves the choice; a blocked storage (private mode) keeps it for this page only. */
export function storeTheme(storage: Pick<Storage, 'setItem'> | null, theme: Theme): void {
  try {
    storage?.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Nothing to do: the theme still applies until the page is reloaded.
  }
}

export function resolveTheme(theme: Theme, systemDark: boolean): ResolvedTheme {
  if (theme === 'system') return systemDark ? 'dark' : 'light';
  return theme;
}

export interface ThemeRoot {
  classList: { toggle: (token: string, force: boolean) => unknown };
  style: { colorScheme: string };
}

export function applyTheme(root: ThemeRoot, resolved: ResolvedTheme): void {
  root.classList.toggle('dark', resolved === 'dark');
  root.style.colorScheme = resolved;
}

export interface DarkMediaQuery {
  matches: boolean;
  addEventListener: (type: 'change', listener: (event: { matches: boolean }) => void) => void;
  removeEventListener: (type: 'change', listener: (event: { matches: boolean }) => void) => void;
}

/** Calls `onChange(isDark)` whenever the OS switches between light and dark. Returns the unsubscribe. */
export function watchSystemDark(
  media: DarkMediaQuery,
  onChange: (dark: boolean) => void,
): () => void {
  const listener = (event: { matches: boolean }) => {
    onChange(event.matches);
  };
  media.addEventListener('change', listener);
  return () => {
    media.removeEventListener('change', listener);
  };
}

export interface StorageEventTarget {
  addEventListener: (type: 'storage', listener: (event: StorageEventLike) => void) => void;
  removeEventListener: (type: 'storage', listener: (event: StorageEventLike) => void) => void;
}

interface StorageEventLike {
  key: string | null;
  newValue: string | null;
}

/** Calls `onChange` when another tab of this browser picks a theme. Returns the unsubscribe. */
export function watchStoredTheme(
  target: StorageEventTarget,
  onChange: (theme: Theme) => void,
): () => void {
  const listener = (event: StorageEventLike) => {
    if (event.key !== THEME_STORAGE_KEY) return;
    onChange(isTheme(event.newValue) ? event.newValue : DEFAULT_THEME);
  };
  target.addEventListener('storage', listener);
  return () => {
    target.removeEventListener('storage', listener);
  };
}
