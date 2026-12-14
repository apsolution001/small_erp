import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  applyTheme,
  DARK_MEDIA_QUERY,
  readStoredTheme,
  resolveTheme,
  storeTheme,
  watchStoredTheme,
  watchSystemDark,
  type Theme,
} from './theme';
import { ThemeContext, type ThemeState } from './theme-context';

/** `localStorage`, or null where reading it throws (blocked storage). */
function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Holds the Light / Dark / System choice and keeps `<html>` in step with it, with the OS setting
 * (System) and with other tabs. The first paint is already right: index.html applies the saved
 * choice before React starts.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(() => readStoredTheme(browserStorage()));
  const [systemDark, setSystemDark] = useState(() => window.matchMedia(DARK_MEDIA_QUERY).matches);
  const resolvedTheme = resolveTheme(theme, systemDark);

  useEffect(() => watchSystemDark(window.matchMedia(DARK_MEDIA_QUERY), setSystemDark), []);
  useEffect(() => watchStoredTheme(window, setThemeState), []);
  useEffect(() => {
    applyTheme(document.documentElement, resolvedTheme);
  }, [resolvedTheme]);

  const setTheme = useCallback((next: Theme) => {
    storeTheme(browserStorage(), next);
    setThemeState(next);
  }, []);
  const value = useMemo<ThemeState>(
    () => ({ theme, resolvedTheme, setTheme }),
    [theme, resolvedTheme, setTheme],
  );

  return <ThemeContext value={value}>{children}</ThemeContext>;
}
