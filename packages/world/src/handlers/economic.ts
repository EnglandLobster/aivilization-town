import { refusal, type RefusalReason } from '@aivilization/sim-core';
import { outsideMarketRefusal } from '../townFacilities';
import { publicHousingSource } from '../publicHousing';
import { enterpriseRequiresManagement } from '@aivilization/enterprise';
import { hasActiveFormalEmployment } from './enterprise';
import type { ControlAuthorizationPort } from '@aivilization/authority';
import { enterpriseMayOperate, enterpriseManagementAuthority } from '@aivilization/enterprise';
import {
  buyFromPool,
  buyWithCurrency,
  economicAccount,
  executeAmmBuy,
  executeAmmSell,
  formatYuan,
  getInventoryQuantity,
  resolveInventoryRequest,
  sellToPool,
  type AmmExecutionResult,
  type AmmTradeResult,
  type InventoryQuantityResolution,
} from '@aivilization/economy';
import type { CommandEnvelope } from '@aivilization/sim-core';
import { isEnterpriseOperational } from '@aivilization/enterprise';
import {
  publicEmploymentAtCycle,
  publicEmploymentQuota,
  evaluatePublicOccupation,
  calculateApplicationQuota,
  calculateRecruitmentCycleNumber,
  evaluateOccupationApplication,
  evaluateResourceTransferSocialOutcome,
  evaluateResidentialTierUpgrade,
  evaluateTradeTax,
  type EducationSystemPolicy,
  type OccupationCatalog,
  type RecruitmentCyclePolicy,
  type ResidentialTierUpgradePolicy,
  type TaxPolicy,
} from '@aivilization/society';
import {
  assertAgentApplyJobPayload,
  assertAgentGiveResourcePayload,
  assertAgentTradePayload,
  assertAgentUpgradeResidentialTierPayload,
} from '../commands';
import type { WorldEvent } from '../events';
import type { WorldAgentState, WorldProjection } from '../projection';
import { sortedPopulationEducationScores } from '../policyReadViews';
import { resolveAgentRegion, resolveMarketPool, resolveMarketPoolKey } from '../regionalMarkets';
import type { SocialMattersPolicy } from '../matters';
import { appendMatterFulfillmentEvents } from './matters';
import { outsideSpreadCharge, type OutsideSpreadCharge } from '../outsideTrader';
import {
  makeAgentActivityTimeCommittedEvent,
  makeEvent,
  makeMemoryEvent,
  parsePayload,
  planSocialInteractionEvent,
  rejectCommand,
  resolveCommandAgent,
} from './shared';
import { resolveEffectiveApplicationEducationScore } from './occupationQualification';

export function handleAgentGiveResourceCommand(input: {
  readonly command: CommandEnvelope<'AgentGiveResource', unknown>;
  readonly projection: WorldProjection;
  readonly socialMatters?: SocialMattersPolicy;
  readonly nextSequence: number;
}): WorldEvent[] {
  const sourceAgent = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() => assertAgentGiveResourcePayload(input.command.payload));
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentGiveResource', payloadResult.reason);
  }
  const payload = payloadResult.payload;
  const targetAgent = input.projection.agents[payload.targetAgentId];
  if (targetAgent === undefined) {
    return rejectCommand(
      input,
      'AgentGiveResource',
      `unknown target agent ${payload.targetAgentId}`,
    );
  }
  if (sourceAgent.agentId === targetAgent.agentId) {
    return rejectCommand(input, 'AgentGiveResource', 'resource transfer target must differ');
  }
  if (
    sourceAgent.locationId === null ||
    targetAgent.locationId === null ||
    sourceAgent.locationId !== targetAgent.locationId
  ) {
    return rejectCommand(
      input,
      'AgentGiveResource',
      refusal('not-in-one-place', { residentId: targetAgent.agentId }),
    );
  }
  const availableQuantity = getInventoryQuantity(sourceAgent.inventory, payload.commodityName);
  const resolved = resolveInventoryRequest(availableQuantity, payload.quantity);
  if (!resolved) {
    return rejectCommand(
      input,
      'AgentGiveResource',
      refusal('goods-short', {
        commodity: payload.commodityName,
        required: payload.quantity,
        available: availableQuantity,
      }),
    );
  }

  const socialOutcome = evaluateResourceTransferSocialOutcome({
    recipientAgentId: targetAgent.agentId,
    providerAgentId: sourceAgent.agentId,
    quantity: resolved.quantity,
  });
  const summary = `${sourceAgent.agentId} gave ${resolved.quantity} ${payload.commodityName} to ${targetAgent.agentId}${
    payload.note === undefined ? '.' : `: ${payload.note}`
  }`;
  const recipientRelation = planSocialInteractionEvent({
    projection: input.projection,
    sourceAgentId: targetAgent.agentId,
    targetAgentId: sourceAgent.agentId,
    summary,
    relationDelta: socialOutcome.relationDelta,
    attitudeDelta: socialOutcome.attitudeDelta,
    outcomePolicyVersion: socialOutcome.policyVersion,
    outcomeSignals: socialOutcome.signals,
  });
  if (recipientRelation.status === 'invalid') {
    return rejectCommand(input, 'AgentGiveResource', recipientRelation.reason);
  }

  const events: WorldEvent[] = [
    makeEvent(input, 0, 'ResourceTransferred', {
      sourceAgentId: sourceAgent.agentId,
      targetAgentId: targetAgent.agentId,
      commodityName: payload.commodityName,
      quantity: resolved.quantity,
      ...(resolved.quantityResolution ? { quantityResolution: resolved.quantityResolution } : {}),
      ...(payload.note === undefined ? {} : { note: payload.note }),
    }),
    makeEvent(input, 1, 'SocialInteractionCompleted', recipientRelation.payload),
    makeMemoryEvent(input, 2, {
      agentId: sourceAgent.agentId,
      kind: 'action',
      summary,
      status: 'succeeded',
      sourceEventOffsets: [0, 1],
      tags: ['resource-transfer', 'provided-help', payload.commodityName, targetAgent.agentId],
    }),
    makeMemoryEvent(input, 3, {
      agentId: targetAgent.agentId,
      kind: 'social-interaction',
      summary,
      status: 'succeeded',
      sourceEventOffsets: [0, 1],
      tags: [
        'resource-transfer',
        'received-help',
        payload.commodityName,
        sourceAgent.agentId,
        ...socialOutcome.signals,
      ],
      consolidationHint: {
        kind: 'social',
        targetAgentId: sourceAgent.agentId,
        relationDelta: socialOutcome.relationDelta,
        attitudeDelta: socialOutcome.attitudeDelta,
        summary,
        outcomePolicyVersion: socialOutcome.policyVersion,
        outcomeSignals: socialOutcome.signals,
      },
    }),
  ];
  // World-verified fulfillment: the transfer itself counts as delivery
  // progress against any matching assigned matter (never self-report).
  appendMatterFulfillmentEvents({
    input,
    events,
    sourceAgentId: sourceAgent.agentId,
    targetAgentId: targetAgent.agentId,
    commodityName: payload.commodityName,
    quantity: resolved.quantity,
    transferEventId: `${input.command.id}:event:0`,
    ...(input.socialMatters === undefined ? {} : { policy: input.socialMatters }),
  });
  return events;
}

export function handleAgentTradeCommand(input: {
  readonly command: CommandEnvelope<'AgentTrade', unknown>;
  readonly enterpriseAuthorization?: ControlAuthorizationPort;
  readonly projection: WorldProjection;
  readonly activityDurationSeconds?: number;
  readonly regionalMarketsEnabled?: boolean;
  readonly tax?: TaxPolicy;
  readonly nextSequence: number;
}): WorldEvent[] {
  const agent = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() => assertAgentTradePayload(input.command.payload));
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentTrade', payloadResult.reason);
  }

  const awayFromMarket = outsideMarketRefusal(input.projection, agent.agentId);
  if (awayFromMarket) return rejectCommand(input, 'AgentTrade', awayFromMarket);
  const payload = payloadResult.payload;
  const enterprise =
    payload.enterpriseId === undefined
      ? undefined
      : input.projection.enterprises[payload.enterpriseId];
  if (payload.enterpriseId !== undefined) {
    if (enterprise === undefined || !isEnterpriseOperational(enterprise)) {
      return rejectCommand(input, 'AgentTrade', refusal('enterprise-closed'));
    }
    if (!enterpriseMayOperate(enterprise, agent.agentId, 'trade', input.enterpriseAuthorization)) {
      return rejectCommand(input, 'AgentTrade', refusal('enterprise-not-yours-to-trade'));
    }
  }
  const regionalMarketsEnabled = input.regionalMarketsEnabled === true;

  // Resolve which regional pool the trade settles against. When regional
  // markets are disabled this always resolves to the default region, so the
  // pool key is the bare commodity name — identical to the legacy global lookup.
  const agentRegionId = resolveAgentRegion({
    projection: input.projection,
    agentLocationId: agent.locationId,
  });
  const requestedRegionId = regionalMarketsEnabled
    ? (payload.regionId ?? agentRegionId)
    : undefined;

  if (regionalMarketsEnabled) {
    // Co-location gate: an agent may only trade against the region it currently
    // stands in. This is the friction that makes regional price divergence
    // durable — exploiting a cheaper foreign region requires physically moving
    // there first. It mirrors the existing co-location gate used by conversation
    // and resource transfer. A locationless agent is treated as standing in the
    // default region and may still trade there.
    if (
      agent.locationId !== null &&
      payload.regionId !== undefined &&
      payload.regionId !== agentRegionId
    ) {
      return rejectCommand(
        input,
        'AgentTrade',
        `trade-requires-regional-co-location: agent in region ${agentRegionId}, requested ${payload.regionId}`,
      );
    }
  }

  const pool = resolveMarketPool(input.projection, {
    regionId: requestedRegionId,
    commodity: payload.commodityName,
  });
  if (pool === undefined) {
    const regionHint =
      regionalMarketsEnabled && requestedRegionId !== undefined
        ? ` in region ${requestedRegionId}`
        : '';
    return rejectCommand(
      input,
      'AgentTrade',
      `missing AMM pool for ${payload.commodityName}${regionHint}`,
    );
  }

  // outside-market-trader-v1: the outside keeps a spread on top of a buy or out of a sale.
  // outside-directional-fee-v1 reads the pool before and after the trade to price the path.
  const feeEnabled = input.projection.outsideTrader?.fee !== undefined;
  const poolKey = resolveMarketPoolKey({
    regionId: requestedRegionId,
    commodity: payload.commodityName,
  });
  const spread = (poolAmount: number, trade: AmmTradeResult) =>
    outsideSpreadCharge(input.projection, {
      eventId: `${input.command.id}:event:0`,
      payer:
        enterprise === undefined
          ? economicAccount('agent', agent.agentId)
          : economicAccount('enterprise', enterprise.enterpriseId),
      poolAmount,
      side: payload.side,
      poolKey,
      poolAfter: trade.poolAfter,
    });
  // amm-execution-v1 (town safeguards): rounding against the trader, slippage limits, budget buys.
  const execution = input.projection.townSafeguards?.policy.ammExecution;
  if (
    !execution &&
    (payload.maxCurrencyIn !== undefined ||
      payload.minCurrencyOut !== undefined ||
      payload.currencyBudget !== undefined)
  )
    return rejectCommand(input, 'AgentTrade', 'amm-execution-v1-not-enabled');
  const executed = (
    run: () => AmmExecutionResult,
  ):
    | { readonly trade: AmmTradeResult }
    | { readonly refused: RefusalReason }
    | { readonly invalid: RefusalReason } => {
    const result = parsePayload(run);
    if (result.status === 'invalid') return { invalid: result.reason };
    if (result.payload.status === 'filled') return { trade: result.payload.trade };
    const quote = result.payload.quote;
    const { reason, message } = result.payload;
    const limitCents = payload.side === 'buy' ? payload.maxCurrencyIn : payload.minCurrencyOut;
    return {
      refused:
        limitCents !== undefined &&
        (reason === 'max-currency-in-exceeded' || reason === 'min-currency-out-not-met')
          ? refusal('price-limit-missed', {
              side: payload.side,
              limitCents,
              quotedCents: Math.abs(quote.currencyDelta),
            })
          : `${reason}: ${message} (quote: ${Math.abs(quote.commodityDelta)} ${payload.commodityName} for ${formatYuan(Math.abs(quote.currencyDelta))}, spot after ${quote.spotPriceAfter})`,
    };
  };
  if (payload.side === 'buy') {
    let trade: AmmTradeResult;
    if (execution) {
      const outcome = executed(() =>
        payload.currencyBudget !== undefined
          ? buyWithCurrency(pool, payload.currencyBudget, { minCommodityOut: payload.quantity })
          : executeAmmBuy(pool, payload.quantity, {
              ...(payload.maxCurrencyIn === undefined || feeEnabled
                ? {}
                : { maxCurrencyIn: payload.maxCurrencyIn }),
            }),
      );
      if ('invalid' in outcome) return rejectCommand(input, 'AgentTrade', outcome.invalid);
      if ('refused' in outcome) return rejectCommand(input, 'AgentTrade', outcome.refused);
      trade = outcome.trade;
    } else {
      const tradeResult = parsePayload(() => buyFromPool(pool, payload.quantity));
      if (tradeResult.status === 'invalid') {
        return rejectCommand(input, 'AgentTrade', tradeResult.reason);
      }
      trade = tradeResult.payload;
    }
    const currencyRequired = trade.currencyDelta;
    const outsideSpread = spread(currencyRequired, trade);
    const outsideFee = outsideSpread?.amount ?? 0;
    const required = currencyRequired + outsideFee;
    if (
      feeEnabled &&
      payload.currencyBudget === undefined &&
      payload.maxCurrencyIn !== undefined &&
      required > payload.maxCurrencyIn
    ) {
      return rejectCommand(
        input,
        'AgentTrade',
        refusal('price-limit-missed', {
          side: 'buy',
          limitCents: payload.maxCurrencyIn,
          quotedCents: required,
        }),
      );
    }
    const availableBalance = enterprise?.balance ?? agent.balance;
    if (availableBalance < required) {
      return rejectCommand(
        input,
        'AgentTrade',
        refusal('balance-short', { requiredCents: required, availableCents: availableBalance }),
      );
    }

    return createTradeEvents(
      input,
      payload.side,
      payload.commodityName,
      // A budget buy delivers what the budget bought; a sized buy exactly what was asked (the
      // pool-favoring reserve never records more goods than it still holds).
      payload.currencyBudget !== undefined ? -trade.commodityDelta : payload.quantity,
      currencyRequired,
      trade,
      input.activityDurationSeconds,
      requestedRegionId,
      input.tax,
      payload.enterpriseId,
      undefined,
      outsideSpread,
    );
  }

  const available = getInventoryQuantity(
    enterprise?.inventory ?? agent.inventory,
    payload.commodityName,
  );
  const resolved = resolveInventoryRequest(available, payload.quantity);
  if (!resolved) {
    return rejectCommand(
      input,
      'AgentTrade',
      `insufficient ${payload.commodityName}: required ${payload.quantity}, available ${available}${
        enterprise === undefined
          ? heldStockHint(input.projection, agent.agentId, payload.commodityName)
          : ''
      }`,
    );
  }

  let trade: AmmTradeResult;
  if (execution) {
    const outcome = executed(() =>
      executeAmmSell(pool, resolved.quantity, {
        ...(payload.minCurrencyOut === undefined || feeEnabled
          ? {}
          : { minCurrencyOut: payload.minCurrencyOut }),
      }),
    );
    if ('invalid' in outcome) return rejectCommand(input, 'AgentTrade', outcome.invalid);
    if ('refused' in outcome) return rejectCommand(input, 'AgentTrade', outcome.refused);
    trade = outcome.trade;
  } else {
    const tradeResult = parsePayload(() => sellToPool(pool, resolved.quantity));
    if (tradeResult.status === 'invalid') {
      return rejectCommand(input, 'AgentTrade', tradeResult.reason);
    }
    trade = tradeResult.payload;
  }

  const poolProceeds = -trade.currencyDelta;
  const outsideSpread = spread(poolProceeds, trade);
  // The outside's fee is rounded up to a whole cent; on a tiny sale it can reach the whole pool
  // proceeds. That is a clean refusal, never a negative sale for the tax rule to throw on.
  if (poolProceeds - (outsideSpread?.amount ?? 0) <= 0)
    return rejectCommand(input, 'AgentTrade', 'trade-net-proceeds-non-positive');
  if (
    feeEnabled &&
    payload.minCurrencyOut !== undefined &&
    poolProceeds - (outsideSpread?.amount ?? 0) < payload.minCurrencyOut
  ) {
    return rejectCommand(
      input,
      'AgentTrade',
      refusal('price-limit-missed', {
        side: 'sell',
        limitCents: payload.minCurrencyOut,
        quotedCents: poolProceeds - (outsideSpread?.amount ?? 0),
      }),
    );
  }
  return createTradeEvents(
    input,
    payload.side,
    payload.commodityName,
    resolved.quantity,
    poolProceeds,
    trade,
    input.activityDurationSeconds,
    requestedRegionId,
    input.tax,
    payload.enterpriseId,
    resolved.quantityResolution,
    outsideSpread,
  );
}

/**
 * P1-9: a seller short of goods in hand may hold them in a stock of their own (a workshop's, a
 * storehouse's). Points at each such open stock holding the commodity: where it is, its id, how
 * much it holds, and the command that takes the goods out. Empty when there is none. Reads only.
 */
function heldStockHint(w: WorldProjection, agentId: string, commodity: string): string {
  const stocks = Object.values(w.materials?.stocks ?? {})
    .filter(
      (stock) =>
        stock.ownerId === agentId &&
        stock.status === 'open' &&
        (stock.inventory[commodity] ?? 0) > 0,
    )
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, 3);
  if (stocks.length === 0) return '';
  return `; you hold ${commodity} in ${stocks
    .map(
      (stock) =>
        `stock ${stock.id} at ${stock.locationId} (${stock.inventory[commodity]} available: town stocks withdraw --id ${stock.id} --items '${JSON.stringify({ [commodity]: stock.inventory[commodity] })}')`,
    )
    .join(', ')}; goods sell from your own inventory, so withdraw them there first`;
}

function createTradeEvents(
  input: {
    readonly command: CommandEnvelope<'AgentTrade', unknown>;
    readonly enterpriseAuthorization?: ControlAuthorizationPort;
    readonly projection: WorldProjection;
    readonly nextSequence: number;
  },
  side: 'buy' | 'sell',
  commodityName: string,
  commodityQuantity: number,
  currencyQuantity: number,
  tradeResult: AmmTradeResult,
  activityDurationSeconds: number | undefined,
  regionId: string | undefined,
  tax: TaxPolicy | undefined,
  enterpriseId: string | undefined,
  quantityResolution?: InventoryQuantityResolution,
  outsideSpread?: OutsideSpreadCharge,
): WorldEvent[] {
  const agent = resolveCommandAgent(input.projection, input.command);
  const enterprise =
    enterpriseId === undefined ? undefined : input.projection.enterprises[enterpriseId];
  // What the seller actually received: the market value less what the outside kept.
  const saleProceeds = outsideSpread ? currencyQuantity - outsideSpread.amount : currencyQuantity;
  const tradeTax =
    side === 'sell' && tax !== undefined ? evaluateTradeTax({ saleProceeds, policy: tax }) : 0;

  const events: WorldEvent[] = [
    makeEvent(input, 0, 'TradeExecuted', {
      ...(enterprise && enterpriseRequiresManagement(enterprise)
        ? {
            managementAuthority: enterpriseManagementAuthority(
              enterprise,
              agent.agentId,
              'trade',
              input.enterpriseAuthorization,
            )!,
          }
        : {}),
      agentId: agent.agentId,
      side,
      commodityName,
      commodityQuantity,
      ...(quantityResolution ? { quantityResolution } : {}),
      currencyQuantity,
      poolAfter: tradeResult.poolAfter,
      moneySupplyDelta: tradeResult.moneySupplyDelta,
      effectivePrice: tradeResult.effectivePrice,
      spotPriceBefore: tradeResult.spotPriceBefore,
      spotPriceAfter: tradeResult.spotPriceAfter,
      slippageRatio: tradeResult.slippageRatio,
      invariantBefore: tradeResult.invariantBefore,
      invariantAfter: tradeResult.invariantAfter,
      ...(regionId === undefined ? {} : { regionId }),
      ...(enterpriseId === undefined ? {} : { enterpriseId }),
      ...(outsideSpread ? { outsideSpread } : {}),
    }),
  ];
  if (activityDurationSeconds !== undefined) {
    events.push(
      makeAgentActivityTimeCommittedEvent(input, events.length, {
        agentId: agent.agentId,
        activity: 'trade',
        commandType: 'AgentTrade',
        durationSeconds: activityDurationSeconds,
      }),
    );
  }
  if (tradeTax > 0) {
    events.push(
      makeEvent(input, events.length, 'TradeTaxCharged', {
        agentId: agent.agentId,
        commodityName,
        saleProceeds,
        amount: tradeTax,
        previousBalance: (enterprise?.balance ?? agent.balance) + saleProceeds,
        nextBalance: (enterprise?.balance ?? agent.balance) + saleProceeds - tradeTax,
        ...(enterpriseId === undefined ? {} : { enterpriseId }),
      }),
    );
  }
  events.push(
    makeMemoryEvent(input, events.length, {
      summary: `${side === 'buy' ? 'Bought' : 'Sold'} ${commodityQuantity} ${commodityName}.`,
      status: 'succeeded',
      tags: ['trade', side, commodityName],
    }),
  );
  return events;
}

/** What somebody has applied for in this round of public posts, and how many they may in all. */
export function publicPostApplications(
  projection: WorldProjection,
  agent: Pick<WorldAgentState, 'agentId' | 'residentialTier'>,
  policy: {
    readonly quotaByResidentialTier: readonly number[];
    readonly recruitmentCycle?: RecruitmentCyclePolicy;
  },
) {
  const { recruitmentCycle } = policy;
  const cycleNumber =
    recruitmentCycle === undefined
      ? 0
      : calculateRecruitmentCycleNumber({
          simulationTime: projection.clock.now,
          cycleDurationMs: recruitmentCycle.cycleDurationMs,
        });
  const employment = projection.publicEmployment
    ? publicEmploymentAtCycle(projection.publicEmployment, cycleNumber)
    : undefined;
  return {
    cycleNumber,
    employment,
    allowed: employment
      ? publicEmploymentQuota(employment.terms, agent.residentialTier)
      : calculateApplicationQuota({
          residentialTier: agent.residentialTier,
          quotaByResidentialTier: policy.quotaByResidentialTier,
        }),
    made: projection.jobApplications.filter(
      (one) =>
        one.agentId === agent.agentId &&
        (recruitmentCycle === undefined || one.cycleNumber === cycleNumber),
    ),
  };
}

export function handleAgentApplyJobCommand(input: {
  readonly command: CommandEnvelope<'AgentApplyJob', unknown>;
  readonly projection: WorldProjection;
  readonly occupations: OccupationCatalog;
  readonly populationEducationScores: readonly number[];
  readonly quotaByResidentialTier: readonly number[];
  readonly recruitmentCycle?: RecruitmentCyclePolicy;
  readonly educationSystem?: EducationSystemPolicy;
  readonly nextSequence: number;
}): WorldEvent[] {
  const agent = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() => assertAgentApplyJobPayload(input.command.payload));
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentApplyJob', payloadResult.reason);
  }

  const found = parsePayload(() => publicPostApplications(input.projection, agent, input));
  if (found.status === 'invalid') return rejectCommand(input, 'AgentApplyJob', found.reason);
  const { cycleNumber, employment, allowed, made } = found.payload;
  const refuse = (reason: RefusalReason) =>
    rejectCommand(
      input,
      'AgentApplyJob',
      employment
        ? typeof reason === 'string' && reason !== refusal('unknown-occupation')
          ? `${reason} [public employment revision ${employment.revision}, cycle ${cycleNumber}]`
          : reason
        : reason,
    );
  if (hasActiveFormalEmployment(input.projection, agent.agentId))
    return refuse(refusal('already-employed', { job: String(agent.job) }));
  if (made.length >= allowed) return refuse(refusal('job-applications-spent', { allowed }));

  const payload = payloadResult.payload;
  if (
    input.recruitmentCycle !== undefined &&
    made.some((application) => application.occupationName === payload.occupationName)
  ) {
    return refuse(refusal('already-applied', { occupation: payload.occupationName }));
  }
  // education-system-v4: vocational-track (中职) applicants are evaluated at
  // their effective education score (raw + tier bonus) for both the
  // eligibility check and the employer ranking; the effective score is
  // recorded on the submission event so replay never recomputes it.
  const effectiveScoreResult = parsePayload(() =>
    resolveEffectiveApplicationEducationScore({
      agent,
      occupationName: payload.occupationName,
      catalog: input.occupations,
      ...(input.educationSystem === undefined ? {} : { educationSystem: input.educationSystem }),
    }),
  );
  if (effectiveScoreResult.status === 'invalid') {
    return refuse(effectiveScoreResult.reason);
  }
  const effectiveEducationScore = effectiveScoreResult.payload;
  const applicationResult = parsePayload(() =>
    (employment
      ? (options: Parameters<typeof evaluateOccupationApplication>[0]) =>
          evaluatePublicOccupation({ ...options, terms: employment.terms })
      : evaluateOccupationApplication)({
      occupationName: payload.occupationName,
      agent: {
        residentialTier: agent.residentialTier,
        educationScore: effectiveEducationScore,
        inventory: agent.inventory,
      },
      populationEducationScores: sortedPopulationEducationScores(input.populationEducationScores),
      catalog: input.occupations,
    }),
  );
  if (applicationResult.status === 'invalid') {
    return refuse(applicationResult.reason);
  }
  if (applicationResult.payload.status === 'rejected') {
    return refuse(`${applicationResult.payload.reason}: ${applicationResult.payload.detail}`);
  }

  const consumedInventory = applicationResult.payload.consumedInventory;
  const prerequisiteEvents: WorldEvent[] = Object.entries(consumedInventory)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([itemName, quantity], index) =>
      makeEvent(input, index, 'InventoryChanged', {
        agentId: agent.agentId,
        itemName,
        delta: -quantity,
        reason: 'job-application-prerequisite',
      }),
    );
  const baseOffset = prerequisiteEvents.length;
  const applicationId = `${input.command.id}:application`;
  const submittedEvent = makeEvent(input, baseOffset, 'JobApplicationSubmitted', {
    applicationId,
    cycleNumber,
    ...(employment ? { publicEmploymentRevision: employment.revision } : {}),
    agentId: agent.agentId,
    occupationName: payload.occupationName,
    residentialTier: agent.residentialTier,
    educationScore: agent.educationScore,
    ...(effectiveEducationScore === agent.educationScore ? {} : { effectiveEducationScore }),
  });

  if (input.recruitmentCycle !== undefined) {
    return [
      ...prerequisiteEvents,
      submittedEvent,
      makeMemoryEvent(input, baseOffset + 1, {
        summary: `Submitted an application for ${payload.occupationName} in recruitment cycle ${cycleNumber}.`,
        status: 'succeeded',
        tags: ['apply-job', payload.occupationName, `recruitment-cycle:${cycleNumber}`],
        consolidationHint: {
          kind: 'habit',
          patternKey: `apply-job:${payload.occupationName}`,
          statement: `Applies for ${payload.occupationName} when qualified.`,
        },
      }),
    ];
  }

  return [
    ...prerequisiteEvents,
    submittedEvent,
    makeEvent(input, baseOffset + 1, 'JobAssigned', {
      applicationId,
      cycleNumber,
      agentId: agent.agentId,
      occupationName: payload.occupationName,
      previousJob: agent.job,
    }),
    makeMemoryEvent(input, baseOffset + 2, {
      summary: `Applied for ${payload.occupationName} and was assigned.`,
      status: 'succeeded',
      tags: ['apply-job', payload.occupationName],
      consolidationHint: {
        kind: 'habit',
        patternKey: `apply-job:${payload.occupationName}`,
        statement: `Applies for ${payload.occupationName} when qualified.`,
      },
    }),
  ];
}

export function handleAgentUpgradeResidentialTierCommand(input: {
  readonly command: CommandEnvelope<'AgentUpgradeResidentialTier', unknown>;
  readonly projection: WorldProjection;
  readonly policy: ResidentialTierUpgradePolicy;
  readonly nextSequence: number;
}): WorldEvent[] {
  const agent = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() =>
    assertAgentUpgradeResidentialTierPayload(input.command.payload),
  );
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentUpgradeResidentialTier', payloadResult.reason);
  }

  const decision = evaluateResidentialTierUpgrade({
    agent: {
      residentialTier: agent.residentialTier,
      balance: agent.balance,
      educationScore: agent.educationScore,
      inventory: agent.inventory,
    },
    targetResidentialTier: payloadResult.payload.targetResidentialTier,
    policy: input.policy,
  });
  if (decision.status === 'rejected') {
    return rejectCommand(input, 'AgentUpgradeResidentialTier', decision.refused);
  }

  return [
    makeEvent(input, 0, 'ResidentialTierUpgraded', {
      ...publicHousingSource(input.projection),
      agentId: agent.agentId,
      previousResidentialTier: decision.previousResidentialTier,
      nextResidentialTier: decision.nextResidentialTier,
      currencyCost: decision.currencyCost,
      consumedInventory: decision.consumedInventory,
    }),
    makeMemoryEvent(input, 1, {
      summary: `Upgraded residential tier from ${decision.previousResidentialTier} to ${decision.nextResidentialTier}.`,
      status: 'succeeded',
      tags: ['upgrade-residential-tier', String(decision.nextResidentialTier)],
      consolidationHint: {
        kind: 'habit',
        patternKey: `upgrade-residential-tier:${decision.nextResidentialTier}`,
        statement: `Invests in residential tier ${decision.nextResidentialTier} when upgrade requirements are met.`,
      },
    }),
  ];
}
