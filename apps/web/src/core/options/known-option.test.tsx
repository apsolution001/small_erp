/** When a closed `OptionsCombobox` requests its chosen record's name: only while it is not known. */
import type { Option } from '@erp/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderClient, unmountPages } from '@/components/document/client-render-test-utils';
import { testSession } from '@/components/document/document-screen-test-utils';
import { BOLT, label, picker, ROD } from '@/components/document/picker-test-utils';
import { OptionsCombobox } from './OptionsCombobox';
import type { OptionsSource } from './options';

vi.mock('@/components/ui/popover', async () =>
  (await import('@/components/document/picker-test-utils')).popoverMock(),
);
vi.mock('@/components/ui/command', async () =>
  (await import('@/components/document/picker-test-utils')).commandMock(),
);

afterEach(unmountPages);

function show(props: { knownOption?: Option }) {
  const fetch = vi.fn<OptionsSource['fetch']>(() =>
    Promise.resolve({ items: [ROD, BOLT], truncated: false }),
  );
  const element = (
    <OptionsCombobox
      id="item"
      source={{ key: ['test', 'options'], fetch }}
      value={ROD.id}
      onChange={() => undefined}
      {...props}
    />
  );
  const page = renderClient('/', testSession([]), [{ path: '/', element }]);
  return { fetch, item: picker(page, 'item') };
}

describe('the chosen record of a closed dropdown', () => {
  it.each([
    ['no known option', {}],
    ['a known option of another record', { knownOption: BOLT }],
  ])('is requested with %s', async (_name, props) => {
    const { fetch, item } = show(props);
    await vi.waitFor(() => {
      expect(item.shown()).toBe(label(ROD));
    });
    expect(fetch.mock.calls.map(([query]) => query)).toEqual([{ include: ROD.id }]);
  });

  it('is not requested when known; opening loads the list', async () => {
    const { fetch, item } = show({ knownOption: ROD });
    await vi.waitFor(() => {
      expect(item.shown()).toBe(label(ROD));
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fetch).not.toHaveBeenCalled();

    await item.open();
    await vi.waitFor(() => {
      expect(item.offered()).toEqual([label(ROD), label(BOLT)]);
    });
    expect(fetch.mock.calls.map(([query]) => query)).toEqual([{ include: ROD.id }]);
  });
});
