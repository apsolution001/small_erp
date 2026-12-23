/**
 * Item photo requests with a mocked API: the upload (PUT, FormData field `photo`), the removal, the
 * cache afterwards, and the message under the Upload button. The shared upload helper's other
 * failures are covered in `company-logo.test.ts`.
 */
import type { Item } from '@erp/shared';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { imageUploadError } from '@/components/image-upload/image-upload';
import { callHook, isStale } from '@/core/api/hook-test-utils';
import { itemApi } from './item.api';
import {
  ITEM_PHOTO_FIELD,
  itemPhotoUrl,
  uploadItemPhoto,
  useRemoveItemPhoto,
  useUploadItemPhoto,
} from './item-photo.api';
import { FULL_ITEM, PLAIN_ITEM } from './item-test-data';

const PHOTO_PATH = `/api/masters/items/${PLAIN_ITEM.id}/photo`;
const RULE = 'Use a PNG, JPEG or WebP image up to 1 MB.';
const WITH_PHOTO: Item = { ...PLAIN_ITEM, photoUpdatedAt: '2026-12-10T09:30:00.000Z' };

const photoFile = () =>
  new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'rod.png', { type: 'image/png' });

/** Answers every request the same; returns the requests made. */
function answerWith(answer: () => Response) {
  const requests: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    requests.push({ url, init });
    return Promise.resolve(answer());
  });
  return requests;
}

/** A cache that shows `item` on its View page and in a list. */
function cacheWith(item: Item): { client: QueryClient; listKey: readonly unknown[] } {
  const client = new QueryClient();
  const listKey = itemApi.keys.list({});
  client.setQueryData(itemApi.keys.detail(item.id), item);
  client.setQueryData(listKey, { items: [item], total: 1, page: 1, pageSize: 50 });
  return { client, listKey };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('itemPhotoUrl', () => {
  it('is null without a photo, else the item’s own URL with the change time', () => {
    expect(itemPhotoUrl(PLAIN_ITEM)).toBeNull();
    expect(itemPhotoUrl(FULL_ITEM)).toBe(
      `/api/masters/items/${FULL_ITEM.id}/photo?v=2026-12-10T09%3A30%3A00.000Z`,
    );
  });
});

describe('upload and remove', () => {
  it('uploads the file in the field "photo"; the View page shows it at once, lists are re-read', async () => {
    const requests = answerWith(() => Response.json(WITH_PHOTO));
    const { client, listKey } = cacheWith(PLAIN_ITEM);
    await callHook(client, () => useUploadItemPhoto(PLAIN_ITEM.id)).mutateAsync(photoFile());

    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ url: PHOTO_PATH, init: { method: 'PUT' } });
    const body = requests[0]?.init.body as FormData;
    expect([...body.keys()]).toEqual(['photo']);
    expect((body.get('photo') as File).name).toBe('rod.png');
    expect(client.getQueryData(itemApi.keys.detail(PLAIN_ITEM.id))).toEqual(WITH_PHOTO);
    expect(isStale(client, listKey)).toBe(true);
  });

  it('removes it with DELETE; the View page shows none', async () => {
    const requests = answerWith(() => Response.json(PLAIN_ITEM));
    const { client, listKey } = cacheWith(WITH_PHOTO);
    await callHook(client, () => useRemoveItemPhoto(PLAIN_ITEM.id)).mutateAsync();

    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ url: PHOTO_PATH, init: { method: 'DELETE' } });
    expect(client.getQueryData(itemApi.keys.detail(PLAIN_ITEM.id))).toEqual(PLAIN_ITEM);
    expect(isStale(client, listKey)).toBe(true);
  });

  it('a refused file: the server’s message, and the item stays as it was', async () => {
    answerWith(() =>
      Response.json(
        {
          error: {
            code: 'validation_failed',
            message: 'Check the highlighted fields.',
            details: { fields: [{ path: 'photo', code: 'too_large', message: RULE }] },
          },
        },
        { status: 400 },
      ),
    );
    const error: unknown = await uploadItemPhoto(PLAIN_ITEM.id, photoFile()).catch(
      (caught: unknown) => caught,
    );
    expect(imageUploadError(error, ITEM_PHOTO_FIELD)).toBe(RULE);

    const { client } = cacheWith(PLAIN_ITEM);
    const upload = callHook(client, () => useUploadItemPhoto(PLAIN_ITEM.id));
    await expect(upload.mutateAsync(photoFile())).rejects.toMatchObject({
      code: 'validation_failed',
    });
    expect(client.getQueryData(itemApi.keys.detail(PLAIN_ITEM.id))).toEqual(PLAIN_ITEM);
  });
});
