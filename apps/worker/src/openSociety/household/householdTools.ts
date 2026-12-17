import type { OpenToolDefinition } from '@aivilization/agent-runtime';
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  applyWorldEvent,
  residentCommerceEvent,
  validateHouseholdCareTransfer,
  enableResidentSuccessionEvent,
  enableResidentSuccessionPersonalCashEvent,
  residentSuccessionArrangementEvent,
  type WorldEvent,
} from '@aivilization/world';
import type { ToolExecution } from '../informationTools';
import { ToolRefusal, numberArg, stringArg } from '../arguments';
import { choice, integer, number, text, tool } from '../capabilitySchema';
import type { OpenSocietyState } from '../types';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { renqingEnabled } from '../renqing/renqingViews';
import {
  activeKinIdsOf,
  activeKinOf,
  activePartnersOf,
  activePartnershipsOf,
  agreementsOf,
  applyHouseholdEvent,
  isRegisteredFamily,
  membersOfHousehold,
  sortedPair,
} from './householdRegistry';
import {
  assertCostShareTerms,
  assertPaymentLimitTerms,
  careRemaining,
  householdCents,
  maxDebitCents,
  planHouseholdSettlements,
} from './householdSettlement';
import type {
  HouseholdAgreement,
  HouseholdAgreementKind,
  HouseholdEvent,
  HouseholdRegistryState,
  HouseholdKin,
  HouseholdPartnership,
  HouseholdProposal,
} from './householdTypes';

const countsAgainstPartnerLimit = (state: OpenSocietyState, id: string) => {
  const registry = state.households;
  if (registry === undefined) return 0;
  return activePartnersOf(
    registry,
    id,
    (other) => state.residents[other] !== undefined && state.world.agents[other] !== undefined,
  ).length;
};

/**
 * Shared precondition for `household.propose`, used by both `executeHouseholdTool` and the family
 * affordance provider so the menu never offers a proposal the domain tool will reject.
 */
export function householdProposeRefusal(
  state: OpenSocietyState,
  actorId: string,
  kind: 'partner' | 'kin',
  counterpartId: string,
): string | undefined {
  const registry = state.households;
  const policy = state.household;
  if (registry === undefined || policy === undefined) return 'household-not-enabled';
  if (counterpartId === actorId) return 'household-cannot-propose-to-self';
  if (
    state.residents[counterpartId] === undefined ||
    state.world.agents[counterpartId] === undefined
  )
    return 'household-resident-not-found';
  // Minors and infants cannot legally enter partnership or accept household registration proposals
  // (`legalCapacityOf !== 'full'` blocks `household.propose` and `household.accept`).
  if (
    legalCapacityOf(state, actorId) !== 'full' ||
    legalCapacityOf(state, counterpartId) !== 'full'
  )
    return kind === 'partner' ? 'household-partner-adult-only' : 'household-counterpart-adult-only';
  if (kind === 'partner') {
    if (
      countsAgainstPartnerLimit(state, actorId) >= policy.maxPartners ||
      countsAgainstPartnerLimit(state, counterpartId) >= policy.maxPartners
    )
      return 'household-partner-limit';
    if (activePartnersOf(registry, actorId).includes(counterpartId))
      return 'household-partnership-already-active';
  } else if (activeKinIdsOf(registry, actorId).includes(counterpartId)) {
    return 'household-kin-already-active';
  }
  return undefined;
}

/**
 * Stage 2 household tools (`household-registry-v1`). Propose, accept, end and the signed
 * agreements live here; every membership change needs both sides (or one side ending), never an
 * automatic link. The live catalogue stays `open-capabilities-v90`; `HOUSEHOLD_TOOLS_V1` is
 * exported for Wave 2 to spread into the shared catalogue and declarations. `HOUSEHOLD_TOOLS`
 * remains empty, so no snapshot or prompt changes in Wave 1.
 *
 * Evidence level: `脚本`.
 */

const KIND = ['partner', 'kin'] as const;
const AGREEMENT_KIND = ['cost-share', 'care', 'payment-limit'] as const;

export const HOUSEHOLD_TOOLS_V1: readonly OpenToolDefinition[] = [
  tool(
    'household.propose',
    'Propose a partnership or kin link to one other resident. This changes nothing until that person accepts this exact proposal; no affection score, match or automatic link is created.',
    true,
    {
      kind: choice(KIND),
      counterpartId: text('The other resident', 96),
    },
    ['kind', 'counterpartId'],
  ),
  tool(
    'household.accept',
    'Accept one pending household proposal at its exact revision. Only the named counterpart can accept, and this is the moment the relationship becomes active (subject to the partner limit).',
    true,
    {
      proposalId: text('Pending proposal ID', 200),
      expectedRevision: integer('The proposal revision you read'),
    },
    ['proposalId', 'expectedRevision'],
  ),
  tool(
    'household.withdraw',
    'Withdraw your own pending household proposal. It was never active, so nothing else changes.',
    true,
    {
      proposalId: text('Pending proposal ID', 200),
      expectedRevision: integer('The proposal revision you read'),
    },
    ['proposalId', 'expectedRevision'],
  ),
  tool(
    'household.end',
    'End a partnership or kin relationship you belong to, immediately and alone. Agreements attached to it end at the same time; amounts already due settle first.',
    true,
    { householdId: text('Partnership or kin ID', 200) },
    ['householdId'],
  ),
  tool(
    'household.relations',
    'Read the active registered partnerships and kin links of a resident (a verifiable registration fact). Agreement amounts and care details are never shown here; use household.agreements for your own.',
    false,
    { residentId: text('Resident to read; leave out for your own', 96) },
    [],
  ),
  tool(
    'household.agreements',
    'Read the exact terms, signatures, settled periods and remaining cap of your own household agreements. Another resident’s agreement details are private.',
    false,
    {
      agreementId: text('Optional exact agreement ID', 200),
      offset: integer('Pagination offset'),
      limit: integer('Page size', 30),
    },
    [],
  ),
  tool(
    'household.agree',
    'Propose a signed term inside an active partnership or kin link. A cost share splits a written amount by the stated share; a payment limit bounds what one member may advance for the other; a care agreement records the care arrangement itself.',
    true,
    {
      householdId: text('Active partnership or kin ID', 200),
      kind: choice(AGREEMENT_KIND),
      amount: number(
        'For a cost share: total of one period; for a payment limit: optional amount per period',
      ),
      dueAt: integer('First due simulation time (milliseconds)'),
      intervalMs: integer('Optional period length; absent means one period'),
      share: number('Cost share only: your fraction of the amount, from 0 to 1'),
      cap: number('Payment limit only: the most you may advance in total'),
    },
    ['householdId', 'kind'],
  ),
  tool(
    'household.sign',
    'Sign a proposed household agreement at its exact revision. It becomes active only when every member has signed; a later revision needs a fresh signature.',
    true,
    {
      agreementId: text('Proposed agreement ID', 200),
      expectedRevision: integer('The agreement revision you read'),
    },
    ['agreementId', 'expectedRevision'],
  ),
  tool(
    'household.revoke',
    'End a household agreement you are party to. Amounts already due settle under the existing rules; future periods stop.',
    true,
    {
      agreementId: text('Active agreement ID', 200),
      expectedRevision: integer('The agreement revision you read'),
    },
    ['agreementId', 'expectedRevision'],
  ),
  tool(
    'household.will',
    'Write or answer your own succession instruction: a personal-cash gift with a beneficiary and executor who must independently accept, a revise/withdraw at the exact revision, or a read of the arrangements you are party to. Cash is paid first at death up to its written maximum, then the household order. Only a town with household settlement and vitality enables it.',
    true,
    {
      command: {
        type: 'object',
        description:
          'SuccessionCommand JSON: {type:"create",terms:{...}} | {type:"revise",terms:{...},expectedRevision} | {type:"respond",id,expectedRevision,termsRevision,role:"executor"|"beneficiary",accept} | {type:"withdraw",id,expectedRevision}. Omit to list your arrangements.',
      },
    },
    [],
  ),
  tool(
    'household.care',
    'Voluntarily advance money for a registered family member’s medical or living cost. If you signed a payment-limit agreement with them, the payment is clamped to what remains of its cap; it never exceeds the cap.',
    true,
    {
      patientId: text('The registered family member', 96),
      amount: number('How much you choose to advance'),
    },
    ['patientId', 'amount'],
  ),
];

function requireHouseholds(state: OpenSocietyState): asserts state is OpenSocietyState & {
  readonly household: NonNullable<OpenSocietyState['household']>;
  readonly households: NonNullable<OpenSocietyState['households']>;
} {
  if (!state.household || !state.households) throw new ToolRefusal('household-not-enabled');
}

function requireActiveResident(state: OpenSocietyState, id: string): void {
  if (state.world.agents[id] === undefined)
    throw new ToolRefusal('household-resident-not-available');
}

function proposalEvent(proposal: HouseholdProposal): HouseholdEvent {
  return { type: 'HouseholdProposed', proposal };
}

function endEvents(
  state: OpenSocietyState & { readonly households: NonNullable<OpenSocietyState['households']> },
  id: string,
  actorId: string,
  at: number,
): readonly HouseholdEvent[] {
  const agreementIds = Object.values(state.households.agreements)
    .filter((a) => a.status !== 'ended' && a.householdId === id)
    .map((a) => a.id)
    .sort();
  const partnership = state.households.partnerships[id];
  if (partnership !== undefined) {
    if (partnership.status !== 'active' || !partnership.memberIds.includes(actorId))
      throw new ToolRefusal('household-partnership-not-active-or-not-yours');
    return [
      {
        type: 'HouseholdPartnershipEnded',
        partnershipId: id,
        previousRevision: partnership.revision,
        actorId,
        at,
        agreementIds,
      },
    ];
  }
  const kin = state.households.kin[id];
  if (kin === undefined) throw new ToolRefusal('household-not-found');
  if (kin.status !== 'active' || !kin.memberIds.includes(actorId))
    throw new ToolRefusal('household-kin-not-active-or-not-yours');
  return [
    {
      type: 'HouseholdKinEnded',
      kinId: id,
      previousRevision: kin.revision,
      actorId,
      at,
      agreementIds,
    },
  ];
}

function commitEvent(state: OpenSocietyState, event: HouseholdEvent): ToolExecution {
  applyHouseholdEvent(state.households!, event);
  return { data: { event }, effects: { householdEvents: [event] } };
}

function describeAgreement(state: OpenSocietyState, agreement: HouseholdAgreement): unknown {
  const settlements = Object.values(state.households?.settlements ?? {})
    .filter((s) => s.agreementId === agreement.id)
    .sort((a, b) => a.period - b.period);
  const payments = Object.values(state.households?.carePayments ?? {})
    .filter((p) => p.agreementId === agreement.id)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  return {
    agreement,
    settledPeriods: state.households?.settledPeriods?.[agreement.id] ?? 0,
    ...(agreement.kind === 'payment-limit'
      ? { remainingCap: careRemaining(state.households!, agreement) }
      : {}),
    settlements: settlements.map((s) => ({
      id: s.id,
      period: s.period,
      dueAt: s.dueAt,
      lines: s.lines,
    })),
    carePayments: payments.map((p) => ({
      id: p.id,
      amount: p.amount,
      at: p.at,
      reason: p.reason,
    })),
  };
}

/**
 * Drains every due period of the named agreements in one effects batch. A single plan is bounded
 * to 1,000 periods; ending a long-running agreement must not silently drop later periods, so each
 * batch is applied to the working world and registry before the next one.
 */
function drainDueAgreements(input: {
  readonly state: OpenSocietyState;
  readonly registry: HouseholdRegistryState;
  readonly at: number;
  readonly manifest: {
    readonly simulationId: string;
    readonly enabledG2Features?: readonly string[];
  };
  readonly requestId: string;
  readonly agreementIds: readonly string[];
}) {
  let world = input.state.world;
  let registry = input.registry;
  const worldEvents: WorldEvent[] = [];
  const householdEvents: HouseholdEvent[] = [];
  let nextSequence = input.state.worldSequence + 1;
  let complete = false;
  for (let batch = 0; batch < 10_000; batch += 1) {
    const plan = planHouseholdSettlements({
      world,
      registry,
      at: input.at,
      simulationId: input.manifest.simulationId,
      requestId: `${input.requestId}:due:${batch}`,
      nextSequence,
      agreementIds: input.agreementIds,
      legacyCostShare: input.manifest.enabledG2Features?.includes('recurring-payments-v1') !== true,
    });
    if (!plan.worldEvents.length && !plan.householdEvents.length) {
      complete = true;
      break;
    }
    for (const event of plan.worldEvents) world = applyWorldEvent(world, event);
    for (const event of plan.householdEvents) registry = applyHouseholdEvent(registry, event);
    worldEvents.push(...plan.worldEvents);
    householdEvents.push(...plan.householdEvents);
    nextSequence += plan.worldEvents.length;
  }
  if (!complete) throw new ToolRefusal('household-settlement-backlog-unresolved');
  return { worldEvents, householdEvents };
}

export function executeHouseholdTool(
  state: OpenSocietyState,
  manifest: { readonly simulationId: string; readonly enabledG2Features?: readonly string[] },
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
  requestId: string,
): ToolExecution {
  requireHouseholds(state);
  const at = state.world.clock.now;
  const registry = state.households;
  const policy = state.household;

  if (name === 'household.relations') {
    const residentId = stringArg(args, 'residentId', actorId);
    requireActiveResident(state, residentId);
    const self = residentId === actorId;
    return {
      data: {
        residentId,
        partners: activePartnershipsOf(registry, residentId).map((p) => ({
          id: p.id,
          partnerId: p.memberIds.find((id) => id !== residentId),
          since: p.since,
        })),
        kin: activeKinOf(registry, residentId).map((k) => ({
          id: k.id,
          memberIds: k.memberIds.filter((id) => id !== residentId),
          registeredAt: k.registeredAt,
        })),
        ...(self
          ? {
              pendingProposals: Object.values(registry.proposals)
                .filter((p) => p.status === 'pending' && p.counterpartId === actorId)
                .sort((a, b) => (a.id < b.id ? -1 : 1))
                .map((p) => ({ id: p.id, kind: p.kind, from: p.proposerId, at: p.at })),
            }
          : {}),
      },
      effects: {},
    };
  }

  if (name === 'household.agreements') {
    const agreementId = stringArg(args, 'agreementId');
    if (agreementId) {
      const agreement = registry.agreements[agreementId];
      // Another member's agreement is not disclosed, not even its existence.
      if (!agreement || !agreement.memberIds.includes(actorId))
        throw new ToolRefusal('household-agreement-not-found');
      return { data: describeAgreement(state, agreement), effects: {} };
    }
    const all = agreementsOf(registry, actorId);
    const offset = numberArg(args, 'offset');
    const limit = Math.min(numberArg(args, 'limit', 10), 30);
    return {
      data: {
        total: all.length,
        offset,
        items: all.slice(offset, offset + limit).map((a) => describeAgreement(state, a)),
        nextOffset: offset + limit < all.length ? offset + limit : null,
      },
      effects: {},
    };
  }

  const centsOrRefuse = (value: number, error: string) => {
    try {
      return householdCents(value, error);
    } catch {
      throw new ToolRefusal(error);
    }
  };
  const termsOrRefuse = (check: () => void) => {
    try {
      check();
    } catch (error) {
      throw new ToolRefusal(error instanceof Error ? error.message : 'invalid-household-terms');
    }
  };

  if (name === 'household.propose') {
    const kind = stringArg(args, 'kind');
    if (kind !== 'partner' && kind !== 'kin') throw new ToolRefusal('invalid-household-kind');
    const counterpartId = stringArg(args, 'counterpartId');
    const refusal = householdProposeRefusal(state, actorId, kind, counterpartId);
    if (refusal !== undefined) throw new ToolRefusal(refusal);
    const proposal: HouseholdProposal = {
      id: `proposal-${requestId}`,
      kind: kind === 'partner' ? 'partnership' : 'kin',
      proposerId: actorId,
      counterpartId,
      revision: 1,
      at,
      status: 'pending',
    };
    const execution = commitEvent(state, proposalEvent(proposal));
    return { data: { proposal }, effects: execution.effects };
  }

  if (name === 'household.withdraw') {
    const proposalId = stringArg(args, 'proposalId');
    const expectedRevision = numberArg(args, 'expectedRevision');
    const proposal = registry.proposals[proposalId];
    if (!proposal) throw new ToolRefusal('household-proposal-not-found');
    if (proposal.proposerId !== actorId) throw new ToolRefusal('household-proposer-only-withdraw');
    if (proposal.status !== 'pending' || proposal.revision !== expectedRevision)
      throw new ToolRefusal('household-proposal-revision-conflict');
    const event: HouseholdEvent = {
      type: 'HouseholdProposalWithdrawn',
      proposalId,
      previousRevision: proposal.revision,
      actorId,
      at,
    };
    applyHouseholdEvent(registry, event);
    return { data: { proposalId, withdrawn: true }, effects: { householdEvents: [event] } };
  }

  if (name === 'household.accept') {
    const proposalId = stringArg(args, 'proposalId');
    const expectedRevision = numberArg(args, 'expectedRevision');
    const proposal = registry.proposals[proposalId];
    if (!proposal) throw new ToolRefusal('household-proposal-not-found');
    if (proposal.counterpartId !== actorId)
      throw new ToolRefusal('household-counterpart-only-accepts');
    if (proposal.status !== 'pending' || proposal.revision !== expectedRevision)
      throw new ToolRefusal('household-proposal-revision-conflict');
    requireActiveResident(state, proposal.proposerId);
    if (proposal.kind === 'partnership') {
      if (
        legalCapacityOf(state, proposal.proposerId) !== 'full' ||
        legalCapacityOf(state, actorId) !== 'full'
      )
        throw new ToolRefusal('household-partner-adult-only');
      if (
        countsAgainstPartnerLimit(state, proposal.proposerId) >= policy.maxPartners ||
        countsAgainstPartnerLimit(state, actorId) >= policy.maxPartners
      )
        throw new ToolRefusal('household-partner-limit');
      const partnership: HouseholdPartnership = {
        id: `partnership-${proposal.id}`,
        memberIds: sortedPair(proposal.proposerId, proposal.counterpartId),
        since: at,
        revision: 1,
        status: 'active',
      };
      const event: HouseholdEvent = {
        type: 'HouseholdPartnershipAccepted',
        proposalId,
        proposalRevision: proposal.revision,
        actorId,
        at,
        partnership,
      };
      applyHouseholdEvent(registry, event);
      return { data: { partnership }, effects: { householdEvents: [event] } };
    }
    const kin: HouseholdKin = {
      id: `kin-${proposal.id}`,
      memberIds: sortedPair(proposal.proposerId, proposal.counterpartId),
      registeredAt: at,
      revision: 1,
      status: 'active',
    };
    const event: HouseholdEvent = {
      type: 'HouseholdKinAccepted',
      proposalId,
      proposalRevision: proposal.revision,
      actorId,
      at,
      kin,
    };
    applyHouseholdEvent(registry, event);
    return { data: { kin }, effects: { householdEvents: [event] } };
  }

  if (name === 'household.end') {
    const householdId = stringArg(args, 'householdId');
    const events = endEvents(state, householdId, actorId, at);
    const end = events[0]!;
    const agreementIds =
      end.type === 'HouseholdPartnershipEnded' || end.type === 'HouseholdKinEnded'
        ? end.agreementIds
        : [];
    // Amounts already due under the dependent agreements settle first, in this same commit;
    // ending never erases a debt that had already fallen due.
    const due = agreementIds.length
      ? drainDueAgreements({
          state,
          registry,
          at,
          manifest,
          requestId: `${requestId}:due`,
          agreementIds,
        })
      : { worldEvents: [], householdEvents: [] };
    let working = registry;
    for (const event of [...due.householdEvents, ...events])
      working = applyHouseholdEvent(working, event);
    return {
      data: {
        ended: householdId,
        settledPeriods: due.householdEvents.filter((e) => e.type === 'HouseholdAgreementSettled')
          .length,
      },
      effects: {
        worldEvents: due.worldEvents,
        householdEvents: [...due.householdEvents, ...events],
      },
    };
  }

  if (name === 'household.agree') {
    const householdId = stringArg(args, 'householdId');
    const kind = stringArg(args, 'kind') as HouseholdAgreementKind;
    if (!AGREEMENT_KIND.includes(kind)) throw new ToolRefusal('invalid-household-agreement-kind');
    const members = membersOfHousehold(registry, householdId);
    const household = registry.partnerships[householdId] ?? registry.kin[householdId];
    if (!members || !household || household.status !== 'active')
      throw new ToolRefusal('household-agreement-needs-active-household');
    if (!members.includes(actorId)) throw new ToolRefusal('household-agreement-members-only');
    if (members.length !== 2) throw new ToolRefusal('household-agreement-two-members-required');
    const other = members.find((id) => id !== actorId)!;
    const terms: Record<string, number> = {};
    if (kind === 'cost-share') {
      if (manifest.enabledG2Features?.includes('recurring-payments-v1') === true)
        throw new ToolRefusal('household-cost-share-retired');
      if (args.dueAt === undefined) throw new ToolRefusal('household-cost-share-due-required');
      const amount = numberArg(args, 'amount');
      const dueAt = numberArg(args, 'dueAt');
      const share = numberArg(args, 'share');
      if (!(Number.isFinite(share) && share >= 0 && share <= 1))
        throw new ToolRefusal('invalid-household-share');
      centsOrRefuse(amount, 'household-cost-share-amount-not-cents');
      if (args.intervalMs !== undefined) terms.intervalMs = numberArg(args, 'intervalMs');
      terms.amount = amount;
      terms.amountCents = centsOrRefuse(amount, 'household-cost-share-amount-not-cents');
      terms.dueAt = dueAt;
      terms[`share:${actorId}`] = share;
      terms[`share:${other}`] = 1 - share;
      termsOrRefuse(() => assertCostShareTerms(terms, members));
    } else if (kind === 'payment-limit') {
      const cap = numberArg(args, 'cap');
      terms.cap = cap;
      terms.capCents = centsOrRefuse(cap, 'household-payment-limit-cap-not-cents');
      if (args.amount !== undefined) {
        const amount = numberArg(args, 'amount');
        terms.amount = amount;
        terms.amountCents = centsOrRefuse(amount, 'household-payment-limit-amount-not-cents');
      }
      if (args.dueAt !== undefined) terms.dueAt = numberArg(args, 'dueAt');
      if (args.intervalMs !== undefined) terms.intervalMs = numberArg(args, 'intervalMs');
      terms[`payer:${actorId}`] = 1;
      terms[`patient:${other}`] = 1;
      termsOrRefuse(() => assertPaymentLimitTerms(terms, members));
    } else if (args.dueAt !== undefined) terms.dueAt = numberArg(args, 'dueAt');
    const agreement: HouseholdAgreement = {
      id: `agreement-${requestId}`,
      kind,
      memberIds: members,
      terms,
      signedAt: at,
      revision: 1,
      status: 'proposed',
      signedBy: [actorId],
      householdId,
    };
    const event: HouseholdEvent = { type: 'HouseholdAgreementProposed', agreement };
    applyHouseholdEvent(registry, event);
    return { data: { agreement }, effects: { householdEvents: [event] } };
  }

  if (name === 'household.sign') {
    const agreementId = stringArg(args, 'agreementId');
    const expectedRevision = numberArg(args, 'expectedRevision');
    const agreement = registry.agreements[agreementId];
    if (!agreement || !agreement.memberIds.includes(actorId))
      throw new ToolRefusal('household-agreement-not-found');
    if (agreement.status !== 'proposed' || agreement.revision !== expectedRevision)
      throw new ToolRefusal('household-agreement-revision-conflict');
    const event: HouseholdEvent = {
      type: 'HouseholdAgreementSigned',
      agreementId,
      previousRevision: agreement.revision,
      actorId,
      at,
    };
    const next = applyHouseholdEvent(registry, event);
    return {
      data: { agreement: next.agreements[agreementId] },
      effects: { householdEvents: [event] },
    };
  }

  if (name === 'household.revoke') {
    const agreementId = stringArg(args, 'agreementId');
    const expectedRevision = numberArg(args, 'expectedRevision');
    const agreement = registry.agreements[agreementId];
    if (!agreement || !agreement.memberIds.includes(actorId))
      throw new ToolRefusal('household-agreement-not-found');
    if (agreement.revision !== expectedRevision)
      throw new ToolRefusal('household-agreement-revision-conflict');
    const due = drainDueAgreements({
      state,
      registry,
      at,
      manifest,
      requestId: `${requestId}:due`,
      agreementIds: [agreementId],
    });
    const event: HouseholdEvent = {
      type: 'HouseholdAgreementEnded',
      agreementId,
      previousRevision: agreement.revision,
      actorId,
      at,
      reason: 'member-ended',
    };
    let working = registry;
    for (const x of [...due.householdEvents, event]) working = applyHouseholdEvent(working, x);
    return {
      data: { agreementId, ended: true },
      effects: { worldEvents: due.worldEvents, householdEvents: [...due.householdEvents, event] },
    };
  }

  if (name === 'household.will') {
    if (state.world.residentVitality === undefined || state.household === undefined)
      throw new ToolRefusal('succession-household-vitality-required');
    const command = args.command;
    if (command === undefined) {
      const arrangements = Object.values(
        state.world.residentExits?.arrangements?.arrangements ?? {},
      )
        .filter((arrangement) =>
          [arrangement.ownerId, arrangement.executorId, arrangement.beneficiaryId].includes(
            actorId,
          ),
        )
        .sort((a, b) => a.id.localeCompare(b.id, 'en'))
        .map((arrangement) => ({
          id: arrangement.id,
          ownerId: arrangement.ownerId,
          executorId: arrangement.executorId,
          beneficiaryId: arrangement.beneficiaryId,
          status: arrangement.status,
          revision: arrangement.revision,
          termsRevision: arrangement.termsRevision,
          text: arrangement.text,
          acceptBy: arrangement.acceptBy,
          expiresAt: arrangement.expiresAt,
          executionWindowMs: arrangement.executionWindowMs,
          createdAt: arrangement.createdAt,
          termsAt: arrangement.termsAt,
          at: arrangement.at,
          ownershipAtConsent: arrangement.ownershipAtConsent,
          ...(arrangement.trigger === undefined ? {} : { trigger: arrangement.trigger }),
          bindings: arrangement.bindings.map((binding) => ({
            kind: binding.kind,
            id: binding.id,
            duty: binding.duty,
            maximumAmountCents: binding.maximumAmountCents,
          })),
          consents: arrangement.consents,
        }));
      return { data: { arrangements }, effects: {} };
    }
    if (command === null || typeof command !== 'object' || Array.isArray(command))
      throw new ToolRefusal('invalid-succession-command');
    let world = state.world;
    const worldEvents: WorldEvent[] = [];
    if (world.successionControlExecutions === undefined) {
      const enable = enableResidentSuccessionEvent({
        projection: world,
        simulationId: manifest.simulationId,
        requestId: `${requestId}:enable`,
        nextSequence: state.worldSequence + 1,
        personalCash: true,
        compatibleWithExits: true,
      });
      world = applyWorldEvent(world, enable);
      worldEvents.push(enable);
    } else if (world.successionControlExecutions.personalCash !== true) {
      const enableCash = enableResidentSuccessionPersonalCashEvent({
        projection: world,
        simulationId: manifest.simulationId,
        requestId: `${requestId}:enable-cash`,
        nextSequence: state.worldSequence + 1,
      });
      world = applyWorldEvent(world, enableCash);
      worldEvents.push(enableCash);
    }
    const decision = residentSuccessionArrangementEvent({
      projection: world,
      simulationId: manifest.simulationId,
      requestId,
      nextSequence: state.worldSequence + 1 + worldEvents.length,
      actorId,
      command: command as Parameters<typeof residentSuccessionArrangementEvent>[0]['command'],
    });
    if (!decision.accepted) throw new ToolRefusal(decision.reason);
    worldEvents.push(...decision.events);
    return {
      data: {
        accepted: true,
        command: (command as { type?: string }).type ?? 'unknown',
        eventIds: decision.events.map((event) => event.id),
      },
      effects: { worldEvents },
    };
  }

  if (name === 'household.care') {
    const patientId = stringArg(args, 'patientId');
    const requestedCents = centsOrRefuse(
      numberArg(args, 'amount'),
      'household-care-amount-not-cents',
    );
    if (patientId === actorId) throw new ToolRefusal('household-care-not-self');
    requireActiveResident(state, patientId);
    if (state.childhood !== undefined && state.lifeCourse?.residents[patientId]?.brain === 'none') {
      const wardLoc = state.world.agents[patientId]?.locationId;
      const locName =
        wardLoc !== null && wardLoc !== undefined
          ? (state.world.locations[wardLoc]?.name ?? wardLoc)
          : '未知地点';
      const where =
        wardLoc !== null && wardLoc !== undefined
          ? locName === wardLoc
            ? wardLoc
            : `${locName}（${wardLoc}）`
          : '未知地点';
      throw new ToolRefusal('ward-cannot-spend-money', {
        wardId: patientId,
        ...(wardLoc === null || wardLoc === undefined ? {} : { wardLocationId: wardLoc }),
        hint: `孩子（${patientId}）不会自己花钱买饭，垫钱进孩子户头喂不上。孩子现在在 ${where}：请带食物到孩子身边给吃的，或在孩子身边由日常照料自动喂。`,
      });
    }
    if (!isRegisteredFamily(registry, actorId, patientId))
      throw new ToolRefusal('household-care-not-family');
    const agreement = Object.values(registry.agreements)
      .filter(
        (a) =>
          a.kind === 'payment-limit' &&
          a.status === 'active' &&
          a.memberIds.includes(actorId) &&
          a.memberIds.includes(patientId) &&
          a.terms[`payer:${actorId}`] === 1 &&
          a.terms[`patient:${patientId}`] === 1,
      )
      .sort((a, b) => (a.id < b.id ? -1 : 1))[0];
    const balance = state.world.agents[actorId]!.balance;
    const balanceCents = maxDebitCents(balance);
    if (requestedCents > balanceCents)
      throw new ToolRefusal('household-care-payment-requires-funds');
    let amountCents = requestedCents;
    if (agreement) {
      const remainingCents = centsOrRefuse(
        careRemaining(registry, agreement),
        'household-payment-limit-cap-not-cents',
      );
      if (remainingCents <= 0) throw new ToolRefusal('household-payment-limit-exhausted');
      amountCents = Math.min(amountCents, remainingCents);
    }
    if (!(amountCents > 0)) throw new ToolRefusal('household-care-payment-requires-funds');
    const amount = amountCents;
    let worldEvents: readonly WorldEvent[];
    if (renqingEnabled(manifest)) {
      // New towns replace the balance-only event with an ordinary payment transfer with purpose
      // `family`, so the ledger and both receipts see it through the same accounting transaction
      // as every other payment. Old towns keep their historical event and replay bytes.
      if (state.world.residentCommerce === undefined) throw new ToolRefusal('commerce-not-enabled');
      const paid = residentCommerceEvent({
        projection: state.world,
        actorId,
        command: {
          type: 'payments.transfer',
          targetId: patientId,
          amount,
          note: `家用/看病：${patientId}`,
          purpose: 'family',
        },
        requestId: `${requestId}:care`,
        simulationId: manifest.simulationId,
        nextSequence: state.worldSequence + 1,
      });
      if (!paid.accepted) throw new ToolRefusal(`household-care:${paid.reason}`);
      worldEvents = paid.events;
    } else {
      const patientBalance = state.world.agents[patientId]!.balance;
      const checked = validateHouseholdCareTransfer(balance, patientBalance, amount);
      if (!checked.ok) throw new ToolRefusal(checked.reason);
      worldEvents = [
        createEventEnvelope({
          id: `${requestId}:care`,
          simulationId: manifest.simulationId,
          sequence: state.worldSequence + 1,
          occurredAt: at,
          type: 'HouseholdCareTransferred' as const,
          payload: {
            payerId: actorId,
            beneficiaryId: patientId,
            amount,
            payerPreviousBalance: balance,
            payerNextBalance: checked.payerAfter,
            beneficiaryPreviousBalance: patientBalance,
            beneficiaryNextBalance: checked.beneficiaryAfter,
            reason: 'household-care-payment' as const,
          },
        }),
      ];
    }
    const payment = {
      id: `${requestId}:care`,
      ...(agreement ? { agreementId: agreement.id } : {}),
      payerId: actorId,
      patientId,
      amount,
      amountCents,
      at,
      reason: 'voluntary' as const,
    };
    const event: HouseholdEvent = { type: 'HouseholdCarePaymentRecorded', payment };
    const next = applyHouseholdEvent(registry, event);
    return {
      data: {
        patientId,
        paid: amount,
        ...(agreement
          ? { agreementId: agreement.id, remainingCap: careRemaining(next, agreement) }
          : {}),
      },
      effects: { worldEvents, householdEvents: [event] },
    };
  }

  throw new ToolRefusal('unknown-household-command');
}

/** The live Wave 1 catalogue stays empty; Wave 2 spreads `HOUSEHOLD_TOOLS_V1` in. */
export const HOUSEHOLD_TOOLS: readonly OpenToolDefinition[] = [];

/** Wave 2 lookup: the exact tools this track ships without changing the live catalogue. */
export const HOUSEHOLD_TOOLS_BY_NAME_V1: ReadonlyMap<string, OpenToolDefinition> = new Map(
  HOUSEHOLD_TOOLS_V1.map((definition) => [definition.name, definition]),
);
