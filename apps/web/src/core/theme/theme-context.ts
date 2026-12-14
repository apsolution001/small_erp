import { createContext, use } from 'react';
import type { ResolvedTheme, Theme } from './theme';

export interface ThemeState {
  /** The user's choice. */
  theme: Theme;
  /** What is shown now (System resolved through the OS setting). */
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: Theme) => void;
}

export const ThemeContext = createContext<ThemeState | null>(null);

export function useTheme(): ThemeState {
  const state = use(ThemeContext);
  if (state === null) throw new Error('useTheme() is only available inside <ThemeProvider>.');
  return state;
}
