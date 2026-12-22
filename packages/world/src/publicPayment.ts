import { refusal } from '@aivilization/sim-core';
import {
  applyCommonAccountEvent,
  assertMoneySupplyDelta,
  createMoneyTransfer,
  decideCommonAccountIncoming,
  economicAccount,
  type AccountingTransaction,
  type CommonAccountEvent,
  type EconomicAccount,
} from '@aivilization/economy';
import {
  applyEnterpriseDomainEvent,
  decideFundEnterprise,
  type EnterpriseDomainEvent,
} from '@aivilization/enterprise';
import {
  PUBLIC_PAYMENTS_GRANT,
  decidePublicPaymentFunding,
  publicEqual,
  type PublicMoneyAccount,
  type PublicPaymentRecipient,
  type PublicProposal,
} from '@aivilization/governance';
import type { WorldProjection } from './projection';

/** The single balanced transfer an executed public payment commits, with the owning-domain effects of its recipient. */
export type PublicPaymentCommit = {
  readonly policyVersion: typeof PUBLIC_PAYMENTS_GRANT.version;
  readonly transaction: AccountingTransaction;
  readonly enterpriseFunding?: Extract<EnterpriseDomainEvent, { type: 'EnterpriseFunded' }>;
  readonly commonAccountEvents?: readonly CommonAccountEvent[];
};
const no = (reason: string) => ({ accepted: false as const, reason });

function account(r: PublicPaymentRecipient): EconomicAccount {
  switch (r.kind) {
    case 'treasury':
      return economicAccount('treasury', 'public-treasury');
    case 'budget':
      return economicAccount('public-service', r.service);
    case 'resident':
      return economicAccount('agent', r.id);
    case 'enterprise':
      return economicAccount('enterprise', r.id);
    case 'common-account':
      return economicAccount('collective', r.id);
  }
}
/** Current balance of a public money account; a budget account exists once money was allocated to it. */
export function publicMoneyBalance(w: WorldProjection, a: PublicMoneyAccount): number | undefined {
  if (a.kind === 'treasury') return w.treasury;
  const balances = w.publicBudget?.serviceBalances ?? {};
  return Object.hasOwn(balances, a.service) ? balances[a.service] : undefined;
}

/**
 * Decides the whole payment against current facts: the source covers the full amount and the
 * recipient can receive, or nothing moves. Replay re-runs it on the pre-event state as proof.
 */
export function decidePublicPayment(input: {
  readonly projection: WorldProjection;
  readonly proposal: PublicProposal;
  readonly actorId: string;
  readonly transactionId: string;
}): { accepted: true; commit: PublicPaymentCommit } | { accepted: false; reason: string } {
  const w = input.projection,
    a = input.proposal.action;
  if (a.kind !== 'pay' || !w.publicGovernance?.authority.grant.payments)
    return no('public-payments-not-enabled');
  const r = a.recipient;
  let enterpriseFunding: PublicPaymentCommit['enterpriseFunding'];
  let available =
    r.kind === 'resident'
      ? !!w.agents[r.id]
      : r.kind === 'treasury' || r.kind === 'budget'
        ? publicMoneyBalance(w, r) !== undefined
        : true;
  if (r.kind === 'enterprise') {
    const enterprise = Object.hasOwn(w.enterprises, r.id) ? w.enterprises[r.id] : undefined;
    const funding =
      enterprise && enterprise.status !== 'bankrupt'
        ? decideFundEnterprise({ enterprise, amount: a.amount })
        : undefined;
    const event = funding?.status === 'accepted' ? funding.events[0] : undefined;
    available = event?.type === 'EnterpriseFunded';
    if (event?.type === 'EnterpriseFunded') enterpriseFunding = event;
  }
  const funded = decidePublicPaymentFunding({
    amount: a.amount,
    sourceBalance: publicMoneyBalance(w, a.source),
    recipientAvailable: available,
  });
  if (!funded.accepted) return funded;
  const transaction = createMoneyTransfer({
    transactionId: input.transactionId,
    reason: 'public-payment',
    from: account(a.source),
    to: account(r),
    amount: a.amount,
  });
  let commonAccountEvents: readonly CommonAccountEvent[] | undefined;
  if (r.kind === 'common-account') {
    if (!w.commonAccounts) return no(refusal('public-payment-recipient-not-available'));
    const d = decideCommonAccountIncoming({
      state: w.commonAccounts,
      accountId: r.id,
      actorId: input.actorId,
      at: w.clock.now,
      // Receipt ids are plain identifiers; the transaction keeps the exact event id.
      requestId: input.transactionId.replace(/[^A-Za-z0-9_-]/g, '-'),
      note: `Public decision ${input.proposal.id}`,
      transaction,
    });
    if (!d.accepted) return no(d.reason);
    commonAccountEvents = d.events;
  }
  return {
    accepted: true,
    commit: {
      policyVersion: PUBLIC_PAYMENTS_GRANT.version,
      transaction,
      ...(enterpriseFunding ? { enterpriseFunding } : {}),
      ...(commonAccountEvents ? { commonAccountEvents } : {}),
    },
  };
}

function moveBudget(w: WorldProjection, service: string, delta: number): WorldProjection {
  const budget = w.publicBudget;
  if (!budget || !Object.hasOwn(budget.serviceBalances, service))
    throw Error('public-payment-budget-account-missing');
  return {
    ...w,
    publicBudget: {
      ...budget,
      serviceBalances: {
        ...budget.serviceBalances,
        [service]: budget.serviceBalances[service]! + delta,
      },
    },
  };
}
function moveTo(w: WorldProjection, r: PublicPaymentRecipient, amount: number): WorldProjection {
  switch (r.kind) {
    case 'treasury':
      if (w.treasury === undefined) throw Error('public-payment-treasury-missing');
      return { ...w, treasury: w.treasury + amount };
    case 'budget':
      return moveBudget(w, r.service, amount);
    case 'resident': {
      const agent = w.agents[r.id];
      if (!agent || amount < 0) throw Error('public-payment-resident-missing');
      return {
        ...w,
        agents: { ...w.agents, [r.id]: { ...agent, balance: agent.balance + amount } },
      };
    }
    case 'enterprise':
    case 'common-account':
      // Applied through their owning domain events below.
      return w;
  }
}

/** Apply a recorded payment after re-deciding it on the same pre-state: the record must be exactly that decision. */
export function applyPublicPayment(
  w: WorldProjection,
  proposal: PublicProposal,
  actorId: string,
  recorded: PublicPaymentCommit,
): WorldProjection {
  const expected = decidePublicPayment({
    projection: w,
    proposal,
    actorId,
    transactionId: recorded.transaction.transactionId,
  });
  if (!expected.accepted || !publicEqual(expected.commit, recorded))
    throw Error('public-payment-proof-mismatch');
  const a = proposal.action;
  if (a.kind !== 'pay') throw Error('public-payment-proof-mismatch');
  assertMoneySupplyDelta({ transaction: recorded.transaction, moneySupplyDelta: 0 });
  let next = moveTo(w, a.source, -a.amount);
  next = moveTo(next, a.recipient, a.amount);
  if (a.recipient.kind === 'enterprise') {
    const enterprise = next.enterprises[a.recipient.id];
    if (!enterprise || !recorded.enterpriseFunding) throw Error('public-payment-proof-mismatch');
    next = {
      ...next,
      enterprises: {
        ...next.enterprises,
        [a.recipient.id]: applyEnterpriseDomainEvent(enterprise, recorded.enterpriseFunding),
      },
    };
  }
  if (a.recipient.kind === 'common-account') {
    let state = next.commonAccounts;
    for (const event of recorded.commonAccountEvents ?? [])
      state = applyCommonAccountEvent(state, event);
    if (!state) throw Error('public-payment-proof-mismatch');
    next = { ...next, commonAccounts: state };
  }
  return next;
}
