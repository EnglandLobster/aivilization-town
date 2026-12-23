import { formatYuan } from '@aivilization/economy';
import { closureInventoryValue } from '../townSafeguards';
import { hasEnterprisePrincipalAssets } from '../principalResourceObligations';
import { firmHasWorkUnderWay } from '../making';
import {
  activePayrollReserveCents,
  assertValidEnterpriseOperatingPolicy,
  decideChangePartners,
  decisionProblem,
  decideSetEnterpriseOperatingPolicy,
  earnedPayrollArrears,
  enterpriseRequiresManagement,
  heldBySeveral,
  isStateOwnedEnterprise,
  normalizeEnterpriseOperatingPolicy,
  normalizeEnterpriseState,
  ownershipPayments,
  type EnterpriseOperatingPolicy,
  type EnterpriseSkuPolicy,
  type EnterpriseState,
} from '@aivilization/enterprise';
import {
  createEventEnvelope,
  refusal,
  type RefusalReason,
  reasonOfError,
} from '@aivilization/sim-core';
import { enterpriseWorkRoom, resolveEnterpriseTradingPlaceId } from '../townFacilities';
import { planPlace, type EnterprisePlacedPayload, type PlacePlan } from '../shopfronts';
import type { ShopfrontTerms } from '@aivilization/premises';
import { readStateOwnedState } from '../stateOwned';
import { cowSet } from '../projectionDraft';
import type { ControlAuthorizationPort } from '@aivilization/authority';
import {
  applyEnterpriseDomainEvent,
  assessEnterpriseClosureDividendTax,
  enterpriseClosureTaxEvents,
  enterpriseManagementAuthority,
  enterpriseCapitalDistributions,
} from '@aivilization/enterprise';
import { asAgentId, type AgentId, type CommandEnvelope } from '@aivilization/sim-core';
import {
  evaluateDividendTax,
  evaluateOccupationApplication,
  type EducationSystemPolicy,
  type OccupationCatalog,
  type TaxPolicy,
} from '@aivilization/society';
import {
  assertAgentCloseEnterprisePayload,
  assertAgentFoundEnterprisePayload,
  assertAgentFundEnterprisePayload,
  assertAgentJoinEnterprisePayload,
  assertAgentLayoffEnterpriseEmployeePayload,
  assertAgentLeaveEnterprisePayload,
  assertAgentSetEnterpriseJobPostingPayload,
  assertAgentSetProductionLinePayload,
} from '../commands';
import { ingredientsOf, type UseSpaceConfig } from '@aivilization/industry';
import type { FirmRecipe } from '../residentLaborModel';
import { firmRecipeUnitsInStock } from '../firmProduction';
import {
  readStandingCrops,
  standingCropHarvestRecipe,
  standingCropIdFromRecipe,
} from '../standingCrops';
import {
  decideCloseEnterprise,
  decideFoundEnterprise,
  decideFundEnterprise,
  decideJoinEnterprise,
  decideLayoffEmployee,
  decideLeaveEnterprise,
  decideMoveEnterprise,
  decideSetEnterpriseJobPosting,
  hiredAs,
  decideSetProductionLine,
  isEnterpriseOperational,
  type EnterprisePolicy,
} from '../enterprise';
import type { EnterprisePartnersChangedPayload, WorldEvent } from '../events';
import { industryStateOf, mayMakeRecipe } from '../industryProjection';
import { applyWorldEvent, type WorldProjection } from '../projection';
import { sortedPopulationEducationScores } from '../policyReadViews';
import {
  makeEvent,
  makeMemoryEvent,
  parsePayload,
  rejectCommand,
  resolveCommandAgent,
} from './shared';
import { resolveEffectiveApplicationEducationScore } from './occupationQualification';
import { charterSuspendsActor } from './charterPorts';

/**
 * Single source of truth for whether a resident currently holds a formal operational job
 * (active employee of an active enterprise OR holder of a recognized public occupation).
 * Founding owners whose `agent.job` only stores their owner title while `employeeAgentIds`
 * omits them return `false`.
 */
export function hasActiveFormalEmployment(projection: WorldProjection, agentId: string): boolean {
  const agent = projection.agents[agentId];
  if (agent === undefined || agent.job === null) return false;
  if (
    Object.values(projection.enterprises).some(
      (e) => e.status === 'active' && e.employeeAgentIds.includes(asAgentId(agentId)),
    )
  ) {
    return true;
  }
  const hasPublicPost =
    projection.publicLabor !== undefined
      ? Object.hasOwn(projection.publicLabor.configuration.occupationWages, agent.job)
      : (projection.publicEmployment?.revisions.at(-1)?.terms.occupations ?? []).some(
          (o) => o.occupationName === agent.job,
        ) &&
        !Object.values(projection.enterprises).some(
          (e) =>
            e.status !== 'closed' && e.ownerAgentId === agentId && e.occupationName === agent.job,
        );
  return hasPublicPost;
}

const holdsOf = (w: WorldProjection, enterprise: EnterpriseState) => {
  const workplaceHolds = enterpriseWorkRoom(w, enterprise);
  return workplaceHolds === undefined ? {} : { workplaceHolds };
};

export function postEnterpriseJobRefusal(input: {
  readonly projection: WorldProjection;
  readonly enterpriseId: string;
  readonly actorId: string;
  readonly wageOffer?: number;
  readonly openSlots: number;
  readonly enterpriseAuthorization?: ControlAuthorizationPort;
}): RefusalReason | undefined {
  const enterprise = input.projection.enterprises[input.enterpriseId];
  if (enterprise === undefined) return 'enterprise is missing';
  if (
    charterSuspendsActor({
      projection: input.projection,
      subjectId: enterprise.enterpriseId,
      actorId: input.actorId,
      operationId: 'post-job',
    })
  )
    return 'charter-grant-suspended';
  const decision = decideSetEnterpriseJobPosting({
    enterprise,
    actorAgentId: asAgentId(input.actorId),
    ...(input.enterpriseAuthorization ? { authorize: input.enterpriseAuthorization } : {}),
    wageOffer: input.wageOffer ?? 100,
    openSlots: input.openSlots,
    ...holdsOf(input.projection, enterprise),
  });
  return decision.status === 'rejected' ? decision.reason : undefined;
}

export function fundEnterpriseRefusal(input: {
  readonly projection: WorldProjection;
  readonly enterpriseId: string;
  readonly agentId: string;
  readonly amount?: number;
}): RefusalReason | undefined {
  const enterprise = input.projection.enterprises[input.enterpriseId];
  if (
    enterprise === undefined ||
    (!isEnterpriseOperational(enterprise) &&
      !(enterprise.status === 'bankrupt' && enterprise.earnedPayroll))
  )
    return refusal('enterprise-closed');
  const agent = input.projection.agents[input.agentId];
  if (agent === undefined) return 'agent is missing';
  const needed = input.amount ?? 1;
  if (agent.balance < needed)
    return refusal('balance-short', { requiredCents: needed, availableCents: agent.balance });
  const decision = decideFundEnterprise({ enterprise, amount: needed });
  return decision.status === 'rejected' ? decision.reason : undefined;
}

export function payDividendRefusal(input: {
  readonly projection: WorldProjection;
  readonly enterpriseId: string;
  readonly actorId: string;
  readonly amount?: number;
  readonly signedBy?: readonly string[];
}): RefusalReason | undefined {
  const enterprise = input.projection.enterprises[input.enterpriseId];
  if (enterprise === undefined || !isEnterpriseOperational(enterprise))
    return refusal('enterprise-closed');
  if (isStateOwnedEnterprise(enterprise))
    return refusal('state-owned-enterprise-no-private-dividend');
  if (
    charterSuspendsActor({
      projection: input.projection,
      subjectId: enterprise.enterpriseId,
      actorId: input.actorId,
      operationId: 'pay-dividend',
    })
  )
    return 'charter-grant-suspended';
  if (enterpriseRequiresManagement(enterprise)) return refusal('enterprise-owner-only');
  const total = input.amount === undefined ? 1 : Math.round(input.amount);
  const problem = decisionProblem({
    enterprise,
    actorId: input.actorId,
    ...(input.signedBy === undefined ? {} : { signedBy: input.signedBy }),
    outCents: total,
  });
  if (problem !== undefined) return problem;
  const owedCents =
    enterprise.earnedPayroll === undefined ? 0 : earnedPayrollArrears(enterprise.earnedPayroll);
  if (owedCents > 0)
    return refusal('pay-earned-wages-first', { owedCents, cashCents: enterprise.balance });
  if (!(total > 0) || total > enterprise.balance)
    return refusal('dividend-above-cash', { cashCents: enterprise.balance });
  const reserve = activePayrollReserveCents(enterprise);
  if (reserve > 0 && enterprise.balance - total < reserve)
    return refusal('dividend-cuts-payroll', {
      cashCents: enterprise.balance,
      reserveCents: reserve,
    });
  const holders = Object.entries(normalizeEnterpriseState(enterprise).ownershipShares ?? {});
  if (holders.some(([id]) => !input.projection.agents[id])) return 'a-holder-is-not-in-town';
  return undefined;
}

export function closeEnterpriseRefusal(input: {
  readonly projection: WorldProjection;
  readonly enterpriseId: string;
  readonly actorId: string;
  readonly signedBy?: readonly string[];
  readonly enterpriseAuthorization?: ControlAuthorizationPort;
}): RefusalReason | undefined {
  const enterprise = input.projection.enterprises[input.enterpriseId];
  if (enterprise === undefined || enterprise.status === 'closed')
    return refusal('enterprise-closed');
  if (isStateOwnedEnterprise(enterprise)) return refusal('state-owned-enterprise-cannot-close');
  if (
    charterSuspendsActor({
      projection: input.projection,
      subjectId: enterprise.enterpriseId,
      actorId: input.actorId,
      operationId: 'close',
    })
  )
    return 'charter-grant-suspended';
  const commerce = input.projection.residentCommerce;
  const openOffers = Object.values(commerce?.offers ?? {})
    .filter(
      (o) => o.sellerAccount?.id === enterprise.enterpriseId && (o.active || (o.shelf ?? 0) > 0),
    )
    .map((o) => o.id)
    .sort();
  const openOrders = Object.values(commerce?.orders ?? {})
    .filter(
      (o) =>
        o.sellerAccount?.id === enterprise.enterpriseId &&
        !['completed', 'cancelled', 'refunded', 'settled'].includes(o.status),
    )
    .map((o) => o.id)
    .sort();
  if (openOffers.length || openOrders.length)
    return refusal('enterprise-has-open-commerce', {
      offers: openOffers,
      orders: openOrders,
      ...(openOffers.length > 0 &&
      enterprise.placeId !== undefined &&
      input.projection.agents[input.actorId]?.locationId !== enterprise.placeId
        ? { goTo: enterprise.placeId }
        : {}),
    });
  if (firmHasWorkUnderWay(input.projection, enterprise.enterpriseId))
    return refusal('enterprise-work-under-way');
  if (hasEnterprisePrincipalAssets(input.projection, enterprise.enterpriseId))
    return 'enterprise-resource-estate-unsettled';
  const decision = decideCloseEnterprise({
    enterprise,
    actorAgentId: asAgentId(input.actorId),
    ...(input.signedBy === undefined ? {} : { signedBy: input.signedBy }),
    ...(input.enterpriseAuthorization ? { authorize: input.enterpriseAuthorization } : {}),
    closedAt: input.projection.clock.now,
  });
  return decision.status === 'rejected' ? decision.reason : undefined;
}

/** Whose signatures a command carries: written by the town from a signed agreement, never by anybody. */
const signaturesIn = (payload: unknown): { readonly signedBy?: readonly string[] } => {
  const signedBy = (payload as { readonly signedBy?: unknown } | null)?.signedBy;
  return Array.isArray(signedBy)
    ? { signedBy: signedBy.filter((id): id is string => typeof id === 'string') }
    : {};
};

/** A change of who holds a firm, decided on what its people have now: all of it, or a refusal. */
export function enterprisePartnersEvent<E>(
  input: Omit<Parameters<typeof decideChangePartners>[0], 'enterprise'> & {
    readonly projection: WorldProjection;
    readonly enterpriseId: string;
    readonly eventAt: (payload: EnterprisePartnersChangedPayload) => E;
  },
):
  | { readonly accepted: true; readonly event: E }
  | { readonly accepted: false; readonly reason: RefusalReason } {
  const { projection, enterpriseId, eventAt, ...change } = input;
  const enterprise = projection.enterprises[enterpriseId];
  if (enterprise === undefined) return { accepted: false, reason: 'enterprise is missing' };
  const short = change.rows.find(
    ({ id, paysInCents }) => (projection.agents[id]?.balance ?? 0) < paysInCents,
  );
  if (short !== undefined)
    return { accepted: false, reason: refusal('partner-short-of-money', { personId: short.id }) };
  const gone = change.rows.find(({ id }) => projection.agents[id] === undefined);
  if (gone !== undefined) return { accepted: false, reason: 'a-holder-is-not-in-town' };
  const decision = decideChangePartners({ enterprise, ...change });
  if (decision.status === 'rejected') return { accepted: false, reason: decision.reason };
  const { type: _type, ...payload } = decision.event;
  void _type;
  return {
    accepted: true,
    event: eventAt({ enterpriseId, ...payload, signedBy: change.signedBy }),
  };
}

export function handleAgentFoundEnterpriseCommand(input: {
  readonly command: CommandEnvelope<'AgentFoundEnterprise', unknown>;
  readonly projection: WorldProjection;
  readonly policy: EnterprisePolicy;
  readonly shopfronts?: readonly ShopfrontTerms[];
  readonly nextSequence: number;
}): WorldEvent[] {
  const owner = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() =>
    assertAgentFoundEnterprisePayload(input.command.payload),
  );
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentFoundEnterprise', payloadResult.reason);
  }
  const payload = payloadResult.payload;
  const { partners } = payload;
  const partnersCapital = (partners?.rows ?? []).reduce(
    (sum, row) => (row.id === String(owner.agentId) ? sum : sum + row.paysInCents),
    0,
  );
  // A firm opens where its founder stands, in a place that is theirs to use or to let. Several
  // who open one together have seen it when they sign, wherever they are then.
  let lease: Extract<PlacePlan, { readonly accepted: true }>['lease'];
  if (payload.placeId !== undefined) {
    const w = input.projection;
    const plan = planPlace({
      projection: w,
      ...(input.shopfronts === undefined ? {} : { shopfronts: input.shopfronts }),
      firm: {
        enterpriseId: payload.enterpriseId,
        ownerAgentId: owner.agentId,
        balance: payload.initialCapital + partnersCapital,
        hands: 0,
      },
      placeId: payload.placeId,
      at: w.clock.now,
    });
    if (!plan.accepted) return rejectCommand(input, 'AgentFoundEnterprise', plan.reason);
    lease = plan.lease;
    if (
      partners === undefined &&
      (owner.locationId !== payload.placeId || w.transitByAgent?.[owner.agentId])
    )
      return rejectCommand(
        input,
        'AgentFoundEnterprise',
        refusal('founder-must-be-at', { placeId: payload.placeId }),
      );
  }
  if (owner.balance < payload.initialCapital) {
    return rejectCommand(
      input,
      'AgentFoundEnterprise',
      refusal('balance-short', {
        requiredCents: payload.initialCapital,
        availableCents: owner.balance,
      }),
    );
  }
  const decisionResult = parsePayload(() =>
    decideFoundEnterprise({
      existing: input.projection.enterprises[payload.enterpriseId],
      enterpriseId: payload.enterpriseId,
      name: payload.name,
      ownerAgentId: owner.agentId,
      occupationName: payload.occupationName,
      initialCapital: payload.initialCapital,
      partnersCapital,
      purse: partners?.soloLimit === 0,
      occurredAt: input.projection.clock.now,
      policy: input.policy,
      ...(payload.placeId === undefined ? {} : { placeId: payload.placeId }),
      ...(payload.industryTag === undefined ? {} : { industryTag: payload.industryTag }),
    }),
  );
  if (decisionResult.status === 'invalid') {
    return rejectCommand(input, 'AgentFoundEnterprise', decisionResult.reason);
  }
  if (decisionResult.payload.status === 'rejected') {
    return rejectCommand(input, 'AgentFoundEnterprise', decisionResult.payload.reason);
  }
  const founded = makeEvent(input, 0, 'EnterpriseFounded', {
    enterpriseId: payload.enterpriseId,
    name: payload.name,
    ownerAgentId: owner.agentId,
    occupationName: payload.occupationName,
    initialCapital: payload.initialCapital,
    ownerPreviousBalance: owner.balance,
    ownerNextBalance: owner.balance - payload.initialCapital,
    policyVersion: input.policy.policyVersion,
    ...(payload.placeId === undefined ? {} : { placeId: payload.placeId }),
    ...(payload.industryTag === undefined ? {} : { industryTag: payload.industryTag }),
  });
  const joined =
    partners === undefined
      ? undefined
      : enterprisePartnersEvent({
          projection: applyWorldEvent(input.projection, founded),
          enterpriseId: payload.enterpriseId,
          ...partners,
          // What the founder puts in is the capital it is founded with.
          rows: partners.rows.map((row) =>
            row.id === String(owner.agentId) ? { ...row, paysInCents: 0 } : row,
          ),
          eventAt: (event) => makeEvent(input, 1, 'EnterprisePartnersChanged', event),
        });
  if (joined !== undefined && !joined.accepted)
    return rejectCommand(input, 'AgentFoundEnterprise', joined.reason);
  const offset = joined === undefined ? 1 : 2;
  return [
    founded,
    ...(joined === undefined ? [] : [joined.event]),
    makeMemoryEvent(input, offset, {
      summary: `Founded ${payload.name} with ${formatYuan(payload.initialCapital)} capital.`,
      status: 'succeeded',
      tags: ['enterprise', 'founded', payload.enterpriseId, payload.occupationName],
      sourceEventOffsets: [0],
    }),
    ...(lease ?? []).map((fact, index) =>
      makeEvent(input, offset + 1 + index, fact.type, fact.payload),
    ),
  ];
}

export function handleAgentJoinEnterpriseCommand(input: {
  readonly command: CommandEnvelope<'AgentJoinEnterprise', unknown>;
  readonly projection: WorldProjection;
  readonly policy: EnterprisePolicy;
  /** Needed unless open-labor-v1 holds: a firm whose position is a public occupation is gated by it. */
  readonly occupations?: OccupationCatalog;
  readonly populationEducationScores: readonly number[];
  readonly educationSystem?: EducationSystemPolicy;
  readonly nextSequence: number;
}): WorldEvent[] {
  const agent = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() => assertAgentJoinEnterprisePayload(input.command.payload));
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentJoinEnterprise', payloadResult.reason);
  }
  const enterprise = input.projection.enterprises[payloadResult.payload.enterpriseId];
  if (enterprise === undefined || enterprise.status !== 'active') {
    return rejectCommand(input, 'AgentJoinEnterprise', refusal('enterprise-closed'));
  }
  if (agent.job !== null && hasActiveFormalEmployment(input.projection, agent.agentId)) {
    return rejectCommand(
      input,
      'AgentJoinEnterprise',
      refusal('already-employed', { job: String(agent.job) }),
    );
  }
  // open-labor-v1: whether someone works at a firm is the firm's decision (its posting, and
  // layoff), not a code-set housing tier, education threshold or prerequisite good. Otherwise a
  // firm whose position is one of the town's occupations is gated by that occupation's terms.
  const occupations = input.occupations;
  if (!input.projection.openLabor && occupations === undefined) {
    return rejectCommand(input, 'AgentJoinEnterprise', 'missing occupation catalog');
  }
  const gatedByOccupation =
    occupations !== undefined &&
    !input.projection.openLabor &&
    occupations.occupations.some((o) => o.name === enterprise.occupationName);
  let consumedInventory: Readonly<Record<string, number>> = {};
  if (gatedByOccupation) {
    const effectiveScoreResult = parsePayload(() =>
      resolveEffectiveApplicationEducationScore({
        agent,
        occupationName: enterprise.occupationName,
        catalog: occupations,
        ...(input.educationSystem === undefined ? {} : { educationSystem: input.educationSystem }),
      }),
    );
    if (effectiveScoreResult.status === 'invalid') {
      return rejectCommand(input, 'AgentJoinEnterprise', effectiveScoreResult.reason);
    }
    const qualificationResult = parsePayload(() =>
      evaluateOccupationApplication({
        occupationName: enterprise.occupationName,
        agent: {
          residentialTier: agent.residentialTier,
          educationScore: effectiveScoreResult.payload,
          inventory: agent.inventory,
        },
        populationEducationScores: sortedPopulationEducationScores(input.populationEducationScores),
        catalog: occupations,
      }),
    );
    if (qualificationResult.status === 'invalid') {
      return rejectCommand(input, 'AgentJoinEnterprise', qualificationResult.reason);
    }
    if (qualificationResult.payload.status === 'rejected') {
      return rejectCommand(
        input,
        'AgentJoinEnterprise',
        `${qualificationResult.payload.reason}: ${qualificationResult.payload.detail}`,
      );
    }
    consumedInventory = qualificationResult.payload.consumedInventory;
  }
  const decision = decideJoinEnterprise({ enterprise, agentId: agent.agentId });
  if (decision.status === 'rejected') {
    return rejectCommand(input, 'AgentJoinEnterprise', decision.reason);
  }
  const joined = decision.events.find((event) => event.type === 'EnterpriseMemberJoined');
  const prerequisiteEvents = Object.entries(consumedInventory)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([itemName, quantity], index) =>
      makeEvent(input, index, 'InventoryChanged', {
        agentId: agent.agentId,
        itemName,
        delta: -quantity,
        reason: 'enterprise-employment-prerequisite',
      }),
    );
  const joinedOffset = prerequisiteEvents.length;
  return [
    ...prerequisiteEvents,
    makeEvent(input, joinedOffset, 'EnterpriseMemberJoined', {
      enterpriseId: enterprise.enterpriseId,
      agentId: agent.agentId,
      occupationName: hiredAs(enterprise),
      previousJob: agent.job,
      ...(joined?.type === 'EnterpriseMemberJoined' && joined.wageOffer !== undefined
        ? { wageOffer: joined.wageOffer }
        : {}),
    }),
    makeMemoryEvent(input, joinedOffset + 1, {
      summary: `Joined ${enterprise.name} as ${hiredAs(enterprise)}.`,
      status: 'succeeded',
      tags: ['enterprise', 'joined', enterprise.enterpriseId, hiredAs(enterprise)],
      sourceEventOffsets: [0],
    }),
  ];
}

const publicPostName = (occupation: string) =>
  refusal('job-named-as-a-public-post', { occupation });

export function handleAgentSetEnterpriseJobPostingCommand(input: {
  readonly command: CommandEnvelope<'AgentSetEnterpriseJobPosting', unknown>;
  readonly projection: WorldProjection;
  readonly policy: EnterprisePolicy;
  readonly nextSequence: number;
  readonly enterpriseAuthorization?: ControlAuthorizationPort;
}): WorldEvent[] {
  const owner = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() =>
    assertAgentSetEnterpriseJobPostingPayload(input.command.payload),
  );
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentSetEnterpriseJobPosting', payloadResult.reason);
  }
  const payload = payloadResult.payload;
  const refusal = postEnterpriseJobRefusal({
    projection: input.projection,
    enterpriseId: payload.enterpriseId,
    actorId: owner.agentId,
    wageOffer: payload.wageOffer,
    openSlots: payload.openSlots,
    ...(input.enterpriseAuthorization
      ? { enterpriseAuthorization: input.enterpriseAuthorization }
      : {}),
  });
  if (refusal !== undefined) {
    return rejectCommand(input, 'AgentSetEnterpriseJobPosting', refusal);
  }
  const enterprise = input.projection.enterprises[payload.enterpriseId]!;
  const managementAuthority = enterpriseManagementAuthority(
    enterprise,
    owner.agentId,
    'post-job',
    input.enterpriseAuthorization,
  );
  // A public post's name is the town's: whoever held it would be paid as its holder.
  if (
    payload.occupationName !== undefined &&
    payload.occupationName !== enterprise.occupationName &&
    Object.hasOwn(
      input.projection.publicLabor?.configuration.occupationWages ?? {},
      payload.occupationName,
    )
  )
    return rejectCommand(
      input,
      'AgentSetEnterpriseJobPosting',
      publicPostName(payload.occupationName),
    );
  const actualVacancies =
    payload.openSlots === 0
      ? 0
      : Math.max(0, payload.openSlots - enterprise.employeeAgentIds.length);
  return [
    makeEvent(input, 0, 'EnterpriseJobPostingUpdated', {
      ...(enterpriseRequiresManagement(enterprise) && managementAuthority
        ? { managementAuthority }
        : {}),
      enterpriseId: enterprise.enterpriseId,
      ownerAgentId: enterprise.ownerAgentId,
      wageOffer: payload.wageOffer,
      openSlots: payload.openSlots,
      ...(payload.occupationName === undefined ? {} : { occupationName: payload.occupationName }),
    }),
    makeMemoryEvent(input, 1, {
      summary: `Published a job posting at ${enterprise.name}: wage ${formatYuan(payload.wageOffer)}, ${actualVacancies} open vacancies (headcount cap ${payload.openSlots}).`,
      status: 'succeeded',
      tags: ['enterprise', 'job-posting', enterprise.enterpriseId],
      sourceEventOffsets: [0],
    }),
  ];
}

/**
 * firm-production-v1: the owner sets the firm's line, a recipe of its trade from the town's
 * production table. Work at the firm that names no recipe makes this one (a shift kept by habit
 * included). Inputs need not be in stock now: a unit the stock cannot supply is not made.
 */
export function handleAgentSetProductionLineCommand(input: {
  readonly command: CommandEnvelope<'AgentSetProductionLine', unknown>;
  readonly projection: WorldProjection;
  readonly firmRecipes: readonly FirmRecipe[];
  readonly useSpace?: UseSpaceConfig;
  readonly nextSequence: number;
  readonly enterpriseAuthorization?: ControlAuthorizationPort;
}): WorldEvent[] {
  const actor = resolveCommandAgent(input.projection, input.command);
  const reject = (reason: RefusalReason) => rejectCommand(input, 'AgentSetProductionLine', reason);
  const parsed = parsePayload(() => assertAgentSetProductionLinePayload(input.command.payload));
  if (parsed.status === 'invalid') return reject(parsed.reason);
  const payload = parsed.payload;
  const enterprise = input.projection.enterprises[payload.enterpriseId];
  if (enterprise === undefined) return reject('enterprise is missing');
  if (
    charterSuspendsActor({
      projection: input.projection,
      subjectId: enterprise.enterpriseId,
      actorId: actor.agentId,
      operationId: 'produce',
    })
  )
    return reject('charter-grant-suspended');
  const standingCropId = standingCropIdFromRecipe(payload.recipeId);
  let recipe = input.firmRecipes.find((candidate) => candidate.id === payload.recipeId);
  let bindsInitialIndustry = false;
  let availableUnits = 0;
  let ownLabel: string | undefined;
  if (standingCropId !== undefined) {
    const crop = readStandingCrops(input.projection)?.[standingCropId];
    if (crop === undefined || crop.enterpriseId !== enterprise.enterpriseId)
      return reject(`unknown-standing-crop:${standingCropId}`);
    if (crop.status !== 'ready' || !(crop.remainingQuantity > 0))
      return reject(`standing-crop-not-ready:${standingCropId}`);
    recipe = standingCropHarvestRecipe(crop, enterprise.industryTag ?? 'agriculture');
    availableUnits = Math.floor(crop.remainingQuantity);
  } else if (
    recipe === undefined &&
    mayMakeRecipe(input.projection, enterprise.ownerAgentId, payload.recipeId)
  ) {
    // A recipe of the owner's own is no trade's: any firm may make it.
    const own = industryStateOf(input.projection).products.definitions[payload.recipeId]!;
    ownLabel = own.displayName;
    availableUnits = Math.floor(
      Math.min(
        ...ingredientsOf(own.definition.method).map(
          (one) => (enterprise.inventory[one.commodity] ?? 0) / one.quantity,
        ),
      ),
    );
  } else {
    if (recipe === undefined) return reject(refusal('unknown-recipe'));
    bindsInitialIndustry =
      (enterprise.industryTag === undefined || enterprise.industryTag === '') &&
      recipe.industryTag !== '';
    if (!bindsInitialIndustry && recipe.industryTag !== enterprise.industryTag)
      return reject(refusal('recipe-not-of-this-trade'));
    availableUnits = firmRecipeUnitsInStock(recipe, enterprise.inventory, input.useSpace);
  }
  const decision = decideSetProductionLine({
    enterprise,
    actorAgentId: actor.agentId,
    recipeId: payload.recipeId,
    ...(input.enterpriseAuthorization ? { authorize: input.enterpriseAuthorization } : {}),
  });
  if (decision.status === 'rejected') return reject(decision.reason);
  const set = decision.events[0]!;
  return [
    makeEvent(input, 0, 'EnterpriseProductionLineSet', {
      ...(set.type === 'EnterpriseProductionLineSet' && set.authority
        ? { managementAuthority: set.authority }
        : {}),
      enterpriseId: enterprise.enterpriseId,
      actorId: actor.agentId,
      recipeId: payload.recipeId,
      ...(bindsInitialIndustry && recipe !== undefined ? { industryTag: recipe.industryTag } : {}),
    }),
    makeMemoryEvent(input, 1, {
      summary: `${enterprise.name} now makes ${ownLabel ?? Object.keys(recipe?.outputs ?? {}).join('、')} (${payload.recipeId}); its stock supplies ${availableUnits} unit(s).`,
      status: 'succeeded',
      tags: ['enterprise', 'production-line', enterprise.enterpriseId, payload.recipeId],
      sourceEventOffsets: [0],
    }),
  ];
}

export function handleAgentLeaveEnterpriseCommand(input: {
  readonly command: CommandEnvelope<'AgentLeaveEnterprise', unknown>;
  readonly projection: WorldProjection;
  readonly policy: EnterprisePolicy;
  readonly nextSequence: number;
}): WorldEvent[] {
  const agent = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() =>
    assertAgentLeaveEnterprisePayload(input.command.payload),
  );
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentLeaveEnterprise', payloadResult.reason);
  }
  const enterprise = input.projection.enterprises[payloadResult.payload.enterpriseId];
  if (enterprise === undefined) {
    return rejectCommand(input, 'AgentLeaveEnterprise', 'enterprise is missing');
  }
  const decision = decideLeaveEnterprise({ enterprise, agentId: agent.agentId });
  if (decision.status === 'rejected') {
    if (
      agent.job !== null &&
      !hasActiveFormalEmployment(input.projection, agent.agentId) &&
      (enterprise.ownerAgentId === agent.agentId || agent.job === enterprise.occupationName)
    ) {
      const payload: OrphanJobClearedPayload = {
        agentId: agent.agentId,
        enterpriseId: enterprise.enterpriseId,
        previousJob: agent.job,
      };
      return [
        // eslint-disable-next-line no-restricted-syntax -- validated sidecar event envelope boundary.
        createEventEnvelope({
          id: `${input.command.id}:orphan-job-cleared`,
          simulationId: input.command.simulationId,
          sequence: input.nextSequence,
          occurredAt: input.projection.clock.now,
          type: 'OrphanJobCleared',
          payload,
        }) as unknown as WorldEvent,
        makeMemoryEvent(input, 1, {
          summary: `Cleared non-employee title ${agent.job} from ${enterprise.name}.`,
          status: 'succeeded',
          tags: ['enterprise', 'orphan-job-cleared', enterprise.enterpriseId],
          sourceEventOffsets: [0],
        }),
      ];
    }
    return rejectCommand(input, 'AgentLeaveEnterprise', decision.reason);
  }
  return [
    makeEvent(input, 0, 'EnterpriseEmployeeLeft', {
      enterpriseId: enterprise.enterpriseId,
      agentId: agent.agentId,
      occupationName: agent.job ?? enterprise.occupationName,
      previousJob: agent.job,
    }),
    makeMemoryEvent(input, 1, {
      summary: `Left ${enterprise.name}.`,
      status: 'succeeded',
      tags: ['enterprise', 'left', enterprise.enterpriseId],
      sourceEventOffsets: [0],
    }),
  ];
}

export function handleAgentLayoffEnterpriseEmployeeCommand(input: {
  readonly command: CommandEnvelope<'AgentLayoffEnterpriseEmployee', unknown>;
  readonly projection: WorldProjection;
  readonly policy: EnterprisePolicy;
  readonly nextSequence: number;
  readonly enterpriseAuthorization?: ControlAuthorizationPort;
}): WorldEvent[] {
  const owner = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() =>
    assertAgentLayoffEnterpriseEmployeePayload(input.command.payload),
  );
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentLayoffEnterpriseEmployee', payloadResult.reason);
  }
  const payload = payloadResult.payload;
  const enterprise = input.projection.enterprises[payload.enterpriseId];
  if (enterprise === undefined) {
    return rejectCommand(input, 'AgentLayoffEnterpriseEmployee', 'enterprise is missing');
  }
  if (
    charterSuspendsActor({
      projection: input.projection,
      subjectId: enterprise.enterpriseId,
      actorId: owner.agentId,
      operationId: 'layoff',
    })
  ) {
    return rejectCommand(input, 'AgentLayoffEnterpriseEmployee', 'charter-grant-suspended');
  }
  const employee = input.projection.agents[payload.employeeAgentId];
  if (employee === undefined) {
    return rejectCommand(input, 'AgentLayoffEnterpriseEmployee', 'employee agent is missing');
  }
  const decision = decideLayoffEmployee({
    enterprise,
    actorAgentId: owner.agentId,
    ...(input.enterpriseAuthorization ? { authorize: input.enterpriseAuthorization } : {}),
    employeeAgentId: employee.agentId,
  });
  if (decision.status === 'rejected') {
    return rejectCommand(input, 'AgentLayoffEnterpriseEmployee', decision.reason);
  }
  const managementAuthority = enterpriseManagementAuthority(
    enterprise,
    owner.agentId,
    'layoff',
    input.enterpriseAuthorization,
  );
  return [
    makeEvent(input, 0, 'EnterpriseEmployeeLaidOff', {
      ...(enterpriseRequiresManagement(enterprise) && managementAuthority
        ? { managementAuthority }
        : {}),
      enterpriseId: enterprise.enterpriseId,
      agentId: employee.agentId,
      // The job the employee held here (an opening hand may hold another trade than the firm's
      // posting): it ends with the employment.
      occupationName: employee.job ?? enterprise.occupationName,
      previousJob: employee.job,
    }),
    makeMemoryEvent(input, 1, {
      agentId: employee.agentId,
      summary: `Were laid off from ${enterprise.name}.`,
      status: 'succeeded',
      tags: ['enterprise', 'laid-off', enterprise.enterpriseId],
      sourceEventOffsets: [0],
    }),
    makeMemoryEvent(input, 2, {
      summary: `Laid off ${employee.agentId} from ${enterprise.name}.`,
      status: 'succeeded',
      tags: ['enterprise', 'layoff', enterprise.enterpriseId],
      sourceEventOffsets: [0],
    }),
  ];
}

export function handleAgentFundEnterpriseCommand(input: {
  readonly command: CommandEnvelope<'AgentFundEnterprise', unknown>;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
}): WorldEvent[] {
  const funder = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() => assertAgentFundEnterprisePayload(input.command.payload));
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentFundEnterprise', payloadResult.reason);
  }
  const payload = payloadResult.payload;
  const refusal = fundEnterpriseRefusal({
    projection: input.projection,
    enterpriseId: payload.enterpriseId,
    agentId: funder.agentId,
    amount: payload.amount,
  });
  if (refusal !== undefined) {
    return rejectCommand(input, 'AgentFundEnterprise', refusal);
  }
  const enterprise = input.projection.enterprises[payload.enterpriseId]!;
  return [
    makeEvent(input, 0, 'EnterpriseFunded', {
      enterpriseId: enterprise.enterpriseId,
      funderAgentId: funder.agentId,
      amount: payload.amount,
      funderPreviousBalance: funder.balance,
      funderNextBalance: funder.balance - payload.amount,
      enterprisePreviousBalance: enterprise.balance,
      enterpriseNextBalance: enterprise.balance + payload.amount,
    }),
  ];
}

/**
 * The owners take money out of their firm now (`world.pay_dividend`): a dividend of `amount` split
 * by ownership shares, from the firm's cash, never below what it still owes its workers. The same
 * fact as the scheduled dividend, so it is taxed and recorded the same way (owner's draw).
 */
export function handleAgentPayDividendCommand(input: {
  readonly command: CommandEnvelope<'AgentPayDividend', unknown>;
  readonly projection: WorldProjection;
  readonly policy: EnterprisePolicy;
  readonly nextSequence: number;
  readonly tax?: TaxPolicy;
}): WorldEvent[] {
  const actor = resolveCommandAgent(input.projection, input.command);
  const reject = (reason: RefusalReason) => rejectCommand(input, 'AgentPayDividend', reason);
  const payloadResult = parsePayload(() => assertAgentFundEnterprisePayload(input.command.payload));
  if (payloadResult.status === 'invalid') return reject(payloadResult.reason);
  const { enterpriseId, amount } = payloadResult.payload;
  const refusal = payDividendRefusal({
    projection: input.projection,
    enterpriseId,
    actorId: actor.agentId,
    amount,
    ...signaturesIn(input.command.payload),
  });
  if (refusal !== undefined) return reject(refusal);
  const enterprise = input.projection.enterprises[enterpriseId]!;
  const total = Math.round(amount);
  const payments = ownershipPayments({ enterprise, totalAmount: total });
  const now = input.projection.clock.now;
  const events: WorldEvent[] = [
    makeEvent(input, 0, 'EnterpriseDividendPaid', {
      enterpriseId,
      totalAmount: total,
      payments,
      previousBalance: enterprise.balance,
      nextBalance: enterprise.balance - total,
      previousRetainedEarnings: enterprise.retainedEarnings ?? 0,
      nextRetainedEarnings: (enterprise.retainedEarnings ?? 0) - total,
      paidAt: now,
      policyVersion: input.policy.policyVersion,
    }),
  ];
  const tax =
    input.tax?.dividendTaxRate === undefined
      ? 0
      : evaluateDividendTax({ amount: total, policy: input.tax });
  const after = enterprise.balance - total;
  const reserve = activePayrollReserveCents(enterprise);
  if (tax > 0 && input.tax !== undefined && after - reserve >= tax) {
    const treasury = input.projection.treasury ?? 0;
    events.push(
      makeEvent(input, 1, 'DividendTaxCharged', {
        enterpriseId,
        dividendAmount: total,
        amount: tax,
        enterprisePreviousBalance: after,
        enterpriseNextBalance: after - tax,
        previousTreasury: treasury,
        nextTreasury: treasury + tax,
        policyVersion: input.tax.policyVersion,
      }),
    );
  }
  return events;
}

export function handleAgentCloseEnterpriseCommand(input: {
  readonly command: CommandEnvelope<'AgentCloseEnterprise', unknown>;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
  readonly enterpriseAuthorization?: ControlAuthorizationPort;
  /** The town's tax policy: its dividend rate taxes returned profit under the closure tax. */
  readonly tax?: TaxPolicy;
}): WorldEvent[] {
  const owner = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() =>
    assertAgentCloseEnterprisePayload(input.command.payload),
  );
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentCloseEnterprise', payloadResult.reason);
  }
  const refusal = closeEnterpriseRefusal({
    projection: input.projection,
    enterpriseId: payloadResult.payload.enterpriseId,
    actorId: owner.agentId,
    ...signaturesIn(input.command.payload),
    ...(input.enterpriseAuthorization
      ? { enterpriseAuthorization: input.enterpriseAuthorization }
      : {}),
  });
  if (refusal !== undefined) {
    return rejectCommand(input, 'AgentCloseEnterprise', refusal);
  }
  const enterprise = input.projection.enterprises[payloadResult.payload.enterpriseId]!;
  const managementAuthority = enterpriseManagementAuthority(
    enterprise,
    owner.agentId,
    'close',
    input.enterpriseAuthorization,
  );
  // enterprise-closure-dividend-tax-v1 (E-08): the profit a closure returns pays dividend tax
  // into the treasury first, so closing is never a cheaper way to take profit out.
  const closureTaxPolicy = input.projection.townSafeguards?.policy.enterpriseClosureTax;
  const closureTax =
    closureTaxPolicy &&
    input.tax?.dividendTaxRate !== undefined &&
    input.projection.treasury !== undefined
      ? assessEnterpriseClosureDividendTax({
          enterprise,
          dividendTaxRate: input.tax.dividendTaxRate,
          // Profit held as stock is profit still: the stock at the town's exogenous price.
          inventoryValue: closureInventoryValue(
            input.projection,
            enterprise.inventory,
            input.projection.clock.now,
          ),
          policy: closureTaxPolicy,
        })
      : undefined;
  const taxEvents = closureTax ? enterpriseClosureTaxEvents(closureTax) : [];
  const closing = taxEvents.reduce(applyEnterpriseDomainEvent, enterprise);
  const capitalDistributions =
    closing.control !== undefined || heldBySeveral(closing)
      ? enterpriseCapitalDistributions(closing)
      : undefined;
  if (capitalDistributions?.some((d) => !input.projection.agents[d.agentId]))
    return rejectCommand(input, 'AgentCloseEnterprise', 'enterprise-capital-successor-required');
  const taxed = closureTax !== undefined && closureTax.tax > 0 && input.tax !== undefined;
  const previousTreasury = input.projection.treasury ?? 0;
  const offset = taxed ? 1 : 0;
  return [
    ...(taxed
      ? [
          makeEvent(input, 0, 'DividendTaxCharged', {
            enterpriseId: enterprise.enterpriseId,
            dividendAmount: closureTax.taxableProfit,
            amount: closureTax.tax,
            enterprisePreviousBalance: enterprise.balance,
            enterpriseNextBalance: closing.balance,
            previousTreasury,
            nextTreasury: previousTreasury + closureTax.tax,
            policyVersion: input.tax.policyVersion,
            closureTax: {
              policyVersion: closureTax.policyVersion,
              taxDue: closureTax.taxDue,
              uncoveredTax: closureTax.uncoveredTax,
            },
          }),
        ]
      : []),
    makeEvent(input, offset, 'EnterpriseClosed', {
      ...(enterpriseRequiresManagement(enterprise) && managementAuthority
        ? { managementAuthority }
        : {}),
      ...(capitalDistributions ? { capitalDistributions } : {}),
      enterpriseId: enterprise.enterpriseId,
      ownerAgentId: enterprise.ownerAgentId,
      returnedBalance: closing.balance,
      returnedInventory: { ...closing.inventory },
      employeeAgentIds: [...closing.employeeAgentIds],
      reason: 'owner-closed',
    }),
    makeMemoryEvent(input, offset + 1, {
      summary: taxed
        ? `Closed ${enterprise.name} and liquidated its remaining assets after ${formatYuan(closureTax.tax)} dividend tax on its returned profit.`
        : `Closed ${enterprise.name} and liquidated its remaining assets.`,
      status: 'succeeded',
      tags: ['enterprise', 'closed', enterprise.enterpriseId],
      sourceEventOffsets: taxed ? [0, 1] : [0],
    }),
  ];
}

// --- Circuit A: `enterprise-policy-v1` declarative operating policy & alerts -----------------

export type EnterpriseAutoRestockAlertReason =
  | 'supplier-short'
  | 'price-above-cap'
  | 'cash-reserve'
  | 'port-quota-exhausted'
  | 'price-band-clamped';

export type OrphanJobClearedPayload = {
  readonly agentId: AgentId;
  readonly enterpriseId: string;
  readonly previousJob: string;
};

export type EnterpriseOperatingPolicyUpdatedPayload = {
  readonly enterpriseId: string;
  readonly policy: EnterpriseOperatingPolicy;
  readonly previousPolicy?: EnterpriseOperatingPolicy;
  readonly actorId: string;
  readonly at: number;
  readonly clampedSkus?: readonly string[];
};

export type EnterpriseAutoRestockAlertedPayload = {
  readonly enterpriseId: string;
  readonly commodity: string;
  readonly reason: EnterpriseAutoRestockAlertReason;
  readonly neededQty: number;
  readonly observedUnitPriceCents?: number;
  readonly maxBuyPriceCents?: number;
  readonly availableCashCents: number;
  readonly cashReserveCents: number;
  readonly dayIndex: number;
  readonly at: number;
};

type WorldProjectionWithRestockAlerts = WorldProjection & {
  readonly enterpriseRestockAlerts?: Readonly<Record<string, EnterpriseAutoRestockAlertedPayload>>;
};

export const enterpriseRestockAlertKey = (input: {
  readonly dayIndex: number;
  readonly enterpriseId: string;
  readonly commodity: string;
  readonly reason: EnterpriseAutoRestockAlertReason;
}): string =>
  `auto-restock-alert:${input.dayIndex}:${input.enterpriseId}:${input.commodity}:${input.reason}`;

/** Read committed deduplicated auto-restock alerts from the world sidecar. */
export function readEnterpriseRestockAlerts(
  projection: WorldProjection,
): Readonly<Record<string, EnterpriseAutoRestockAlertedPayload>> {
  return (projection as WorldProjectionWithRestockAlerts).enterpriseRestockAlerts ?? {};
}

export type SetEnterpriseOperatingPolicyResult =
  | {
      readonly accepted: true;
      readonly event: WorldEvent;
      readonly policy: EnterpriseOperatingPolicy;
      readonly clampedSkus: readonly string[];
    }
  | { readonly accepted: false; readonly reason: RefusalReason };

/**
 * Pure handler: validates authority and policy shape, clamps regulated retail prices for
 * state-owned utilities into `[minPrice, maxPrice]`, and returns `EnterpriseOperatingPolicyUpdated`.
 */
export function handleSetEnterpriseOperatingPolicyCommand(input: {
  readonly projection: WorldProjection;
  readonly enterpriseId: string;
  readonly actorId: string;
  readonly policy: EnterpriseOperatingPolicy;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
  readonly at: number;
  readonly authorize?: ControlAuthorizationPort;
}): SetEnterpriseOperatingPolicyResult {
  const enterprise = input.projection.enterprises[input.enterpriseId];
  if (enterprise === undefined) return { accepted: false, reason: 'enterprise is missing' };
  if (
    charterSuspendsActor({
      projection: input.projection,
      subjectId: enterprise.enterpriseId,
      actorId: input.actorId,
      operationId: 'set-operating-policy',
    })
  ) {
    return { accepted: false, reason: 'charter-grant-suspended' };
  }
  const clampedSkus: string[] = [];
  let effectivePolicy = input.policy;
  try {
    assertValidEnterpriseOperatingPolicy(input.policy);
  } catch (error) {
    return {
      accepted: false,
      reason: reasonOfError(error),
    };
  }
  // State-owned utilities enforce governed `[minPrice, maxPrice]` on their regulated commodity.
  if (isStateOwnedEnterprise(enterprise)) {
    const soRecord = readStateOwnedState(input.projection)?.enterprises[enterprise.enterpriseId];
    if (soRecord !== undefined) {
      const targetSku = input.policy.skus[soRecord.commodity];
      if (targetSku?.retailPriceCents !== undefined) {
        const clamped = Math.min(
          soRecord.maxPrice,
          Math.max(soRecord.minPrice, targetSku.retailPriceCents),
        );
        if (clamped !== targetSku.retailPriceCents) {
          clampedSkus.push(soRecord.commodity);
          const skus: Record<string, EnterpriseSkuPolicy> = {
            ...input.policy.skus,
            [soRecord.commodity]: { ...targetSku, retailPriceCents: clamped },
          };
          effectivePolicy = { ...input.policy, skus };
        }
      }
    }
  }
  const normalized = normalizeEnterpriseOperatingPolicy({
    ...effectivePolicy,
    updatedAt: input.at,
    updatedBy: asAgentId(input.actorId),
  });
  const decision = decideSetEnterpriseOperatingPolicy({
    enterprise,
    actorAgentId: asAgentId(input.actorId),
    policy: normalized,
    ...(input.authorize === undefined ? {} : { authorize: input.authorize }),
  });
  if (decision.status === 'rejected') return { accepted: false, reason: decision.reason };
  // Delegated managers appointed by the owner must be active employees of the enterprise.
  // Checked after authority verification so unauthorized callers receive the authority refusal.
  if (normalized.managerIds !== undefined) {
    const activeEmployees = new Set<string>(enterprise.employeeAgentIds);
    const owner = String(enterprise.ownerAgentId);
    const filteredManagers = normalized.managerIds.filter((id) => String(id) !== owner);
    for (const id of filteredManagers) {
      if (!activeEmployees.has(String(id))) {
        return { accepted: false, reason: refusal('delegated-manager-must-be-employee') };
      }
    }
  }
  const payload: EnterpriseOperatingPolicyUpdatedPayload = {
    enterpriseId: enterprise.enterpriseId,
    policy: normalized,
    ...(enterprise.operatingPolicy === undefined
      ? {}
      : { previousPolicy: enterprise.operatingPolicy }),
    actorId: input.actorId,
    at: input.at,
    ...(clampedSkus.length === 0 ? {} : { clampedSkus }),
  };
  // eslint-disable-next-line no-restricted-syntax -- validated enterprise-policy sidecar event envelope boundary.
  const event = createEventEnvelope({
    id: `${input.requestId}:enterprise-policy`,
    simulationId: input.simulationId,
    commandId: input.requestId,
    type: 'EnterpriseOperatingPolicyUpdated',
    occurredAt: input.at,
    sequence: input.nextSequence,
    payload,
  }) as unknown as WorldEvent;
  return { accepted: true, event, policy: normalized, clampedSkus };
}

/** A firm moves to another place of business: out of the old one, into the new one, on its terms. */
export function planEnterpriseMove(input: {
  readonly projection: WorldProjection;
  readonly shopfronts?: readonly ShopfrontTerms[];
  readonly enterpriseId: string;
  readonly actorId: string;
  readonly placeId: string;
  readonly authorize?: ControlAuthorizationPort;
}):
  | { readonly accepted: false; readonly reason: RefusalReason }
  | {
      readonly accepted: true;
      readonly facts: readonly { readonly type: string; readonly payload: unknown }[];
      readonly rentCents?: number;
    } {
  const { projection: w, placeId } = input;
  const enterprise = w.enterprises[input.enterpriseId];
  if (enterprise === undefined) return { accepted: false, reason: 'enterprise is missing' };
  const decision = decideMoveEnterprise({
    enterprise,
    actorAgentId: asAgentId(input.actorId),
    placeId,
    ...(input.authorize === undefined ? {} : { authorize: input.authorize }),
  });
  if (decision.status === 'rejected') return { accepted: false, reason: decision.reason };
  const { sessions = {}, activeByActor = {} } = w.residentLabor?.process ?? {};
  if (Object.values(activeByActor).some((id) => sessions[id]?.enterpriseId === input.enterpriseId))
    return { accepted: false, reason: refusal('firm-at-work') };
  const plan = planPlace({
    projection: w,
    ...(input.shopfronts === undefined ? {} : { shopfronts: input.shopfronts }),
    firm: {
      enterpriseId: enterprise.enterpriseId,
      ownerAgentId: enterprise.ownerAgentId,
      balance: enterprise.balance,
      hands: Math.max(enterprise.employeeAgentIds.length, enterprise.jobPosting?.openSlots ?? 0),
    },
    placeId,
    at: w.clock.now,
  });
  if (!plan.accepted) return plan;
  const placed: EnterprisePlacedPayload = {
    enterpriseId: enterprise.enterpriseId,
    placeId,
    because: 'moved',
    at: w.clock.now,
  };
  return {
    accepted: true,
    facts: [{ type: 'EnterprisePlaced', payload: placed }, ...(plan.lease ?? [])],
    ...(plan.lease === undefined ? {} : { rentCents: plan.lease[0].payload.rentPerPeriod! }),
  };
}

/** What a firm sells over the counter is where the firm is. */
function withCountersAt(projection: WorldProjection, enterpriseId: string): WorldProjection {
  const commerce = projection.residentCommerce;
  const firm = projection.enterprises[enterpriseId];
  if (commerce === undefined || firm === undefined) return projection;
  const placeId = resolveEnterpriseTradingPlaceId(projection, firm);
  if (placeId === undefined) return projection;
  return {
    ...projection,
    residentCommerce: {
      ...commerce,
      offers: Object.fromEntries(
        Object.entries(commerce.offers).map(([id, offer]) => [
          id,
          offer.active && offer.counter === true && offer.sellerAccount?.id === enterpriseId
            ? { ...offer, placeId }
            : offer,
        ]),
      ),
    },
  };
}

/** Sidecar projection applier for `EnterpriseOperatingPolicyUpdated` and `EnterpriseAutoRestockAlerted`. */
export function applyEnterprisePolicyEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  const kind = (event as { readonly type: string }).type;
  if (kind === 'EnterpriseOperatingPolicyUpdated') {
    // eslint-disable-next-line no-restricted-syntax -- validated enterprise-policy sidecar event payload boundary.
    const p = (event as unknown as { readonly payload: EnterpriseOperatingPolicyUpdatedPayload })
      .payload;
    const enterprise = projection.enterprises[p.enterpriseId];
    if (enterprise === undefined)
      throw new Error(`enterprise-policy-unknown-enterprise:${p.enterpriseId}`);
    const nextEnterprise = applyEnterpriseDomainEvent(enterprise, {
      type: 'EnterpriseOperatingPolicyUpdated',
      policy: p.policy,
    });
    return {
      ...projection,
      enterprises: cowSet('enterprises', projection.enterprises, p.enterpriseId, nextEnterprise),
    };
  }
  if (kind === 'EnterprisePlaced') {
    // eslint-disable-next-line no-restricted-syntax -- validated sidecar event payload boundary.
    const p = (event as unknown as { readonly payload: EnterprisePlacedPayload }).payload;
    const enterprise = projection.enterprises[p.enterpriseId];
    if (enterprise === undefined) throw new Error(`enterprise-placed-unknown:${p.enterpriseId}`);
    const next = applyEnterpriseDomainEvent(enterprise, {
      type: 'EnterprisePlaced',
      ...(p.placeId === undefined ? {} : { placeId: p.placeId }),
    });
    return withCountersAt(
      {
        ...projection,
        enterprises: cowSet('enterprises', projection.enterprises, p.enterpriseId, next),
      },
      p.enterpriseId,
    );
  }
  if (kind === 'OrphanJobCleared') {
    // eslint-disable-next-line no-restricted-syntax -- validated sidecar event payload boundary.
    const p = (event as unknown as { readonly payload: OrphanJobClearedPayload }).payload;
    const agent = projection.agents[p.agentId];
    if (agent === undefined) throw new Error(`orphan-job-cleared-unknown-agent:${p.agentId}`);
    return {
      ...projection,
      agents: cowSet('agents', projection.agents, p.agentId, { ...agent, job: null }),
    };
  }
  if (kind === 'EnterpriseAutoRestockAlerted') {
    // eslint-disable-next-line no-restricted-syntax -- validated enterprise-policy sidecar event payload boundary.
    const p = (event as unknown as { readonly payload: EnterpriseAutoRestockAlertedPayload })
      .payload;
    const existing = readEnterpriseRestockAlerts(projection);
    const key = enterpriseRestockAlertKey(p);
    // Keep alerts bounded to the last 7 town days while deduplicating same day/firm/good/reason.
    const nextAlerts: Record<string, EnterpriseAutoRestockAlertedPayload> = {};
    for (const [k, v] of Object.entries(existing)) {
      if (v.dayIndex > p.dayIndex - 7) nextAlerts[k] = v;
    }
    nextAlerts[key] = p;
    return {
      ...projection,
      enterpriseRestockAlerts: nextAlerts,
    } as WorldProjectionWithRestockAlerts;
  }
  return undefined;
}
