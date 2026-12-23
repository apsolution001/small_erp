/**
 * Saving the purchase posting settings (contract `settings/purchase-posting.ts`): one tenant transaction
 * with the company row locked, audited as `masters.company.update` with the changed switches only.
 * Nothing changed: no write, no audit row. Saved documents are never touched.
 */
import type { PurchasePosting } from '@erp/shared';
import { changedFields, writeAudit } from '../../../core/audit/audit.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { findPurchasePosting, updatePurchasePosting } from './purchase-posting.repo.js';

export function savePurchasePosting(
  ctx: ServiceContext,
  input: PurchasePosting,
): Promise<PurchasePosting> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await findPurchasePosting(t, { forUpdate: true });
    const changes = changedFields(before, input);
    if (!changes) return before;
    const saved = await updatePurchasePosting(t, input);
    await writeAudit(t.tx, ctx.scope, {
      action: 'masters.company.update',
      entityType: 'company',
      entityId: t.companyId,
      changes,
    });
    return saved;
  });
}
