/**
 * The small furniture business of the home page: what each button does to stock and money, the way
 * SAKH does it. Pure; `ledger-demo.ts` puts it on the page.
 */
export type DemoAction = 'buy' | 'make' | 'sell' | 'collect';

export interface DemoEntry {
  readonly document: string;
  readonly text: string;
  readonly changes: readonly { readonly text: string; readonly up: boolean }[];
}

export interface DemoState {
  readonly wood: number;
  readonly chairs: number;
  /** Rupees customers still have to pay. */
  readonly owed: number;
  readonly received: number;
  /** Newest first. */
  readonly entries: readonly DemoEntry[];
  /** How many documents of each prefix exist: the next running number. */
  readonly numbers: Readonly<Record<string, number>>;
  /** Why the last button did nothing. */
  readonly refusal: string | null;
}

export const BUY_WOOD = 100;
export const MAKE_CHAIRS = 10;
export const WOOD_PER_CHAIR = 4;
export const SELL_CHAIRS = 5;
const CHAIR_PRICE = 1200;
const GST_RATE = 18;
/** Older entries drop off the page. */
const KEPT_ENTRIES = 4;

const money = (rupees: number) => `₹${rupees.toLocaleString('en-IN')}`;

type Totals = Pick<DemoState, 'wood' | 'chairs' | 'owed' | 'received'>;

/** Writes the entry with the next number of its prefix: `INV-1226-0000`. */
function post(
  state: DemoState,
  period: string,
  prefix: string,
  entry: Omit<DemoEntry, 'document'>,
  totals: Partial<Totals>,
): DemoState {
  const number = state.numbers[prefix] ?? 0;
  const document = `${prefix}-${period}-${String(number).padStart(4, '0')}`;
  return {
    ...state,
    ...totals,
    entries: [{ document, ...entry }, ...state.entries].slice(0, KEPT_ENTRIES),
    numbers: { ...state.numbers, [prefix]: number + 1 },
    refusal: null,
  };
}

const refuse = (state: DemoState, refusal: string): DemoState => ({ ...state, refusal });

/** `period` is the MMYY of the document numbers. */
export function act(state: DemoState, action: DemoAction, period: string): DemoState {
  switch (action) {
    case 'buy':
      return post(
        state,
        period,
        'GRN',
        { text: 'Wood received', changes: [{ text: `Wood +${String(BUY_WOOD)}`, up: true }] },
        { wood: state.wood + BUY_WOOD },
      );
    case 'make': {
      const used = MAKE_CHAIRS * WOOD_PER_CHAIR;
      if (state.wood < used) {
        return refuse(
          state,
          `Only ${String(state.wood)} wood left, and this needs ${String(used)}. SAKH never lets stock go below zero. Buy wood first.`,
        );
      }
      return post(
        state,
        period,
        'PRD',
        {
          text: `${String(MAKE_CHAIRS)} chairs made`,
          changes: [
            { text: `Wood −${String(used)}`, up: false },
            { text: `Chairs +${String(MAKE_CHAIRS)}`, up: true },
          ],
        },
        { wood: state.wood - used, chairs: state.chairs + MAKE_CHAIRS },
      );
    }
    case 'sell': {
      if (state.chairs < SELL_CHAIRS) {
        return refuse(
          state,
          `Only ${String(state.chairs)} chairs in stock, and this order needs ${String(SELL_CHAIRS)}. Make chairs first.`,
        );
      }
      const amount = (SELL_CHAIRS * CHAIR_PRICE * (100 + GST_RATE)) / 100;
      return post(
        state,
        period,
        'INV',
        {
          text: `${String(SELL_CHAIRS)} chairs sold, ${String(GST_RATE)}% GST added`,
          changes: [
            { text: `Chairs −${String(SELL_CHAIRS)}`, up: false },
            { text: `To collect +${money(amount)}`, up: true },
          ],
        },
        { chairs: state.chairs - SELL_CHAIRS, owed: state.owed + amount },
      );
    }
    case 'collect': {
      if (state.owed === 0) return refuse(state, 'Nobody owes you money right now. Sell first.');
      return post(
        state,
        period,
        'RCP',
        {
          text: 'Payment received',
          changes: [
            { text: `To collect −${money(state.owed)}`, up: false },
            { text: `Received +${money(state.owed)}`, up: true },
          ],
        },
        { owed: 0, received: state.received + state.owed },
      );
    }
  }
}

/** The button to try next. */
export function nextAction(state: DemoState): DemoAction {
  if (state.owed > 0) return 'collect';
  if (state.chairs >= SELL_CHAIRS) return 'sell';
  return state.wood >= MAKE_CHAIRS * WOOD_PER_CHAIR ? 'make' : 'buy';
}

/** The page opens with one purchase already in the book. */
export function firstState(period: string): DemoState {
  const empty: DemoState = {
    wood: 0,
    chairs: 0,
    owed: 0,
    received: 0,
    entries: [],
    numbers: {},
    refusal: null,
  };
  return act(empty, 'buy', period);
}

/** MMYY of a date. */
export function periodOf(date: Date): string {
  return `${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getFullYear()).slice(2)}`;
}

export const showMoney = money;
