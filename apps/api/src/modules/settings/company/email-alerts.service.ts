/**
 * Saving the email alert settings: one tenant transaction with the company row locked, audited as
 * `masters.company.update` with the changed switches only. Nothing changed: no write, no audit row.
 */
import type { EmailAlerts } from '@erp/shared';
import { changedFields, writeAudit } from '../../../core/audit/audit.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { findEmailAlerts, updateEmailAlerts } from './email-alerts.repo.js';

export function saveEmailAlerts(ctx: ServiceContext, input: EmailAlerts): Promise<EmailAlerts> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const before = await findEmailAlerts(t, { forUpdate: true });
    const changes = changedFields(before, input);
    if (!changes) return before;
    const saved = await updateEmailAlerts(t, input);
    await writeAudit(t.tx, ctx.scope, {
      action: 'masters.company.update',
      entityType: 'company',
      entityId: t.companyId,
      changes,
    });
    return saved;
  });
}
