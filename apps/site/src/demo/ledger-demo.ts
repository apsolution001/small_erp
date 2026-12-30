/** Puts the furniture business of `business.ts` on the page (`components/LedgerDemo.astro`). */
import {
  act,
  firstState,
  nextAction,
  periodOf,
  showMoney,
  type DemoAction,
  type DemoEntry,
  type DemoState,
} from './business';

const ACTIONS: readonly DemoAction[] = ['buy', 'make', 'sell', 'collect'];

function element(tag: string, className: string, text = ''): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

/** One line of the book; the same markup as the first line in `LedgerDemo.astro`. */
function entryRow(entry: DemoEntry): HTMLElement {
  const row = element('li', 'ledger-row');
  const what = element('div', 'ledger-what');
  what.append(
    element('span', 'ledger-text', entry.text),
    element('span', 'ledger-number', entry.document),
  );
  const changes = element('div', 'ledger-changes');
  for (const change of entry.changes) {
    changes.append(element('span', change.up ? 'ledger-up' : 'ledger-down', change.text));
  }
  row.append(what, changes);
  return row;
}

export function startLedgerDemo(root: HTMLElement): void {
  const period = periodOf(new Date());
  let state = firstState(period);
  const list = root.querySelector('[data-entries]');
  const note = root.querySelector('[data-note]');
  const hint = note?.textContent ?? '';

  const show = (before: DemoState | null) => {
    const totals = {
      wood: String(state.wood),
      chairs: String(state.chairs),
      owed: showMoney(state.owed),
      received: showMoney(state.received),
    };
    for (const [name, value] of Object.entries(totals)) {
      const total = root.querySelector<HTMLElement>(`[data-total="${name}"]`);
      if (total === null || total.textContent === value) continue;
      total.textContent = value;
      if (before !== null) {
        total.getAnimations().forEach((animation) => {
          animation.cancel();
        });
        total.animate([{ backgroundColor: '#f7d9da' }, { backgroundColor: 'transparent' }], 900);
      }
    }
    const next = nextAction(state);
    for (const action of ACTIONS) {
      root
        .querySelector(`[data-action="${action}"]`)
        ?.classList.toggle('demo-button-next', action === next);
    }
    if (note !== null) note.textContent = state.refusal ?? hint;
    note?.classList.toggle('demo-note-refusal', state.refusal !== null);
    if (list !== null && before?.entries !== state.entries) {
      list.replaceChildren(...state.entries.map(entryRow));
      if (before !== null) list.firstElementChild?.classList.add('ledger-row-new');
    }
  };

  for (const action of ACTIONS) {
    root.querySelector(`[data-action="${action}"]`)?.addEventListener('click', () => {
      const before = state;
      state = act(state, action, period);
      show(before);
    });
  }
  show(null);
}
