/**
 * The photo columns of an item (`photo_file_name`, `photo_updated_at`). Every query takes a
 * `TenantTx` and ALSO filters by `t.companyId`, so another company's item id finds nothing.
 */
import { and, eq, sql } from 'drizzle-orm';
import { items } from '../../../db/schema/index.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';

const isItem = (t: TenantTx, id: string) => and(eq(items.companyId, t.companyId), eq(items.id, id));

/** The item's photo file name (null = no photo), or null when the company has no such item. */
export async function findItemPhoto(
  t: TenantTx,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<{ photoFileName: string | null } | null> {
  const query = t.tx
    .select({ photoFileName: items.photoFileName })
    .from(items)
    .where(isItem(t, id));
  const [row] = options.forUpdate === true ? await query.for('update') : await query;
  return row ?? null;
}

/**
 * Points the item at a new photo file (or none). `photo_updated_at` takes the database clock when
 * a photo is stored and is cleared with it; the web app uses it to bust the image cache.
 */
export async function setItemPhoto(
  t: TenantTx,
  id: string,
  photoFileName: string | null,
  userId: string,
): Promise<void> {
  const [row] = await t.tx
    .update(items)
    .set({
      photoFileName,
      photoUpdatedAt: photoFileName === null ? null : sql`now()`,
      updatedBy: userId,
    })
    .where(isItem(t, id))
    .returning({ id: items.id });
  if (!row) throw new Error(`Item ${id} vanished inside its own transaction`);
}
