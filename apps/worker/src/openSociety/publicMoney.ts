import { PUBLIC_PAYMENTS_GRANT } from '@aivilization/governance';
import type { WorldProjection } from '@aivilization/world';

const RECENT_PAYMENTS = 5;

/**
 * Public money that residents can spend by public decision (resident-public-payments-v1): every
 * public account's current balance and the most recent executed payments, copied from state.
 * Absent when the town has no public payments.
 */
export function publicMoneyView(world: WorldProjection) {
  const authority = world.publicGovernance?.authority;
  if (!authority?.grant.payments) return undefined;
  // Payments by voted decision and, under public-offices-v1, by an office holder's act.
  const payments = [
    ...Object.values(authority.proposals).filter(
      (p) => p.status === 'executed' && p.action.kind === 'pay',
    ),
    ...Object.values(authority.offices?.acts ?? {})
      .filter((a) => a.action.kind === 'pay')
      .map((a) => ({ id: a.id, executedAt: a.at, executedBy: a.holderId, action: a.action })),
  ].sort((a, b) => (b.executedAt ?? 0) - (a.executedAt ?? 0) || a.id.localeCompare(b.id, 'en'));
  return {
    version: PUBLIC_PAYMENTS_GRANT.version,
    accounts: [
      { account: { kind: 'treasury' }, balance: world.treasury ?? null },
      ...Object.entries(world.publicBudget?.serviceBalances ?? {})
        .sort(([a], [b]) => a.localeCompare(b, 'en'))
        .map(([service, balance]) => ({ account: { kind: 'budget', service }, balance })),
    ],
    recentPayments: payments.slice(0, RECENT_PAYMENTS).map((p) => ({
      proposalId: p.id,
      executedAt: p.executedAt ?? null,
      executedBy: p.executedBy ?? null,
      ...(p.action.kind === 'pay'
        ? {
            source: p.action.source,
            recipient: p.action.recipient,
            amount: p.action.amount,
            purpose: p.action.purpose,
          }
        : {}),
    })),
    paymentsExecuted: payments.length,
    spendWith:
      'town governance propose with action {"kind":"pay","source":{...},"recipient":{...},"amount":N,"purpose":"..."}',
    notes: [
      'Budget accounts hold what the public budget allocated; that money stays public until an approved payment moves it.',
      'A payment moves the whole amount at execution or is refused; it never makes a balance negative.',
    ],
  };
}

/**
 * public-services-v1: what each budget account (and the treasury) has spent on the services it
 * pays, by use, and public wages paid and lapsed, copied from state. Absent without the policy.
 */
export function publicServicesView(world: WorldProjection) {
  const s = world.publicServices;
  if (!s) return undefined;
  return {
    version: s.policy.version,
    payOrder: Object.fromEntries(
      Object.entries(s.policy.accounts).map(([use, account]) => [use, [account, 'treasury']]),
    ),
    balances: {
      ...Object.fromEntries(
        Object.values(s.policy.accounts).map((a) => [
          a,
          world.publicBudget?.serviceBalances[a] ?? 0,
        ]),
      ),
      treasury: world.treasury ?? null,
    },
    spentByAccount: Object.fromEntries(
      Object.entries(s.spending)
        .sort(([a], [b]) => a.localeCompare(b, 'en'))
        .map(([payer, byUse]) => [payer, { ...byUse }]),
    ),
    publicWages: { paid: s.wages.paid, lapsed: s.wages.lapsed },
    termsWith: 'town governance status (enacted.services)',
  };
}
