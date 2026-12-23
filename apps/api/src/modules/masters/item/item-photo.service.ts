/**
 * Item photo rules (the company logo's, multi-tenant-rules skill "Files"):
 * - the company folder is ALWAYS the session's company; the item must belong to it (else 404);
 * - upload: the file is written to disk FIRST, then the item row and its audit row
 *   (`masters.item.photo_upload`) are saved in ONE tenant transaction, and only after the commit is
 *   the previous file deleted (`imageStore().replace`). An unknown item leaves no file behind;
 * - remove: the columns are cleared with an audit row (`masters.item.photo_remove`) in one
 *   transaction, then the file is deleted. No photo: nothing to do, no audit row;
 * - concurrent changes of one item's photo are serialized by the item row lock.
 */
import type { Item } from '@erp/shared';
import { writeAudit } from '../../../core/audit/audit.js';
import type { FileStorage } from '../../../core/files/file-storage.js';
import {
  imageStore,
  type StoredImage,
  type UploadedImage,
} from '../../../core/files/image-store.js';
import { AppError } from '../../../core/http/app-error.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { findItemPhoto, setItemPhoto } from './item-photo.repo.js';
import { ITEM_NOT_FOUND, reloadItem, toItem } from './item.service.js';

const ENTITY = 'item';

const photoStore = imageStore({ prefix: 'item-photo', what: 'item photo' });

async function photoOf(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<string | null> {
  const row = await findItemPhoto(t, id, options);
  if (!row) throw new AppError('not_found', ITEM_NOT_FOUND);
  return row.photoFileName;
}

/** Stores an uploaded image as the item's photo. */
export function uploadItemPhoto(
  ctx: ServiceContext,
  files: FileStorage,
  id: string,
  image: UploadedImage,
): Promise<Item> {
  const { companyId, userId } = ctx.scope;
  return photoStore.replace(files, companyId, image, (fileName) =>
    withTenant(ctx.db, companyId, async (t) => {
      const previous = await photoOf(t, id, { forUpdate: true });
      await setItemPhoto(t, id, fileName, userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'masters.item.photo_upload',
        entityType: ENTITY,
        entityId: id,
        changes: {
          photo: { from: previous, to: fileName },
          contentType: image.type.contentType,
          bytes: image.bytes.length,
        },
      });
      return { result: toItem(await reloadItem(t, id)), previous };
    }),
  );
}

/** Removes the item's photo (no photo: unchanged, no audit row). */
export async function removeItemPhoto(
  ctx: ServiceContext,
  files: FileStorage,
  id: string,
): Promise<Item> {
  const { companyId, userId } = ctx.scope;
  const { item, previous } = await withTenant(ctx.db, companyId, async (t) => {
    const saved = await photoOf(t, id, { forUpdate: true });
    if (saved !== null) {
      await setItemPhoto(t, id, null, userId);
      await writeAudit(t.tx, ctx.scope, {
        action: 'masters.item.photo_remove',
        entityType: ENTITY,
        entityId: id,
        changes: { photo: { from: saved, to: null } },
      });
    }
    return { item: toItem(await reloadItem(t, id)), previous: saved };
  });
  if (previous !== null) await photoStore.discard(files, companyId, previous);
  return item;
}

/** The item's photo file, or null (no photo, or its file is missing on disk). Unknown item: 404. */
export async function getItemPhoto(
  ctx: ServiceContext,
  files: FileStorage,
  id: string,
): Promise<StoredImage | null> {
  const { companyId } = ctx.scope;
  const fileName = await withTenant(ctx.db, companyId, (t) => photoOf(t, id));
  return fileName === null ? null : photoStore.load(files, companyId, fileName);
}
