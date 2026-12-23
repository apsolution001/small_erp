/**
 * The photo of an item (upload itself: `components/image-upload/`):
 *
 *   PUT    /masters/items/:id/photo   → useUploadItemPhoto   (masters.item.edit, multipart)
 *   DELETE /masters/items/:id/photo   → useRemoveItemPhoto   (masters.item.edit)
 *   GET    /masters/items/:id/photo   → itemPhotoUrl         (masters.item.view, an <img> source)
 *
 * PUT and DELETE answer the item, which goes straight into the cache: the View page shows the new
 * `photoUpdatedAt` (and with it the new image URL) without another request.
 */
import { itemSchema, type Item } from '@erp/shared';
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  uploadImage,
  versionedImageUrl,
  type UploadOptions,
} from '@/components/image-upload/image-upload';
import { api } from '@/core/api/client';
import { itemApi } from './item.api';

/** The multipart field the API reads the file from. */
export const ITEM_PHOTO_FIELD = 'photo';

/** Router state of the View page after a new item was saved but its photo was not. */
export interface ItemPhotoState {
  readonly photoError: string;
}

export function photoErrorOf(state: unknown): string | null {
  if (typeof state !== 'object' || state === null || !('photoError' in state)) return null;
  return typeof state.photoError === 'string' ? state.photoError : null;
}

function photoPath(itemId: string): string {
  return `/masters/items/${itemId}/photo`;
}

/** The photo's URL for an `<img>`, a new one after every upload. Null without a photo. */
export function itemPhotoUrl(
  item: Pick<Item, 'id' | 'photoUpdatedAt'>,
  baseUrl?: string,
): string | null {
  return versionedImageUrl(photoPath(item.id), item.photoUpdatedAt, baseUrl);
}

/** Sends `file` as the item's photo. Resolves with the saved item; rejects with an `ApiError`. */
export function uploadItemPhoto(
  itemId: string,
  file: File,
  options?: UploadOptions,
): Promise<Item> {
  return uploadImage(
    { path: photoPath(itemId), field: ITEM_PHOTO_FIELD, schema: itemSchema },
    file,
    options,
  );
}

/** After an upload or removal: the returned item replaces the cached one; lists are re-read. */
export function afterItemPhotoChange(queryClient: QueryClient, saved: Item): void {
  queryClient.setQueryData(itemApi.keys.detail(saved.id), saved);
  void queryClient.invalidateQueries({ queryKey: itemApi.keys.lists });
}

export function useUploadItemPhoto(itemId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => uploadItemPhoto(itemId, file),
    onSuccess: (saved) => {
      afterItemPhotoChange(queryClient, saved);
    },
  });
}

export function useRemoveItemPhoto(itemId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.delete(photoPath(itemId), itemSchema),
    onSuccess: (saved) => {
      afterItemPhotoChange(queryClient, saved);
    },
  });
}
