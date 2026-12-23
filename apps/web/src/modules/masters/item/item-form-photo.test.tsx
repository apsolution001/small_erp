/**
 * The photo on the item form: chosen on a new item and sent right after the item is created; a
 * failed upload keeps the item and is reported on its View page; a saved item shows its own photo.
 */
import type * as ReactRouter from 'react-router';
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
  pageText,
  renderPage,
  testSession,
} from '@/components/document/document-screen-test-utils';
import { imageFileProblem } from '@/components/image-upload/image-upload';
import type * as FormElementModule from '@/core/forms/FormElement';
import { submitForm, type SubmittableForm } from '@/core/forms/submit-form';
import type { ChosenPhoto } from './components/NewItemPhoto';
import { itemApi, itemPaths } from './item.api';
import { photoErrorOf } from './item-photo.api';
import { FULL_ITEM, PLAIN_ITEM } from './item-test-data';
import { ItemCreatePage, ItemEditPage } from './ItemFormPage';

const seen = vi.hoisted(() => ({
  navigate: vi.fn(),
  form: undefined as SubmittableForm | undefined,
  choose: undefined as ((photo: ChosenPhoto | null) => void) | undefined,
}));

vi.mock('react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof ReactRouter>()),
  useNavigate: () => seen.navigate,
}));
vi.mock('@/core/forms/FormElement', async (importOriginal) => {
  const actual = await importOriginal<typeof FormElementModule>();
  const { createElement } = await import('react');
  const { useFormContext } = await import('@/core/forms/form-context');
  return {
    FormElement: (props: Parameters<typeof actual.FormElement>[0]) => {
      seen.form = useFormContext();
      return createElement(actual.FormElement, props);
    },
  };
});
// Inputs, dropdowns and the file picker need a real browser.
vi.mock('@/components/ui/input', () => ({ Input: () => null }));
vi.mock('@/core/options/SearchableSelect', () => ({ SearchableSelect: () => null }));
vi.mock('@/core/options/OptionsCombobox', () => ({ OptionsCombobox: () => null }));
vi.mock('./components/NewItemPhoto', () => ({
  NewItemPhoto: ({ onChange }: { onChange: (photo: ChosenPhoto | null) => void }) => {
    seen.choose = onChange;
    return null;
  },
}));

const PHOTO_CALL = `PUT /masters/items/${PLAIN_ITEM.id}/photo`;
const PHOTO: ChosenPhoto = {
  file: new File(['image'], 'bolt.png', { type: 'image/png' }),
  previewUrl: 'blob:bolt',
};

async function saveNewItem(photo: ChosenPhoto | null, onPhoto: ApiHandler) {
  const calls = serveApi({
    'GET /masters/items/next-code': () => ({ code: 'ITEM-0003' }),
    'POST /masters/items': () => Response.json(PLAIN_ITEM, { status: 201 }),
    [PHOTO_CALL]: onPhoto,
  });
  renderClient('/masters/items/new', testSession([], true), [
    { path: '/masters/items/new', element: <ItemCreatePage /> },
  ]);
  await vi.waitFor(() => {
    expect(seen.choose).toBeDefined();
  });
  seen.choose?.(photo);
  // The form takes the chosen photo with its next render.
  await new Promise((resolve) => setTimeout(resolve, 20));
  if (seen.form === undefined) throw new Error('The page has no form.');
  await submitForm(seen.form);
  return calls;
}

beforeEach(() => {
  seen.navigate.mockReset();
  seen.form = undefined;
  seen.choose = undefined;
});
afterEach(() => {
  unmountPages();
  vi.unstubAllGlobals();
});

describe('photo of a new item', () => {
  it('is sent after the item is created', async () => {
    const saved = { ...PLAIN_ITEM, photoUpdatedAt: '2026-12-23T10:00:00.000Z' };
    const calls = await saveNewItem(PHOTO, () => saved);
    expect(callsTo(calls, 'POST /masters/items')).toHaveLength(1);
    expect(callsTo(calls, PHOTO_CALL)).toHaveLength(1);
    expect(seen.navigate).toHaveBeenCalledWith(itemPaths.view(PLAIN_ITEM.id), {
      replace: true,
      state: undefined,
    });
  });

  it('without a photo nothing is uploaded', async () => {
    const calls = await saveNewItem(null, () => PLAIN_ITEM);
    expect(callsTo(calls, PHOTO_CALL)).toEqual([]);
  });

  it('a failed upload keeps the item and tells its View page', async () => {
    const calls = await saveNewItem(PHOTO, () => refusal(500, 'internal_error', 'Try again.'));
    expect(callsTo(calls, 'POST /masters/items')).toHaveLength(1);
    const [path, options] = seen.navigate.mock.calls[0] as [string, { state: unknown }];
    expect(path).toBe(itemPaths.view(PLAIN_ITEM.id));
    expect(photoErrorOf(options.state)).toBe('Try again.');
  });
});

it('the edit form shows the saved photo with Change and Remove', () => {
  const html = renderPage(
    `/masters/items/${FULL_ITEM.id}/edit`,
    testSession([], true),
    [{ path: '/masters/items/:id/edit', element: <ItemEditPage /> }],
    (client) => {
      client.setQueryData(itemApi.keys.detail(FULL_ITEM.id), FULL_ITEM);
    },
  );
  expect(html).toContain(`/masters/items/${FULL_ITEM.id}/photo?v=`);
  expect(pageText(html)).toContain('Change photo');
  expect(pageText(html)).toContain('Remove photo');
});

it('refuses a wrong type, an empty file and a file over 1 MB when it is chosen', () => {
  expect(imageFileProblem({ type: 'image/webp', size: 1024 * 1024 })).toBeNull();
  for (const file of [
    { type: 'application/pdf', size: 10 },
    { type: 'image/png', size: 0 },
    { type: 'image/png', size: 1024 * 1024 + 1 },
  ]) {
    expect(imageFileProblem(file)).toContain('up to 1 MB');
  }
});
