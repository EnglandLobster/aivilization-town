import {
  applyPublicBankChange,
  creditPolicyWithPublicBank,
  decidePublicBankChange,
  type PublicBankChanged,
} from '@aivilization/credit';
import {
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
import {
  applyPublicOfficesSettlement,
  decidePublicOfficesSettlement,
  onStandingTerms,
  publicEqual,
  publicParameterRevision,
  standingPublicParameterAction,
  stillStands,
  TOWN_RULE_SET_VERSION,
  type PublicAction,
  type PublicOfficeAct,
  type PublicOfficesSettlement,
  type PublicProposal,
} from '@aivilization/governance';
import { createEventEnvelope, reasonOfError, type RefusalReason } from '@aivilization/sim-core';
import {
  type TaxPolicy,
  type PublicBudgetPolicy,
  type SafetyNetSubsidyPolicy,
} from '@aivilization/society';
import type { WorldCommandPolicies } from './agentActions';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { standingStateOwnedTerms } from './stateOwned';
import { readTownRulesState } from './townRules';

/** The salary transfers of one settlement, each a whole balanced treasury-to-holder transfer. */
export type PublicOfficesSettledPayload = {
  readonly settlement: PublicOfficesSettlement;
  readonly transactions: readonly AccountingTransaction[];
};

/** The credit policy in force: the founded one with the publicly set rates (public-bank-rates-v1). */
export function publicBankWorldPolicies(
  w: WorldProjection,
  policies: WorldCommandPolicies,
): WorldCommandPolicies {
  if (!w.publicBank || !policies.credit) return policies;
  return { ...policies, credit: creditPolicyWithPublicBank(policies.credit, w.publicBank) };
}

type Source = {
  readonly kind: 'public-decision';
  readonly proposalId: string;
  readonly actorId: string;
  readonly procedureRevision: number;
};
const sourceOf = (p: PublicProposal, actorId: string): Source => ({
  kind: 'public-decision',
  proposalId: p.id,
  actorId,
  procedureRevision: p.procedureRevision,
});

export function decidePublicBankAction(
  w: WorldProjection,
  p: PublicProposal,
  actorId: string,
): { accepted: true; change: PublicBankChanged } | { accepted: false; reason: RefusalReason } {
  const a = p.action;
  if (a.kind !== 'set-bank' || !w.publicBank)
    return { accepted: false, reason: 'public-bank-not-enabled' };
  try {
    return {
      accepted: true,
      change: decidePublicBankChange({
        state: w.publicBank,
        expectedRevision: a.expectedRevision,
        terms: a.terms,
        at: w.clock.now,
        source: sourceOf(p, actorId),
      }),
    };
  } catch (error) {
    return {
      accepted: false,
      reason: reasonOfError(error),
    };
  }
}
export function applyPublicBankAction(
  w: WorldProjection,
  p: PublicProposal,
  actorId: string,
  recorded: PublicBankChanged,
): WorldProjection {
  const expected = decidePublicBankAction(w, p, actorId);
  if (!expected.accepted || !publicEqual(expected.change, recorded))
    throw Error('public-bank-effect-mismatch');
  return { ...w, publicBank: applyPublicBankChange(w.publicBank!, recorded) };
}

/** The policies a standing setting falls back to before any public change (from the town seed). */
export type StandingPolicies = Pick<WorldCommandPolicies, 'tax' | 'publicBudget'>;
type Standing = { readonly revision: number; readonly action: PublicAction };
const taxTerms = (t: TaxPolicy) => ({
  incomeTaxBrackets: t.incomeTaxBrackets.map((b) => ({ upToAmount: b.upToAmount, rate: b.rate })),
  ...(t.dividendTaxRate === undefined ? {} : { dividendTaxRate: t.dividendTaxRate }),
});
const budgetTerms = (b: PublicBudgetPolicy) => ({
  cadenceMs: b.cadenceMs,
  minimumTreasuryReserve: b.minimumTreasuryReserve,
  allocations: b.allocations.map((a) => ({
    service: a.service,
    amountPerCadence: a.amountPerCadence,
  })),
});
const subsidyTerms = (s: SafetyNetSubsidyPolicy) => ({
  minimumBalance: s.minimumBalance,
  maxSubsidy: s.maxSubsidy,
});
/**
 * The setting in force for a standing lever, as the action that would set it to what it is now,
 * at its current revision. Undefined for one-off actions (pay, control-resource) or when the
 * setting does not exist in this town.
 */
export function standingSetting(
  w: WorldProjection,
  kind: PublicAction['kind'],
  policies?: StandingPolicies,
): Standing | undefined {
  const g = w.governance,
    revision = g?.revision ?? 0;
  switch (kind) {
    case 'set-tax': {
      const t = g?.tax ?? policies?.tax;
      return t && { revision, action: { kind, expectedRevision: revision, terms: taxTerms(t) } };
    }
    case 'set-budget': {
      const b = g?.publicBudget ?? policies?.publicBudget;
      return b && { revision, action: { kind, expectedRevision: revision, terms: budgetTerms(b) } };
    }
    case 'set-subsidy': {
      const s = g?.subsidy;
      return (
        s && { revision, action: { kind, expectedRevision: revision, terms: subsidyTerms(s) } }
      );
    }
    case 'set-housing': {
      const r = w.publicHousing?.revisions.at(-1);
      return (
        r && {
          revision: r.revision,
          action: { kind, expectedRevision: r.revision, terms: structuredClone(r.terms) },
        }
      );
    }
    case 'set-employment': {
      const r = w.publicEmployment?.revisions.at(-1);
      return (
        r && {
          revision: r.revision,
          action: { kind, expectedRevision: r.revision, terms: structuredClone(r.terms) },
        }
      );
    }
    case 'set-bank': {
      const b = w.publicBank;
      return (
        b && {
          revision: b.revision,
          action: { kind, expectedRevision: b.revision, terms: { ...b.terms } },
        }
      );
    }
    case 'set-relief': {
      const c = w.publicRelief?.current;
      return (
        c && {
          revision: c.revision,
          action: { kind, expectedRevision: c.revision, terms: { ...c.terms } },
        }
      );
    }
    case 'set-logistics': {
      const c = w.residentLogistics?.current;
      return (
        c && {
          revision: c.revision,
          action: { kind, expectedRevision: c.revision, terms: structuredClone(c.terms) },
        }
      );
    }
    case 'set-sector-tax':
    case 'set-town-rule':
    case 'set-state-owned': {
      const proposals = w.publicGovernance?.authority.proposals ?? {};
      const acts = w.publicGovernance?.authority.offices?.acts;
      const revision = publicParameterRevision(proposals, kind, acts);
      const rules = kind === 'set-town-rule' ? readTownRulesState(w)?.rules : undefined;
      if (rules !== undefined)
        return {
          revision,
          action: {
            kind: 'set-town-rule',
            expectedRevision: revision,
            terms: {
              version: TOWN_RULE_SET_VERSION,
              values: Object.fromEntries(
                Object.values(rules).map(({ ruleId, value }) => [ruleId, structuredClone(value)]),
              ),
            },
          },
        };
      const owned = kind === 'set-state-owned' ? standingStateOwnedTerms(w) : undefined;
      if (owned !== undefined)
        return {
          revision,
          action: { kind: 'set-state-owned', expectedRevision: revision, terms: owned },
        };
      const action = standingPublicParameterAction(proposals, kind, acts);
      return action && { revision, action };
    }
    default:
      return undefined;
  }
}
/** What a decision comes to on what stands now: the thing it changes, the rest as others left it. */
export function onWhatStands(w: WorldProjection, action: PublicAction): PublicAction {
  const standing = standingSetting(w, action.kind);
  const { proposals = {}, offices } = w.publicGovernance?.authority ?? {};
  // A setting nobody has changed yet stands as the town was founded with it, as the action has it.
  return onStandingTerms(
    action,
    standing ?? {
      revision:
        action.kind === 'set-town-rule' || action.kind === 'set-sector-tax'
          ? publicParameterRevision(proposals, action.kind, offices?.acts)
          : (w.governance?.revision ?? 0),
    },
  );
}
/**
 * What invalidating an office act restores. A one-off act (pay, control-resource) restores
 * nothing: a payment already made is not clawed back. A standing setting returns to what the act
 * replaced, provided the setting is still the one the act set; once anything changed it since,
 * the act is superseded and residents change the setting directly instead.
 */
export function officeActRestoration(
  w: WorldProjection,
  act: PublicOfficeAct,
  policies?: StandingPolicies,
): { accepted: true; action?: PublicAction } | { accepted: false; reason: RefusalReason } {
  // A published act that never took effect leaves nothing to restore.
  if (act.status === 'pending-notice') return { accepted: true };
  if (act.status !== 'in-force')
    return { accepted: false, reason: 'public-invalidation-target-not-current' };
  if (!act.replaced)
    // A standing setting that did not exist before the act (a town's first subsidy) has no
    // earlier value to return to: residents change it directly instead.
    // A payment is not undone: the money it moved stays where it went.
    return act.action.kind === 'pay'
      ? { accepted: true }
      : { accepted: false, reason: 'public-office-act-nothing-to-restore' };
  const now = standingSetting(w, act.action.kind, policies);
  if (!now || !stillStands(act.action, now.action))
    return { accepted: false, reason: 'public-office-act-superseded' };
  return {
    accepted: true,
    action: onWhatStands(w, {
      ...act.replaced,
      expectedRevision: now.revision,
      ...('change' in act.action ? { change: act.action.change } : {}),
    } as PublicAction),
  };
}

/** Whether anything is due at the current instant: a boundary, or a holder who has died. */
export function publicOfficesSettledEvent(input: {
  readonly projection: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
}): WorldEvent | undefined {
  const w = input.projection,
    offices = w.publicGovernance?.authority.offices;
  if (!offices) return undefined;
  const settlement = decidePublicOfficesSettlement(offices, w.clock.now, facts(w));
  if (!settlement) return undefined;
  return createEventEnvelope({
    id: input.requestId,
    simulationId: input.simulationId,
    sequence: input.nextSequence,
    occurredAt: w.clock.now,
    type: 'PublicOfficesSettled' as const,
    payload: {
      settlement,
      transactions: salaryTransactions(input.requestId, settlement),
    } satisfies PublicOfficesSettledPayload,
  });
}
function facts(w: WorldProjection) {
  return { alive: (id: string) => Object.hasOwn(w.agents, id), treasury: w.treasury ?? 0 };
}
function salaryTransactions(eventId: string, s: PublicOfficesSettlement): AccountingTransaction[] {
  return s.salaries
    .filter((p) => p.paid > 0)
    .map((p) =>
      createMoneyTransfer({
        transactionId: `${eventId}:salary:${p.officeId}`,
        reason: 'public-office-salary',
        from: economicAccount('treasury', 'public-treasury'),
        to: economicAccount('agent', p.residentId),
        amount: p.paid,
      }),
    );
}
/** Re-decides the settlement on the pre-state as proof; then moves exactly the salaries it paid. */
export function applyPublicOfficesSettledProjection(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type !== 'PublicOfficesSettled') return undefined;
  const gov = w.publicGovernance,
    offices = gov?.authority.offices;
  if (!gov || !offices || e.occurredAt !== w.clock.now)
    throw Error('invalid-public-offices-settlement');
  const expected = decidePublicOfficesSettlement(offices, w.clock.now, facts(w));
  if (
    !expected ||
    !publicEqual(expected, e.payload.settlement) ||
    !publicEqual(salaryTransactions(e.id, expected), e.payload.transactions)
  )
    throw Error('public-offices-settlement-proof-mismatch');
  let treasury = w.treasury ?? 0;
  const agents = { ...w.agents };
  for (const p of expected.salaries) {
    if (p.paid <= 0) continue;
    const agent = agents[p.residentId];
    if (!agent || treasury < p.paid) throw Error('public-offices-settlement-proof-mismatch');
    treasury -= p.paid;
    agents[p.residentId] = { ...agent, balance: agent.balance + p.paid };
  }
  return {
    ...w,
    agents,
    ...(w.treasury === undefined ? {} : { treasury }),
    publicGovernance: {
      ...gov,
      authority: { ...gov.authority, offices: applyPublicOfficesSettlement(offices, expected) },
    },
  };
}
