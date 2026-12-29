/**
 * Stand-ins for the controls a test has to act on (the mini DOM dispatches no events): inputs,
 * buttons, dropdowns, the form and the confirm dialog keep the props the page gave them. Use each
 * factory in the test file's own `vi.mock`, and `installBrowser` for `window` and storage.
 * Test-only: imported by `*.test.tsx` files, never by the app.
 */
import { createElement, isValidElement, cloneElement, createContext, use } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { vi } from 'vitest';
import type { SubmittableForm } from '@/core/forms/submit-form';
import { submitForm } from '@/core/forms/submit-form';
import { MiniDocument } from './mini-dom-test-utils';

interface ControlProps {
  name?: string;
  value?: unknown;
  disabled?: boolean;
  children?: ReactNode;
  autoFocus?: boolean;
  asChild?: boolean;
  onClick?: (event: { preventDefault: () => void }) => void;
  onChange?: (event: unknown) => void;
  [key: string]: unknown;
}

export const seen = {
  inputs: new Map<string, ControlProps>(),
  buttons: new Map<string, ControlProps>(),
  selects: new Map<string, ControlProps>(),
  form: undefined as SubmittableForm | undefined,
};

export function resetSeen(): void {
  seen.inputs.clear();
  seen.buttons.clear();
  seen.selects.clear();
  seen.form = undefined;
}

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map((child) => textOf(child as ReactNode)).join('');
  return '';
}

type Loader = () => Promise<unknown>;

export async function mockInput(importOriginal: Loader) {
  const actual = (await importOriginal()) as { Input: (props: object) => ReactNode };
  return {
    Input: (props: ControlProps) => {
      seen.inputs.set(props.name ?? '', props);
      // The mini DOM cannot focus.
      return createElement(actual.Input, { ...props, autoFocus: false } as object);
    },
  };
}

export function mockTextarea() {
  return {
    Textarea: (props: ControlProps) => {
      seen.inputs.set(props.name ?? '', props);
      return createElement('div', { 'data-name': props.name });
    },
  };
}

export async function mockButton(importOriginal: Loader) {
  const actual = (await importOriginal()) as { Button: (props: object) => ReactNode };
  return {
    ...actual,
    Button: (props: ControlProps) => {
      if (props.asChild !== true) seen.buttons.set(textOf(props.children), props);
      return createElement(actual.Button, props);
    },
  };
}

export function mockSelect() {
  return {
    SearchableSelect: (props: ControlProps) => {
      seen.selects.set(props.name ?? '', props);
      return createElement('div', { 'data-name': props.name });
    },
  };
}

export async function mockFormElement(importOriginal: Loader) {
  const actual = (await importOriginal()) as { FormElement: (props: object) => ReactNode };
  const { useFormContext } = await import('@/core/forms/form-context');
  return {
    FormElement: (props: { children: ReactNode }) => {
      seen.form = useFormContext();
      return createElement(actual.FormElement, props);
    },
  };
}

/** A confirm dialog without Radix: the content is in the page only while it is open. */
export function mockAlertDialog() {
  const Dialog = createContext<{ open: boolean; change: (open: boolean) => void }>({
    open: false,
    change: () => undefined,
  });
  const pass = ({ children }: { children?: ReactNode }) => createElement('div', null, children);
  const button = (props: ControlProps) => {
    seen.buttons.set(`dialog:${textOf(props.children)}`, props);
    return createElement('button', { type: 'button' }, props.children);
  };
  return {
    AlertDialog: (props: {
      open: boolean;
      onOpenChange: (open: boolean) => void;
      children: ReactNode;
    }) =>
      createElement(
        Dialog,
        { value: { open: props.open, change: props.onOpenChange } },
        props.children,
      ),
    AlertDialogTrigger: ({ children }: { children: ReactNode }) => {
      const dialog = use(Dialog);
      if (!isValidElement(children)) return null;
      return cloneElement(children as ReactElement<ControlProps>, {
        onClick: () => {
          dialog.change(true);
        },
      });
    },
    AlertDialogContent: ({ children }: { children: ReactNode }) =>
      use(Dialog).open ? createElement('div', null, children) : null,
    AlertDialogHeader: pass,
    AlertDialogTitle: pass,
    AlertDialogDescription: pass,
    AlertDialogFooter: pass,
    AlertDialogCancel: button,
    AlertDialogAction: button,
  };
}

function need<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`The page has no ${what}.`);
  return value;
}

export function typeInto(name: string, value: string): void {
  need(seen.inputs.get(name), `input "${name}"`).onChange?.({ target: { value } });
}

export function inputValue(name: string): unknown {
  return need(seen.inputs.get(name), `input "${name}"`).value;
}

export function choose(name: string, value: string): void {
  const select = need(seen.selects.get(name), `dropdown "${name}"`);
  (select.onChange as unknown as (next: string) => void)(value);
}

export function click(label: string): void {
  const button = need(seen.buttons.get(label), `button "${label}"`);
  need(button.onClick, `click handler on "${label}"`)({ preventDefault: () => undefined });
}

export function submit(): Promise<void> {
  return submitForm(need(seen.form, 'form'));
}

export function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => {
      items.clear();
    },
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => {
      items.delete(key);
    },
    setItem: (key, value) => {
      items.set(key, value);
    },
  };
}

/**
 * A `window` with storage and timers, left in place for the whole file (React may still read it
 * after a test). Call it in `beforeEach` for empty storage.
 */
export function installBrowser() {
  const base = new MiniDocument().defaultView;
  const window = {
    ...base,
    sessionStorage: memoryStorage(),
    localStorage: memoryStorage(),
    // Looked up at call time, so fake timers apply.
    setTimeout: (run: () => void, ms?: number) => setTimeout(run, ms),
    clearTimeout: (id: number) => {
      clearTimeout(id);
    },
    setInterval: (run: () => void, ms?: number) => setInterval(run, ms),
    clearInterval: (id: number) => {
      clearInterval(id);
    },
  };
  Object.assign(globalThis, {
    window,
    getComputedStyle: base.getComputedStyle,
    ResizeObserver: base.ResizeObserver,
  });
  return window;
}

// Node's own, never faked (see FAKED_TIMERS). The app's types don't name it.
const { setImmediate: nextTurn } = globalThis as unknown as {
  setImmediate: (run: () => void) => void;
};

/** Lets React render and the queries answer while the timers are fake. */
export async function settle(): Promise<void> {
  for (let turn = 0; turn < 8; turn += 1) {
    await vi.advanceTimersByTimeAsync(0);
    await new Promise<void>((resolve) => {
      nextTurn(resolve);
    });
  }
}

/** Moves the fake clock on in small steps, so each answer can plan the next timer. */
export async function advance(ms: number): Promise<void> {
  for (let done = 0; done < ms; done += 500) {
    await vi.advanceTimersByTimeAsync(Math.min(500, ms - done));
    await settle();
  }
}

export const FAKED_TIMERS = {
  toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
} satisfies Parameters<typeof vi.useFakeTimers>[0];
