/**
 * Saving the sales posting settings (contract `settings/sales-posting.ts`): one tenant transaction
 * with the company row locked, audited as `masters.company.update` with the changed switches only.
 * Nothing changed: no write, no audit row. Saved documents are never touched.
 */
import type { SalesPosting } from '@erp/shared';
import { changedFields, writeAudit } from '../../../core/audit/audit.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { findSalesPosting, updateSalesPosting } from './sales-posting.repo.js';

export function saveSalesPosting(ctx: ServiceContext, input: SalesPosting): Promise<SalesPosting> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await findSalesPosting(t, { forUpdate: true });
    const changes = changedFields(before, input);
    if (!changes) return before;
    const saved = await updateSalesPosting(t, input);
    await writeAudit(t.tx, ctx.scope, {
      action: 'masters.company.update',
      entityType: 'company',
      entityId: t.companyId,
      changes,
    });
    return saved;
  });
}
