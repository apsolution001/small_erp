/**
 * Getting started (contract `onboarding/setup-progress.ts`): every step is read from the company's
 * real records in ONE tenant transaction. "Invite a team member" = more than one active user.
 */
import type { SetupProgress } from '@erp/shared';
import {
  countActiveUsers,
  loadSubscriptionState,
} from '../../../core/billing/company-subscription.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { findSetupFacts } from './setup-progress.repo.js';

export function getSetupProgress({ db, scope }: ServiceContext): Promise<SetupProgress> {
  return withTenant(db, scope.companyId, async (t) => {
    const facts = await findSetupFacts(t);
    const activeUsers = await countActiveUsers(t.tx, t.companyId);
    const subscription = await loadSubscriptionState(t.tx, t.companyId, new Date());
    return {
      steps: { ...facts, team: activeUsers > 1 },
      seatsFull: activeUsers >= subscription.facts.seats,
    };
  });
}
