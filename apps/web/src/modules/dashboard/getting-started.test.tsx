/**
 * The "Getting started" card: what is done, the links of the open steps by permission, hiding it
 * per company, and nothing at all when done or when the progress cannot be read.
 */
import { SETUP_STEP_KEYS, type PermissionKey, type SetupProgress } from '@erp/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  callsTo,
  refusal,
  renderClient,
  serveApi,
  unmountPages,
  type ApiHandler,
} from '@/components/document/client-render-test-utils';
import {
  click,
  installBrowser,
  memoryStorage,
  resetSeen,
} from '@/components/document/control-test-utils';
import { testSession } from '@/components/document/document-screen-test-utils';
import { GettingStartedCard } from './components/GettingStartedCard';
import { setupLinks } from './setup-step-links';

vi.mock('@/components/ui/button', async (original) =>
  (await import('@/components/document/control-test-utils')).mockButton(original),
);

const GET = 'GET /settings/setup-progress';
const CHOOSE_PLAN = '/settings/subscription/choose-plan';

function progress(done: string[] = [], seatsFull = false): SetupProgress {
  const steps = Object.fromEntries(SETUP_STEP_KEYS.map((key) => [key, done.includes(key)]));
  return { steps: steps as SetupProgress['steps'], seatsFull };
}

let browser: ReturnType<typeof installBrowser>;
beforeEach(() => {
  browser = installBrowser();
  resetSeen();
});
afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

function open(
  answer: ApiHandler,
  options: { permissions?: PermissionKey[]; admin?: boolean; companyId?: string } = {},
) {
  const calls = serveApi({ [GET]: answer });
  const base = testSession(options.permissions ?? [], options.admin ?? true);
  const session = {
    ...base,
    company: { ...base.company, id: options.companyId ?? base.company.id },
  };
  const page = renderClient('/', session, [{ path: '/', element: <GettingStartedCard /> }]);
  return { page, calls };
}

async function shown(page: ReturnType<typeof open>['page']) {
  await vi.waitFor(() => {
    expect(page.text()).toContain('Getting started');
  });
}

/** Waits until the answer is in the cache, then one more turn for the render. */
async function answered(page: ReturnType<typeof open>['page']) {
  await vi.waitFor(() => {
    const state = page.client.getQueryState(['dashboard', 'setup-progress']);
    expect(state?.status === 'success' || state?.status === 'error').toBe(true);
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('positive cases', () => {
  it('counts the done steps and links only the open ones', async () => {
    const { page } = open(() => progress(['warehouse', 'item']));
    await shown(page);
    expect(page.text()).toContain('2 of 7 done');
    expect(page.linkHref('Add warehouse')).toBeNull();
    expect(page.linkHref('Add product')).toBeNull();
    expect(page.linkHref('Enter stock')).toBe('/inventory/opening-stock/new');
    expect(page.linkHref('New sales order')).toBe('/sales/orders/new');
    expect(page.linkHref('Add user')).toBe('/settings/users/new');
  });

  it('offers a plan instead of a new user when every seat is used', async () => {
    const { page } = open(() => progress([], true));
    await shown(page);
    expect(page.text()).toContain('Your plan has 1 user.');
    expect(page.linkHref('Choose a plan')).toBe(CHOOSE_PLAN);
    expect(page.linkHref('Add user')).toBeNull();
  });

  it('can be hidden, and stays hidden for that company', async () => {
    const first = open(() => progress());
    await shown(first.page);
    click('Hide');
    await vi.waitFor(() => {
      expect(first.page.text()).toBe('');
    });
    unmountPages();

    const again = open(() => progress());
    await answered(again.page);
    expect(again.page.text()).toBe('');
  });
});

describe('negative cases', () => {
  it('shows nothing when the progress cannot be loaded', async () => {
    const { page } = open(() => refusal(500, 'internal_error', 'Broken.'));
    await answered(page);
    expect(page.text()).toBe('');
  });

  it('asks for nothing and shows nothing without masters.company.view', async () => {
    const { page, calls } = open(() => progress(), { admin: false });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(page.text()).toBe('');
    expect(callsTo(calls, GET)).toHaveLength(0);
  });

  it('leaves out the links the user has no permission for', async () => {
    const { page } = open(() => progress(), {
      admin: false,
      permissions: ['masters.company.view'],
    });
    await shown(page);
    expect(page.elements('a')).toHaveLength(0);
  });

  it('shows no plan button to a user who cannot edit company settings', async () => {
    const { page } = open(() => progress([], true), {
      admin: false,
      permissions: ['masters.company.view'],
    });
    await shown(page);
    expect(page.linkHref('Choose a plan')).toBeNull();
  });
});

describe('edge cases', () => {
  it('disappears when all seven steps are done', async () => {
    const { page } = open(() => progress([...SETUP_STEP_KEYS]));
    await answered(page);
    expect(page.text()).toBe('');
  });

  it('is still shown to another company after one hid it', async () => {
    browser.localStorage.setItem('small-erp:getting-started-hidden:other-company', '1');
    const { page } = open(() => progress());
    await shown(page);
  });

  it('still hides for this visit when the storage is blocked', async () => {
    const storage = memoryStorage();
    const blocked = () => {
      throw new Error('SecurityError');
    };
    storage.getItem = blocked;
    storage.setItem = blocked;
    browser.localStorage = storage;
    const { page } = open(() => progress());
    await shown(page);
    click('Hide');
    await vi.waitFor(() => {
      expect(page.text()).toBe('');
    });
  });

  it('gives the import link only with the import permission', () => {
    const labels = (allowed: boolean) =>
      setupLinks('item', false, () => allowed).map((l) => l.label);
    expect(labels(true)).toEqual(['Add product', 'Import from Excel']);
    expect(labels(false)).toEqual([]);
  });
});
