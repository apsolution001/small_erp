/**
 * Theme rules: saved per browser (System by default), System follows the OS, the choice is applied
 * to `<html>`, and index.html's inline script (run before the first paint) gives the same answer.
 */
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyTheme,
  readStoredTheme,
  resolveTheme,
  storeTheme,
  THEME_STORAGE_KEY,
  THEMES,
  watchStoredTheme,
  watchSystemDark,
  type DarkMediaQuery,
  type ResolvedTheme,
  type StorageEventTarget,
  type Theme,
} from './theme';
import { useTheme } from './theme-context';
import { ThemeProvider } from './ThemeProvider';
import indexHtml from '../../../index.html?raw';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

const throwingStorage = {
  getItem: (): string | null => {
    throw new Error('blocked');
  },
  setItem: () => {
    throw new Error('blocked');
  },
};

function fakeRoot() {
  const classes = new Set<string>();
  return {
    classes,
    classList: {
      toggle: (token: string, force: boolean) => {
        if (force) classes.add(token);
        else classes.delete(token);
      },
    },
    style: { colorScheme: '' },
  };
}

function fakeMedia(matches: boolean) {
  const listeners = new Set<(event: { matches: boolean }) => void>();
  const media: DarkMediaQuery & { emit: (dark: boolean) => void; count: () => number } = {
    matches,
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
    emit: (dark) => {
      for (const listener of listeners) listener({ matches: dark });
    },
    count: () => listeners.size,
  };
  return media;
}

describe('saved choice', () => {
  it('defaults to System when nothing, something unknown, or blocked storage', () => {
    expect(readStoredTheme(memoryStorage())).toBe('system');
    expect(readStoredTheme(memoryStorage({ [THEME_STORAGE_KEY]: 'purple' }))).toBe('system');
    expect(readStoredTheme(throwingStorage)).toBe('system');
    expect(readStoredTheme(null)).toBe('system');
  });

  it('keeps each choice per browser', () => {
    for (const theme of THEMES) {
      const storage = memoryStorage();
      storeTheme(storage, theme);
      expect(storage.getItem(THEME_STORAGE_KEY)).toBe(theme);
      expect(readStoredTheme(storage)).toBe(theme);
    }
  });

  it('does not fail when storage is blocked', () => {
    expect(() => {
      storeTheme(throwingStorage, 'dark');
    }).not.toThrow();
  });
});

describe('resolving and applying', () => {
  it('System follows the OS; Light and Dark ignore it', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });

  it('sets the dark class and color-scheme on <html>, and removes them again', () => {
    const root = fakeRoot();
    applyTheme(root, 'dark');
    expect(root.classes.has('dark')).toBe(true);
    expect(root.style.colorScheme).toBe('dark');
    applyTheme(root, 'light');
    expect(root.classes.has('dark')).toBe(false);
    expect(root.style.colorScheme).toBe('light');
  });

  it('follows OS changes until unsubscribed', () => {
    const media = fakeMedia(false);
    const seen: boolean[] = [];
    const stop = watchSystemDark(media, (dark) => seen.push(dark));
    media.emit(true);
    media.emit(false);
    stop();
    media.emit(true);
    expect(seen).toEqual([true, false]);
    expect(media.count()).toBe(0);
  });

  it('picks up a choice made in another tab, only for the theme key', () => {
    const listeners = new Set<(event: { key: string | null; newValue: string | null }) => void>();
    const target: StorageEventTarget = {
      addEventListener: (_type, listener) => listeners.add(listener),
      removeEventListener: (_type, listener) => listeners.delete(listener),
    };
    const seen: Theme[] = [];
    const stop = watchStoredTheme(target, (theme) => seen.push(theme));
    for (const listener of listeners) {
      listener({ key: 'other', newValue: 'dark' });
      listener({ key: THEME_STORAGE_KEY, newValue: 'dark' });
      listener({ key: THEME_STORAGE_KEY, newValue: null });
    }
    stop();
    expect(seen).toEqual(['dark', 'system']);
    expect(listeners.size).toBe(0);
  });
});

/** Runs index.html's inline theme script against a fake browser; returns what it applied. */
function runIndexHtmlScript(saved: string | null, systemDark: boolean) {
  const script = /<script>([\s\S]*?)<\/script>/.exec(indexHtml)?.[1];
  if (script === undefined) throw new Error('index.html has no inline theme script');
  const root = fakeRoot();
  // Runs our own index.html script (trusted, from the repo) against the fakes above.
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const run = new Function('localStorage', 'window', 'document', script) as (
    ...args: unknown[]
  ) => void;
  run(
    memoryStorage(saved === null ? {} : { [THEME_STORAGE_KEY]: saved }),
    { matchMedia: () => ({ matches: systemDark }) },
    { documentElement: root },
  );
  return root;
}

describe('index.html (before the first paint)', () => {
  const cases: [string | null, boolean, ResolvedTheme][] = [
    [null, false, 'light'],
    [null, true, 'dark'],
    ['system', true, 'dark'],
    ['light', true, 'light'],
    ['dark', false, 'dark'],
    ['purple', true, 'dark'],
  ];
  it.each(cases)('saved %s, OS dark %s → %s, same as the app', (saved, systemDark, expected) => {
    const root = runIndexHtmlScript(saved, systemDark);
    expect(root.classes.has('dark')).toBe(expected === 'dark');
    expect(root.style.colorScheme).toBe(expected);
    expect(
      resolveTheme(
        readStoredTheme(memoryStorage(saved ? { [THEME_STORAGE_KEY]: saved } : {})),
        systemDark,
      ),
    ).toBe(expected);
  });
});

describe('ThemeProvider', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function Probe() {
    const { theme, resolvedTheme } = useTheme();
    return <span>{`${theme}/${resolvedTheme}`}</span>;
  }

  function renderWith(saved: Record<string, string>, systemDark: boolean): string {
    vi.stubGlobal('window', {
      localStorage: memoryStorage(saved),
      matchMedia: () => fakeMedia(systemDark),
    });
    return renderToString(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
  }

  it('starts from the saved choice', () => {
    expect(renderWith({ [THEME_STORAGE_KEY]: 'dark' }, false)).toContain('dark/dark');
  });

  it('starts on System, resolved through the OS', () => {
    expect(renderWith({}, true)).toContain('system/dark');
    expect(renderWith({}, false)).toContain('system/light');
  });

  it('useTheme outside the provider is a programming error', () => {
    expect(() => renderToString(<Probe />)).toThrow(/ThemeProvider/);
  });
});
