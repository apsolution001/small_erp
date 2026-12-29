/**
 * The subscription banner, rendered to HTML (no DOM library): trial / free plan warning only in the
 * last 3 days, payment-due in grace, read-only when expired, nothing when active; the link to Settings →
 * Subscription only for users who may view company settings. Dates are relative to today's India
 * date, as the banner judges by the real clock.
 */
import {
  addDaysIso,
  indiaToday,
  type CompanySubscription,
  type PermissionKey,
  type SessionResponse,
} from '@erp/shared';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { describe, expect, it } from 'vitest';
import { formatDate } from '@/components/document/document-format';
import { SessionContext } from '../auth/session-context';
import { SubscriptionBanner } from './SubscriptionBanner';

const today = indiaToday(new Date());

function subscription(overrides: Partial<CompanySubscription>): CompanySubscription {
  return {
    status: 'trial',
    access: 'full',
    trialEndsOn: addDaysIso(today, 10),
    trialKind: 'TRIAL',
    paidUntil: null,
    graceEndsOn: null,
    billingAnchorDay: null,
    seats: 1,
    seatsUsed: 1,
    monthlyPrice: 200,
    planName: 'Solo',
    suspendedAt: null,
    suspendedReason: null,
    ...overrides,
  };
}

function session(permissions: PermissionKey[], isAdmin: boolean): SessionResponse {
  return {
    user: {
      id: '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d',
      name: 'Ravi Kumar',
      email: 'ravi@shop.com',
      mobile: null,
      mustChangePassword: false,
    },
    company: {
      id: '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b',
      name: 'Ravi Steel',
      logoUpdatedAt: null,
    },
    role: { id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f', name: 'Role', isAdmin },
    permissions,
  };
}

const CHOOSE_PLAN = '/settings/subscription/choose-plan';
const ADMIN = session([], true);
const NO_SETTINGS = session(['masters.uom.view'], false);

function render(value: CompanySubscription | undefined, user: SessionResponse = ADMIN): string {
  const router = createMemoryRouter(
    [{ path: '*', element: <SubscriptionBanner subscription={value} /> }],
    { initialEntries: ['/'] },
  );
  return renderToString(
    <SessionContext value={user}>
      <RouterProvider router={router} />
    </SessionContext>,
  ).replaceAll('<!-- -->', '');
}

describe('positive cases', () => {
  it('warns in the last 3 trial days (the last day included)', () => {
    for (const offset of [0, 1, 2]) {
      const ends = addDaysIso(today, offset);
      const html = render(subscription({ trialEndsOn: ends }));
      expect(html, String(offset)).toContain(`Free trial ends on ${formatDate(ends)}`);
      expect(html).toContain('href="/settings/subscription"');
    }
  });

  it('warns in the last 3 days of a free period with the free plan wording', () => {
    const free = { status: 'free', trialKind: 'FREE', seats: 5 } as const;
    expect(render(subscription({ ...free, trialEndsOn: addDaysIso(today, 3) }))).not.toContain(
      'role="alert"',
    );
    for (const offset of [0, 1, 2]) {
      const ends = addDaysIso(today, offset);
      const html = render(subscription({ ...free, trialEndsOn: ends }));
      expect(html, String(offset)).toContain(`Free plan ends on ${formatDate(ends)}`);
      expect(html).not.toContain('Free trial');
      expect(html).toContain('href="/settings/subscription"');
    }
  });

  it('shows payment due with the read-only date during grace', () => {
    const paidUntil = addDaysIso(today, -2);
    const graceEndsOn = addDaysIso(paidUntil, 7);
    const html = render(
      subscription({
        status: 'grace',
        trialEndsOn: addDaysIso(today, -40),
        paidUntil,
        graceEndsOn,
      }),
    );
    expect(html).toContain(`Payment due. The app becomes read-only on ${formatDate(graceEndsOn)}`);
  });

  it('shows read-only when expired, after grace or after an unpaid trial', () => {
    const afterGrace = render(
      subscription({
        status: 'expired',
        access: 'read_only',
        trialEndsOn: addDaysIso(today, -40),
        paidUntil: addDaysIso(today, -8),
        graceEndsOn: addDaysIso(today, -1),
      }),
    );
    expect(afterGrace).toContain('Subscription expired. The app is read-only');
    const afterTrial = render(
      subscription({ status: 'expired', access: 'read_only', trialEndsOn: addDaysIso(today, -1) }),
    );
    expect(afterTrial).toContain('Subscription expired');
    expect(afterTrial).not.toContain('Payment due');
  });

  it('offers "Choose a plan" in the trial, grace and expired states', () => {
    const states = [
      subscription({ trialEndsOn: today }),
      subscription({
        status: 'grace',
        trialEndsOn: addDaysIso(today, -30),
        paidUntil: addDaysIso(today, -1),
        graceEndsOn: addDaysIso(today, 6),
      }),
      subscription({ status: 'expired', access: 'read_only', trialEndsOn: addDaysIso(today, -1) }),
    ];
    for (const state of states) {
      expect(render(state), state.status).toContain(`href="${CHOOSE_PLAN}"`);
    }
  });
});

describe('negative cases', () => {
  it('shows nothing without a subscription, when active, or early in the trial', () => {
    expect(render(undefined)).not.toContain('role="alert"');
    expect(
      render(
        subscription({
          status: 'active',
          trialEndsOn: addDaysIso(today, -30),
          paidUntil: addDaysIso(today, 5),
          graceEndsOn: addDaysIso(today, 12),
        }),
      ),
    ).not.toContain('role="alert"');
    expect(render(subscription({ trialEndsOn: addDaysIso(today, 3) }))).not.toContain(
      'Free trial ends',
    );
  });

  it('shows nothing for a free organization that paid (a paid period beats the free period)', () => {
    const html = render(
      subscription({
        status: 'active',
        trialKind: 'FREE',
        trialEndsOn: addDaysIso(today, 1),
        paidUntil: addDaysIso(today, 20),
        graceEndsOn: addDaysIso(today, 27),
      }),
    );
    expect(html).not.toContain('role="alert"');
  });

  it('links to Settings -> Subscription only with masters.company.view', () => {
    const expired = subscription({
      status: 'expired',
      access: 'read_only',
      trialEndsOn: addDaysIso(today, -1),
    });
    expect(render(expired, ADMIN)).toContain('View subscription');
    const html = render(expired, NO_SETTINGS);
    expect(html).toContain('Subscription expired');
    expect(html).not.toContain('View subscription');
    expect(html).not.toContain('href="/settings/subscription"');
  });

  it('shows no plan link when active, or in a free period given by the team', () => {
    const active = subscription({ status: 'active', paidUntil: addDaysIso(today, 20) });
    expect(render(active)).not.toContain(CHOOSE_PLAN);
    const free = subscription({ status: 'free', trialKind: 'FREE', trialEndsOn: today });
    expect(render(free)).not.toContain(CHOOSE_PLAN);
  });

  it('shows no plan link to a user who cannot edit company settings', () => {
    const viewer = session(['masters.company.view'], false);
    const html = render(subscription({ trialEndsOn: today }), viewer);
    expect(html).toContain('View subscription');
    expect(html).not.toContain(CHOOSE_PLAN);
  });
});

describe('edge cases', () => {
  it('shows read-only the day after a free period ended unpaid', () => {
    const html = render(
      subscription({
        status: 'expired',
        access: 'read_only',
        trialKind: 'FREE',
        trialEndsOn: addDaysIso(today, -1),
      }),
    );
    expect(html).toContain('Subscription expired. The app is read-only');
    expect(html).not.toContain('Free plan ends');
  });

  it('needs the view permission too, because the plan page is under Subscription', () => {
    const editOnly = session(['masters.company.edit'], false);
    const html = render(subscription({ trialEndsOn: today }), editOnly);
    expect(html).toContain('Free trial ends');
    expect(html).not.toContain(CHOOSE_PLAN);
  });
});
