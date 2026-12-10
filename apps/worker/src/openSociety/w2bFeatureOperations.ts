/**
 * The W2b `feature.invoke` operations (W2b integration): insurance, attestations, escrow
 * adjudication, the commons licence and harvest, research trials and inventions, knowledge
 * transfer, the contact book and introductions, place notices, and the commercial-freedom acts
 * (custom venues, bundles, prepaid cards).
 *
 * Each operation reads committed state, calls the owning package's decision or `world` handler and
 * returns a stable refusal, a read, or the effects of one ordinary commit. Money only moves inside
 * the balanced transactions or boundary flows those handlers build; goods only move between named
 * holders; a replay applies the committed facts and never decides again. Two-party acts (opening an
 * adjudication, teaching, licensing, exchanging contacts, accepting an introduction) use the same
 * consent gate as the batch-4 acts: each side's call records its consent to the exact terms and the
 * second matching call performs the act.
 */
import {
  ESCROW_ADJUDICATOR_VERSION,
  decideAdjudication,
  enforceAdjudication,
  defendAdjudication,
  isAdjudicationFrozen,
  notifyAdjudication,
  openAdjudication,
  type AdjudicationDecision,
  type AdjudicationLedger,
  type AdjudicationTerms,
  type EscrowAdjudicatorTerms,
} from '@aivilization/authority';
import type { BundleItem, BundleParty, VenuePremisesHolding } from '@aivilization/commerce';
import {
  harvestNaturalStock,
  settleRegeneratingStock,
  type InsuranceClaimRequest,
  type RegeneratingStockLaw,
} from '@aivilization/economy';
import {
  decideIntroduction,
  decidePostNotice,
  decideWithdrawNotice,
  issueAttestation,
  replyToAttestation,
  revokeAttestation,
  type AttestationsTerms,
  type PlaceNoticesTerms,
} from '@aivilization/information';
import type { ArtifactSpec } from '@aivilization/knowledge';
import { asAgentId } from '@aivilization/sim-core';
import {
  actingParty,
  builtStockLedgerOf,
  commerceFreedomStateOf,
  handleAdjudicationDecideCommand,
  handleAdjudicationDefendCommand,
  handleAdjudicationEnforceCommand,
  handleAdjudicationNotifyCommand,
  handleAdjudicationOpenCommand,
  handleBookCustomVenue,
  handleBuyBundle,
  handleBuyPrepaidCard,
  handleCompleteResearchTrial,
  handleLicenseKnowledge,
  handleMeteredAccessLicenseCommand,
  handleMeteredAccessMeasureCommand,
  handleNaturalStockSurveyCommand,
  handleOpenCustomVenue,
  handlePublishBundle,
  handleRedeemPrepaidCard,
  handleRefundPrepaidCard,
  handleRegisterInvention,
  handleStartResearchTrial,
  handleTeachKnowledge,
  issueDirectPolicy,
  masteryStateOf,
  readW2bProjection,
  registryStateOf,
  requestInsuranceClaim,
  researchStateOf,
  type WorldEvent,
} from '@aivilization/world';
import { readAttestationFamily } from './attestations/state';
import { contactsInBook } from './contacts/contactsState';
import {
  consentGate,
  consumed,
  envelopes,
  sequenced,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from './featureOperations';
import { aggregateLossFor, priorClaimsFor } from './insurance/book';
import { readInsuranceFamily } from './insurance/state';
import { noticesReadableAt } from './placeNotices/placeNoticesState';
import { reviewInventionSpec } from './research/researchReview';
import {
  adjudicationCustodyFunding,
  adjudicationCustodySettlement,
  adjudicationInCustody,
  custodyEnabled,
  meteredDepositCustody,
} from './institutions/w2bCustody';
import type { OpenSocietyEffects } from './types';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** Every operation this module performs, with the feature key that enables it. */
export const W2B_FEATURE_OPERATION_KEYS = {
  'insurance.buy': 'outside-insurance-v1',
  'insurance.claim': 'outside-insurance-v1',
  'attestation.issue': 'attestations-v1',
  'attestation.reply': 'attestations-v1',
  'attestation.revoke': 'attestations-v1',
  'adjudication.open': 'escrow-adjudicator-v1',
  'adjudication.defend': 'escrow-adjudicator-v1',
  'adjudication.decide': 'escrow-adjudicator-v1',
  'adjudication.enforce': 'escrow-adjudicator-v1',
  'commons.license': 'metered-access-v1',
  'commons.harvest': 'regenerating-stock-v1',
  'commons.survey': 'regenerating-stock-v1',
  'research.start': 'research-trials-v1',
  'research.complete': 'research-trials-v1',
  'invention.register': 'invention-registry-v1',
  'knowledge.teach': 'knowledge-transfer-v1',
  'knowledge.license': 'knowledge-transfer-v1',
  'contacts.exchange': 'contact-book-v1',
  'contacts.list': 'contact-book-v1',
  'introduction.propose': 'introductions-v1',
  'introduction.accept': 'introductions-v1',
  'notice.post': 'place-notices-v1',
  'notice.withdraw': 'place-notices-v1',
  'notice.read': 'place-notices-v1',
  'venue.open': 'custom-venue-v1',
  'venue.book': 'custom-venue-v1',
  'bundle.publish': 'bundles-v1',
  'bundle.buy': 'bundles-v1',
  'card.buy': 'bundles-v1',
  'card.redeem': 'bundles-v1',
  'card.refund': 'bundles-v1',
} as const;
export type W2bFeatureOperation = keyof typeof W2B_FEATURE_OPERATION_KEYS;

export function isW2bFeatureOperation(name: string): name is W2bFeatureOperation {
  return Object.hasOwn(W2B_FEATURE_OPERATION_KEYS, name);
}

const refuse = (reason: string): FeatureOperationOutcome => ({ kind: 'refused', reason });
const read = (data: unknown): FeatureOperationOutcome => ({ kind: 'read', data });
const commit = (
  capability: string,
  effects: OpenSocietyEffects,
  data: unknown,
): FeatureOperationOutcome => ({ kind: 'commit', capability, effects, data });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;
const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;
const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const names = (value: unknown): readonly string[] | undefined =>
  value === undefined ? [] : Array.isArray(value) && value.every(isName) ? value : undefined;

function command<T>(context: FeatureOperationContext, payload: T, actorId = context.actorId) {
  return {
    id: context.requestId,
    simulationId: context.manifest.simulationId,
    issuedAt: context.state.world.clock.now,
    actorId,
    payload,
  };
}

const nextSequence = (context: FeatureOperationContext) => context.state.worldSequence + 1;

const worldCommit = (
  context: FeatureOperationContext,
  capability: string,
  events: readonly WorldEvent[],
  data: unknown,
) => commit(capability, { worldEvents: sequenced(context, events) }, data);

function informationClause<T>(context: FeatureOperationContext, key: string): T | undefined {
  const clauses = context.definition.w2b?.information as
    | Readonly<Record<string, unknown>>
    | undefined;
  return clauses?.[key] as T | undefined;
}

function hereOf(context: FeatureOperationContext, actorId = context.actorId): string | null {
  return context.state.world.agents[actorId]?.locationId ?? null;
}

/** A price per unit from the outside market's pool, for the registry's T1 review. */
function referencePrice(context: FeatureOperationContext, commodity: string): number {
  const pool = Object.values(context.state.world.marketPools).find(
    (candidate) => candidate.commodity === commodity,
  );
  return pool === undefined || pool.commodityReserve <= 0
    ? 0
    : pool.currencyReserve / pool.commodityReserve;
}

// --- insurance -------------------------------------------------------------------------------

function insuranceBuy(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = context.definition.w2b?.insurance;
  const fire = context.definition.w2b?.hazard?.fire;
  const loss = context.definition.w2b?.loss;
  if (terms === undefined || fire === undefined || loss === undefined)
    return refuse('feature-not-defined');
  const p = context.payload;
  const subjectId = p['subjectId'] ?? context.actorId;
  if (!isName(subjectId)) return refuse('insurance:subject');
  if (!isPositive(p['replacementValue'])) return refuse('insurance:replacement-value');
  const termDays = p['termDays'] ?? 30;
  if (!Number.isSafeInteger(termDays) || (termDays as number) < 1 || (termDays as number) > 365)
    return refuse('insurance:term-days');
  if (p['deductible'] !== undefined && !isAmount(p['deductible']))
    return refuse('insurance:deductible');
  const book = readInsuranceFamily(context.state.w2b?.families['insurance'] ?? {});
  const at = context.state.world.clock.now;
  const shares = loss.severitySharePpm ?? {};
  const issued = issueDirectPolicy({
    terms,
    existingPolicies: book.policies,
    quote: {
      terms,
      quoteId: context.requestId,
      subjectId,
      coverageId: `cover:${subjectId}`,
      termStart: at,
      termEnd: at + (termDays as number) * DAY_MS,
      replacementValue: p['replacementValue'],
      // The worst rate the bounded law can reach for the whole term, as the clause requires.
      worstStateRatePpm: fire.maxRatePpm,
      severity: fire.severity.map((band) => ({
        band: band.band,
        weightPpm: band.weightPpm,
        damageSharePpm: shares[band.band] ?? 1_000_000,
      })),
      ...(p['deductible'] === undefined ? {} : { deductible: p['deductible'] }),
    },
    ownerAccountId: `agent:${context.actorId}`,
    context: {
      simulationId: context.manifest.simulationId,
      commandId: context.requestId,
      issuedAt: at,
      nextSequence: nextSequence(context),
    },
  });
  if (issued.status !== 'issued') return refuse(`insurance:${issued.reason}`);
  if ((context.state.world.agents[context.actorId]?.balance ?? 0) < issued.policy.premium)
    return refuse('insurance:insufficient-funds-for-premium');
  const event = {
    ...issued.event,
    payload: { ...issued.event.payload, policy: issued.policy },
  } as unknown as WorldEvent;
  return worldCommit(context, 'feature.insurance-buy', [event], { policy: issued.policy });
}

function insuranceClaim(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  const book = readInsuranceFamily(context.state.w2b?.families['insurance'] ?? {});
  const policy = book.policies.find((candidate) => candidate.policyId === p['policyId']);
  if (policy === undefined) return refuse('insurance:unknown-policy');
  const lossFactIds = names(p['lossFactIds']);
  if (lossFactIds === undefined) return refuse('insurance:loss-fact-ids');
  if (!isAmount(p['claimedAmount'])) return refuse('insurance:claimed-amount');
  const request: InsuranceClaimRequest = {
    version: 'outside-insurance-v1',
    claimId: context.requestId,
    quoteId: policy.quoteId,
    claimantId: context.actorId,
    lossFactIds,
    claimedAmount: p['claimedAmount'],
  };
  const decided = requestInsuranceClaim({
    policy,
    request,
    lossFacts: book.lossFacts,
    priorClaims: priorClaimsFor(book, policy.policyId),
    priorAggregateLoss: aggregateLossFor(book, policy.policyId, []),
    claimantAccountId: `agent:${context.actorId}`,
    context: {
      simulationId: context.manifest.simulationId,
      commandId: context.requestId,
      issuedAt: context.state.world.clock.now,
      nextSequence: nextSequence(context),
    },
  });
  // A refusal is an honest committed fact too: it moves no money.
  return worldCommit(
    context,
    'feature.insurance-claim',
    [decided.event],
    decided.status === 'paid'
      ? { status: 'paid', amount: decided.amount }
      : { status: 'refused', reason: decided.reason },
  );
}

// --- attestations ----------------------------------------------------------------------------

/** A reference resolves when it names a committed fact this town keeps. */
function resolvesReference(context: FeatureOperationContext, ref: string): boolean {
  const world = context.state.world;
  if (world.residentCommerce?.orders[ref] !== undefined) return true;
  const sidecar = readW2bProjection(world);
  if (sidecar?.adjudications?.[ref] !== undefined) return true;
  const insurance = readInsuranceFamily(context.state.w2b?.families['insurance'] ?? {});
  if (insurance.lossFacts[ref] !== undefined) return true;
  if (commerceFreedomStateOf(world)?.sales[ref] !== undefined) return true;
  if (registryStateOf(world)?.registry.records[ref] !== undefined) return true;
  return researchStateOf(world)?.trials[ref] !== undefined;
}

function attestationLedger(context: FeatureOperationContext) {
  return readAttestationFamily(context.state.w2b?.families['attestations'] ?? {});
}

function attestationIssue(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = informationClause<AttestationsTerms>(context, 'attestations-v1');
  if (terms === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  const factRefs = names(p['factRefs']);
  const adjudicationIds = names(p['adjudicationIds']);
  if (factRefs === undefined || adjudicationIds === undefined) return refuse('attestation:refs');
  if (!isName(p['subjectId']) || context.state.world.agents[p['subjectId']] === undefined)
    return refuse('attestation:unknown-subject');
  const polarity = p['polarity'] ?? 'neutral';
  if (polarity !== 'positive' && polarity !== 'negative' && polarity !== 'neutral')
    return refuse('attestation:polarity');
  if (p['text'] !== undefined && typeof p['text'] !== 'string') return refuse('attestation:text');
  const decided = issueAttestation(attestationLedger(context), {
    attestationId: context.requestId,
    issuerId: context.actorId,
    subjectId: p['subjectId'],
    polarity,
    factRefs,
    adjudicationIds,
    ...(p['text'] === undefined ? {} : { text: p['text'] }),
    issuedAt: context.state.world.clock.now,
    terms,
    resolveReference: (ref) => resolvesReference(context, ref),
  });
  if (!decided.accepted) return refuse(`attestation:${decided.reason}`);
  const a = decided.value.attestation;
  return commit(
    'feature.attestation-issue',
    {
      worldEvents: envelopes(context, [
        {
          type: 'AttestationIssued',
          payload: {
            attestationId: a.attestationId,
            issuerId: a.issuerId,
            subjectId: a.subjectId,
            polarity: a.polarity,
            factRefs: [...factRefs],
            adjudicationIds: [...adjudicationIds],
            issuedAt: context.state.world.clock.now,
            ...(p['text'] === undefined ? {} : { text: p['text'] }),
          },
        },
      ]),
    },
    { attestationId: a.attestationId },
  );
}

function attestationReply(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  if (!isName(p['attestationId']) || typeof p['text'] !== 'string')
    return refuse('attestation:payload');
  const decided = replyToAttestation(attestationLedger(context), {
    replyId: context.requestId,
    attestationId: p['attestationId'],
    authorId: context.actorId,
    text: p['text'],
    repliedAt: context.state.world.clock.now,
  });
  if (!decided.accepted) return refuse(`attestation:${decided.reason}`);
  return commit(
    'feature.attestation-reply',
    {
      worldEvents: envelopes(context, [
        {
          type: 'AttestationReplied',
          payload: {
            replyId: context.requestId,
            attestationId: p['attestationId'],
            authorId: context.actorId,
            text: p['text'],
            repliedAt: context.state.world.clock.now,
          },
        },
      ]),
    },
    { replyId: context.requestId },
  );
}

function attestationRevoke(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  if (!isName(p['attestationId'])) return refuse('attestation:payload');
  const decided = revokeAttestation(attestationLedger(context), {
    attestationId: p['attestationId'],
    by: context.actorId,
    at: context.state.world.clock.now,
  });
  if (!decided.accepted) return refuse(`attestation:${decided.reason}`);
  return commit(
    'feature.attestation-revoke',
    {
      worldEvents: envelopes(context, [
        {
          type: 'AttestationRevoked',
          payload: {
            attestationId: p['attestationId'],
            revokedAt: context.state.world.clock.now,
            by: context.actorId,
          },
        },
      ]),
    },
    { attestationId: p['attestationId'] },
  );
}

// --- escrow adjudication ---------------------------------------------------------------------

function adjudicationLedgerOf(context: FeatureOperationContext): AdjudicationLedger {
  return readW2bProjection(context.state.world)?.adjudicationLedger ?? {};
}

function adjudicationOpen(context: FeatureOperationContext): FeatureOperationOutcome {
  const clause = context.definition.w2b?.adjudication;
  if (clause === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  const counterpartyId = p['counterpartyId'];
  const adjudicatorId = p['adjudicatorId'];
  if (!isName(counterpartyId) || context.state.world.agents[counterpartyId] === undefined)
    return refuse('adjudication:unknown-counterparty');
  if (!isName(adjudicatorId) || context.state.world.agents[adjudicatorId] === undefined)
    return refuse('adjudication:unknown-adjudicator');
  if (!isPositive(p['escrowAmount'])) return refuse('adjudication:escrow-amount');
  if (!isAmount(p['fee']) || !isAmount(p['consentCap'])) return refuse('adjudication:fee');
  const funderId = p['funderId'] ?? context.actorId;
  if (funderId !== context.actorId && funderId !== counterpartyId)
    return refuse('adjudication:funder-must-be-a-party');
  const hearingWindowMs =
    p['hearingDays'] === undefined
      ? clause.minimumHearingWindowMs
      : (p['hearingDays'] as number) * DAY_MS;
  const appealWindowMs =
    p['appealDays'] === undefined
      ? clause.minimumAppealWindowMs
      : (p['appealDays'] as number) * DAY_MS;
  const parties = [context.actorId, counterpartyId].sort((a, b) => a.localeCompare(b, 'en'));
  // The exact terms both parties consent to; ids derive from them, so both calls agree.
  const agreed = {
    parties,
    adjudicatorId,
    escrowAmount: p['escrowAmount'],
    fee: p['fee'],
    consentCap: p['consentCap'],
    funderId,
    hearingWindowMs,
    appealWindowMs,
    termsKey: p['termsKey'] ?? 'escrow',
  };
  const gate = consentGate(context, 'adjudication.open', counterpartyId, agreed);
  if (!gate.ready) return gate.outcome;
  const termsId = `terms:${gate.other.termsDigest}`;
  const terms: AdjudicationTerms = {
    version: ESCROW_ADJUDICATOR_VERSION,
    termsId,
    escrowId: `escrow:${gate.other.termsDigest}`,
    escrowKind: 'escrow-order',
    escrowAmount: p['escrowAmount'],
    adjudicatorId,
    partyIds: parties,
    consentCap: p['consentCap'],
    hearingWindowMs,
    appealWindowMs,
    fee: p['fee'],
  };
  if ((context.state.world.agents[funderId]?.balance ?? 0) < terms.escrowAmount)
    return refuse('adjudication:funder-insufficient-funds');
  const adjudicationId = `adjudication:${gate.other.termsDigest}`;
  const ledger = adjudicationLedgerOf(context);
  const opened = openAdjudication(ledger, {
    adjudicationId,
    terms,
    clause,
    openedBy: context.actorId,
    at: context.state.world.clock.now,
  });
  if (!opened.accepted) return refuse(`adjudication:${opened.reason}`);
  const handled = handleAdjudicationOpenCommand({
    command: {
      id: context.requestId,
      simulationId: context.manifest.simulationId,
      issuedAt: context.state.world.clock.now,
      actorId: context.actorId,
      nextSequence: nextSequence(context),
      adjudicationId,
    },
    terms,
    ledger,
    clause,
  });
  if (handled.status !== 'accepted') return refuse(`adjudication:${handled.reason}`);
  // W3 court custody: the escrow moves into a domestic custody account instead of leaving
  // circulation (the opening then carries no out-of-circulation funding).
  const custody = custodyEnabled(context)
    ? adjudicationCustodyFunding(context, {
        adjudicationId,
        funderId,
        amount: terms.escrowAmount,
        adjudicatorId,
      })
    : undefined;
  if (custody !== undefined && !custody.ok) return refuse(`adjudication:${custody.reason}`);
  const event = {
    ...handled.event,
    payload: {
      ...handled.event.payload,
      record: opened.value.ledger[adjudicationId],
      ...(custody === undefined
        ? { escrowFunding: [{ partyId: funderId, amount: terms.escrowAmount }] }
        : {}),
    },
  } as unknown as WorldEvent;
  // Both parties consented to these exact terms, so both are notified at the opening instant and
  // the hearing window starts now.
  const notified = notifyAdjudication(opened.value.ledger, {
    adjudicationId,
    by: context.actorId,
    at: context.state.world.clock.now,
  });
  if (!notified.accepted) return refuse(`adjudication:${notified.reason}`);
  const notice = handleAdjudicationNotifyCommand({
    command: {
      id: `${context.requestId}:notify`,
      simulationId: context.manifest.simulationId,
      issuedAt: context.state.world.clock.now,
      actorId: context.actorId,
      nextSequence: nextSequence(context) + 1,
      adjudicationId,
    },
    ledger: opened.value.ledger,
  });
  if (notice.status !== 'accepted') return refuse(`adjudication:${notice.reason}`);
  const noticeEvent = {
    ...notice.event,
    payload: { ...notice.event.payload, record: notified.value.ledger[adjudicationId] },
  } as unknown as WorldEvent;
  return commit(
    'feature.adjudication-open',
    {
      worldEvents: sequenced(context, [...(custody?.ok ? custody.events : []), event, noticeEvent]),
      featureConsents: consumed(gate.own, gate.other, context.state),
    },
    { adjudicationId, termsId },
  );
}

function adjudicationDefend(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  if (!isName(p['adjudicationId'])) return refuse('adjudication:payload');
  const ledger = adjudicationLedgerOf(context);
  const clause = context.definition.w2b?.adjudication as EscrowAdjudicatorTerms;
  const at = context.state.world.clock.now;
  const next = defendAdjudication(ledger, {
    adjudicationId: p['adjudicationId'],
    by: context.actorId,
    at,
    hearingWindowMs: clause.minimumHearingWindowMs,
  });
  if (!next.accepted) return refuse(`adjudication:${next.reason}`);
  const handled = handleAdjudicationDefendCommand({
    command: {
      id: context.requestId,
      simulationId: context.manifest.simulationId,
      issuedAt: at,
      actorId: context.actorId,
      nextSequence: nextSequence(context),
      adjudicationId: p['adjudicationId'],
    },
    ledger,
    hearingWindowMs: clause.minimumHearingWindowMs,
  });
  if (handled.status !== 'accepted') return refuse(`adjudication:${handled.reason}`);
  const event = {
    ...handled.event,
    payload: { ...handled.event.payload, record: next.value.ledger[p['adjudicationId']] },
  } as unknown as WorldEvent;
  return worldCommit(context, 'feature.adjudication-defend', [event], {
    adjudicationId: p['adjudicationId'],
  });
}

function adjudicationDecide(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  if (!isName(p['adjudicationId'])) return refuse('adjudication:payload');
  const ledger = adjudicationLedgerOf(context);
  const record = ledger[p['adjudicationId']];
  if (record === undefined) return refuse('adjudication:unknown');
  if (record.adjudicatorId !== context.actorId) return refuse('adjudication:not-adjudicator');
  const allocation = p['allocation'];
  if (
    !Array.isArray(allocation) ||
    !allocation.every(
      (line) =>
        line !== null &&
        typeof line === 'object' &&
        isName((line as Record<string, unknown>)['partyId']) &&
        isAmount((line as Record<string, unknown>)['amount']),
    )
  )
    return refuse('adjudication:allocation');
  const at = context.state.world.clock.now;
  const clause = context.definition.w2b?.adjudication as EscrowAdjudicatorTerms;
  const hearingWindowMs = clause.minimumHearingWindowMs;
  const decision: AdjudicationDecision = {
    version: ESCROW_ADJUDICATOR_VERSION,
    adjudicationId: p['adjudicationId'],
    termsId: record.termsId,
    status: 'decided',
    allocation: (allocation as { partyId: string; amount: number }[]).map((line) => ({
      partyId: line.partyId,
      amount: line.amount,
    })),
    fee: isAmount(p['fee']) ? p['fee'] : 0,
    decidedAt: at,
  };
  const next = decideAdjudication(ledger, {
    adjudicationId: p['adjudicationId'],
    decision,
    hearingWindowMs,
    at,
  });
  if (!next.accepted) return refuse(`adjudication:${next.reason}`);
  const handled = handleAdjudicationDecideCommand({
    command: {
      id: context.requestId,
      simulationId: context.manifest.simulationId,
      issuedAt: at,
      actorId: context.actorId,
      nextSequence: nextSequence(context),
      adjudicationId: p['adjudicationId'],
    },
    ledger,
    decision,
    hearingWindowMs,
  });
  if (handled.status !== 'accepted') return refuse(`adjudication:${handled.reason}`);
  const event = {
    ...handled.event,
    payload: { ...handled.event.payload, record: next.value.ledger[p['adjudicationId']] },
  } as unknown as WorldEvent;
  return worldCommit(context, 'feature.adjudication-decide', [event], {
    adjudicationId: p['adjudicationId'],
  });
}

function adjudicationEnforce(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  if (!isName(p['adjudicationId'])) return refuse('adjudication:payload');
  const ledger = adjudicationLedgerOf(context);
  const record = ledger[p['adjudicationId']];
  if (record === undefined) return refuse('adjudication:unknown');
  if (!record.partyIds.includes(context.actorId) && record.adjudicatorId !== context.actorId)
    return refuse('adjudication:not-a-participant');
  if (isAdjudicationFrozen(record)) return refuse('adjudication:frozen');
  const clause = context.definition.w2b?.adjudication as EscrowAdjudicatorTerms;
  const at = context.state.world.clock.now;
  const next = enforceAdjudication(ledger, {
    adjudicationId: p['adjudicationId'],
    appealWindowMs: clause.minimumAppealWindowMs,
    at,
  });
  if (!next.accepted) return refuse(`adjudication:${next.reason}`);
  const handled = handleAdjudicationEnforceCommand({
    command: {
      id: context.requestId,
      simulationId: context.manifest.simulationId,
      issuedAt: at,
      actorId: context.actorId,
      nextSequence: nextSequence(context),
      adjudicationId: p['adjudicationId'],
    },
    ledger,
    appealWindowMs: clause.minimumAppealWindowMs,
  });
  if (handled.status !== 'accepted') return refuse(`adjudication:${handled.reason}`);
  const decision = next.value.ledger[p['adjudicationId']]?.decision ?? record.decision;
  // W3 court custody: the settlement leaves the custody account in this same commit.
  const settled =
    adjudicationInCustody(context, p['adjudicationId']) && decision !== undefined
      ? adjudicationCustodySettlement(context, {
          adjudicationId: p['adjudicationId'],
          decision,
          adjudicatorId: record.adjudicatorId,
        })
      : undefined;
  if (settled !== undefined && !settled.ok) return refuse(`adjudication:${settled.reason}`);
  const event = {
    ...handled.event,
    payload: {
      ...handled.event.payload,
      record: next.value.ledger[p['adjudicationId']],
      ...(settled === undefined ? {} : { settledByCustody: true }),
    },
  } as unknown as WorldEvent;
  return worldCommit(
    context,
    'feature.adjudication-enforce',
    [...(settled?.ok ? settled.events : []), event],
    { adjudicationId: p['adjudicationId'] },
  );
}

// --- commons ---------------------------------------------------------------------------------

function commonsBinding(context: FeatureOperationContext, parcelId: unknown) {
  const natural = context.definition.w2b?.naturalStock;
  const laws = context.definition.w2b?.regeneratingStock?.laws ?? [];
  const binding =
    natural?.bindings.find((candidate) => candidate.parcelId === parcelId) ??
    (parcelId === undefined ? natural?.bindings[0] : undefined);
  const law: RegeneratingStockLaw | undefined = laws.find(
    (candidate) => candidate.lawId === binding?.lawId,
  );
  return binding === undefined || law === undefined ? undefined : { binding, law };
}

function commonsBase(context: FeatureOperationContext) {
  return {
    id: context.requestId,
    simulationId: context.manifest.simulationId,
    issuedAt: context.state.world.clock.now,
    actorId: asAgentId(context.actorId),
    nextSequence: nextSequence(context),
  };
}

function commonsLicense(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = context.definition.w2b?.meteredAccess;
  const found = commonsBinding(context, context.payload['parcelId']);
  if (terms === undefined || found === undefined) return refuse('feature-not-defined');
  const quota = context.payload['quota'] ?? terms.defaultQuota;
  if (!isPositive(quota)) return refuse('commons:quota');
  const at = context.state.world.clock.now;
  const commons = readW2bProjection(context.state.world)?.commons;
  const handled = handleMeteredAccessLicenseCommand({
    command: commonsBase(context),
    ledger: commons?.access ?? { licenses: {}, measurements: {} },
    terms,
    license: {
      version: 'metered-access-v1',
      licenseId: context.requestId,
      parcelId: found.binding.parcelId,
      holderId: context.actorId,
      quota,
      // No money moves for a licence in this definition: the fee is zero and the deposit is the
      // agreed figure a later adjudication may reference, not a held balance.
      fee: 0,
      deposit: terms.defaultDeposit,
      adjudicationTermsId: 'none',
      from: at,
      to: at + terms.measurementPeriodDays * DAY_MS,
    },
  });
  if (handled.status !== 'accepted') return refuse(`commons:${handled.reason}`);
  // W3 court custody: the agreed deposit is frozen in custody, not a written figure.
  const deposit = custodyEnabled(context)
    ? meteredDepositCustody(context, { licenseId: context.requestId, amount: terms.defaultDeposit })
    : undefined;
  if (deposit !== undefined && !deposit.ok) return refuse(`commons:deposit:${deposit.reason}`);
  return worldCommit(
    context,
    'feature.commons-license',
    [...handled.events, ...(deposit?.ok ? deposit.events : [])],
    { licenseId: context.requestId },
  );
}

function commonsHarvest(context: FeatureOperationContext): FeatureOperationOutcome {
  const found = commonsBinding(context, context.payload['parcelId']);
  if (found === undefined) return refuse('feature-not-defined');
  const effort = context.payload['effort'] ?? 1;
  if (!isPositive(effort) || effort > 24) return refuse('commons:effort');
  const at = context.state.world.clock.now;
  const commons = readW2bProjection(context.state.world)?.commons;
  const key = `${found.binding.parcelId}/${found.binding.commodity}`;
  const entry = commons?.stock[key];
  if (entry === undefined) return refuse('commons:unknown-stock');
  const license = Object.values(commons?.access.licenses ?? {}).find(
    (candidate) =>
      candidate.holderId === context.actorId &&
      candidate.parcelId === found.binding.parcelId &&
      candidate.from <= at &&
      at < candidate.to,
  );
  if (license === undefined) return refuse('commons:no-active-licence');
  // Whole days since the stock was last settled regenerate first, then the effort harvests.
  const lastAt = commons?.settledAt?.[key] ?? 0;
  const days = Math.max(0, Math.floor(at / DAY_MS) - Math.floor(lastAt / DAY_MS));
  const regenerated = settleRegeneratingStock({ law: found.law, openingStock: entry.stock, days });
  const harvest = harvestNaturalStock({
    law: found.law,
    stock: regenerated.stock,
    effort: effort,
  });
  const events: WorldEvent[] = envelopes(context, [
    {
      type: 'NaturalStockSettled',
      payload: {
        parcelId: found.binding.parcelId,
        commodity: found.binding.commodity,
        stock: harvest.remaining,
        at,
      },
    },
    ...(harvest.harvested > 0
      ? [
          {
            type: 'InventoryChanged',
            payload: {
              agentId: context.actorId,
              itemName: found.binding.commodity,
              delta: harvest.harvested,
              reason: 'natural-stock-harvest',
            },
          },
        ]
      : []),
  ]);
  const measured = handleMeteredAccessMeasureCommand({
    command: { ...commonsBase(context), nextSequence: nextSequence(context) + events.length },
    ledger: commons!.access,
    measurement: {
      version: 'metered-access-v1',
      licenseId: license.licenseId,
      measuredQuantity: harvest.harvested,
      at,
    },
  });
  if (measured.status !== 'accepted') return refuse(`commons:${measured.reason}`);
  return worldCommit(context, 'feature.commons-harvest', [...events, ...measured.events], {
    harvested: harvest.harvested,
    remaining: harvest.remaining,
    regeneratedDays: days,
  });
}

function commonsSurvey(context: FeatureOperationContext): FeatureOperationOutcome {
  const found = commonsBinding(context, context.payload['parcelId']);
  if (found === undefined) return refuse('feature-not-defined');
  const visibility = context.payload['visibility'] ?? 'private';
  if (visibility !== 'private' && visibility !== 'public') return refuse('commons:visibility');
  const commons = readW2bProjection(context.state.world)?.commons;
  const handled = handleNaturalStockSurveyCommand({
    command: commonsBase(context),
    ledger: commons?.stock ?? {},
    surveyId: context.requestId,
    parcelId: found.binding.parcelId,
    commodity: found.binding.commodity,
    visibility,
  });
  if (handled.status !== 'accepted') return refuse(`commons:${handled.reason}`);
  return worldCommit(context, 'feature.commons-survey', handled.events, {
    surveyId: context.requestId,
  });
}

// --- research, inventions and knowledge ------------------------------------------------------

function lawNamed(context: FeatureOperationContext, lawId: unknown) {
  return context.definition.w2?.combinationLaws.find((law) => law.lawId === lawId);
}

function inputsFor(
  context: FeatureOperationContext,
  substitutions: readonly { readonly commodity: string; readonly quantity: number }[],
) {
  // Unattributed goods sit at the middle of every dimension of the town's attribute space.
  const dimensions = context.definition.w2?.attributeSpace.dimensions ?? [];
  const coordinates = Object.fromEntries(
    dimensions.map((dimension) => [dimension.id, (dimension.min + dimension.max) / 2]),
  );
  return substitutions.map((entry) => ({ ...entry, coordinates }));
}

function rootArtifactIds(context: FeatureOperationContext): readonly string[] {
  return (
    informationClause<{ readonly rootArtifactIds: readonly string[] }>(
      context,
      'invention-registry-v1',
    )?.rootArtifactIds ?? []
  );
}

function researchStart(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = context.definition.w2b?.researchTrials;
  if (terms === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['parentArtifactId'])) return refuse('research:parent');
  const law = lawNamed(context, p['lawId']);
  if (law === undefined) return refuse('research:unknown-law');
  const substitutions = p['substitutions'];
  if (
    !Array.isArray(substitutions) ||
    substitutions.length === 0 ||
    !substitutions.every(
      (entry) =>
        entry !== null &&
        typeof entry === 'object' &&
        isName((entry as Record<string, unknown>)['commodity']) &&
        isPositive((entry as Record<string, unknown>)['quantity']),
    )
  )
    return refuse('research:substitutions');
  const technique = p['technique'] ?? { technique: law.technique.value };
  if (
    technique === null ||
    typeof technique !== 'object' ||
    !Object.values(technique).every((value) => typeof value === 'number')
  )
    return refuse('research:technique');
  const roots = rootArtifactIds(context);
  const registry = registryStateOf(context.state.world)?.registry;
  const handled = handleStartResearchTrial({
    command: command(context, {
      setting: {
        version: 'research-trials-v1',
        trialId: context.requestId,
        researcherId: context.actorId,
        parentArtifactId: p['parentArtifactId'],
        lawId: law.lawId,
        technique: technique as Record<string, number>,
        substitutions: (substitutions as { commodity: string; quantity: number }[]).map(
          (entry) => ({ commodity: entry.commodity, quantity: entry.quantity }),
        ),
      },
      maxTrialsPerResident: terms.maxTrialsPerResident,
    }),
    projection: context.state.world,
    parentIsRoot: roots.includes(p['parentArtifactId']),
    holdsParent:
      registry?.holdings[`${context.actorId}/${p['parentArtifactId']}`] !== undefined ||
      registry?.records[p['parentArtifactId']]?.registrantId === context.actorId,
    nextSequence: nextSequence(context),
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  return worldCommit(context, 'feature.research-start', handled.events, {
    trialId: context.requestId,
  });
}

function researchComplete(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  const trial = researchStateOf(context.state.world)?.trials[p['trialId'] as string];
  if (trial === undefined) return refuse('research:unknown-trial');
  if (trial.setting.researcherId !== context.actorId) return refuse('research:not-researcher');
  const law = lawNamed(context, trial.setting.lawId);
  if (law === undefined) return refuse('research:unknown-law');
  const quantity = p['quantity'] ?? 1;
  if (!isPositive(quantity)) return refuse('research:quantity');
  const job = context.state.world.agents[context.actorId]?.job;
  const mastery =
    job === null || job === undefined
      ? 0.5
      : (masteryStateOf(context.state.world)?.readings[`${context.actorId}/${job}`]?.mastery ??
        0.5);
  const handled = handleCompleteResearchTrial({
    command: command(context, {
      trialId: trial.setting.trialId,
      law,
      dimensions: context.definition.w2?.attributeSpace.dimensions ?? [],
      inputs: inputsFor(context, trial.setting.substitutions),
      quantity: quantity,
      mastery,
      seed: context.manifest.seed,
    }),
    projection: context.state.world,
    nextSequence: nextSequence(context),
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  // The trial fact carries the inputs and the output; the attribute batch rides only with the
  // attribute ledger, which a research trial does not open here.
  const trialFact = handled.events.filter((event) => event.type === 'ResearchTrialCompleted');
  return worldCommit(context, 'feature.research-complete', trialFact, {
    trialId: trial.setting.trialId,
    outputCommodity: law.outputCommodity,
  });
}

function inventionRegister(context: FeatureOperationContext): FeatureOperationOutcome {
  const clause = informationClause<{ readonly registrationFee: number }>(
    context,
    'invention-registry-v1',
  );
  if (clause === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  const trial = researchStateOf(context.state.world)?.trials[p['trialId'] as string];
  const completed = trial?.completed;
  if (trial === undefined || completed === undefined)
    return refuse('invention:trial-not-completed');
  const law = lawNamed(context, completed.lawId);
  if (law === undefined) return refuse('invention:unknown-law');
  const secrecy = p['secrecy'] ?? 'public';
  if (secrecy !== 'public' && secrecy !== 'secret') return refuse('invention:secrecy');
  const spec: ArtifactSpec = {
    version: 'invention-registry-v1',
    parentArtifactId: completed.parentArtifactId,
    lawId: completed.lawId,
    technique: completed.technique,
    substitutions: completed.substitutions,
  };
  const handled = handleRegisterInvention({
    command: command(context, {
      spec,
      kind: 'recipe-variant',
      secrecy,
      trialFactId: trial.setting.trialId,
      rootArtifactIds: rootArtifactIds(context),
      fee: clause.registrationFee,
      treasuryAccountId: 'town',
    }),
    projection: context.state.world,
    review: (candidate) =>
      reviewInventionSpec({
        spec: candidate,
        law,
        dimensions: context.definition.w2?.attributeSpace.dimensions ?? [],
        inputs: inputsFor(context, completed.substitutions),
        outputCommodity: completed.outputCommodity,
        quantity: completed.quantity,
        mastery: 0.5,
        seed: context.manifest.seed,
        trialId: trial.setting.trialId,
        priceOf: (commodity) => referencePrice(context, commodity),
      }),
    nextSequence: nextSequence(context),
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  const registered = handled.events.find((event) => event.type === 'InventionRegistered');
  return worldCommit(context, 'feature.invention-register', handled.events, {
    status: registered === undefined ? 'refused' : 'registered',
  });
}

/** A two-party transfer of an artifact: both parties consent to the same exact terms. */
function knowledgeTransfer(
  context: FeatureOperationContext,
  kind: 'teach' | 'license',
): FeatureOperationOutcome {
  const transferTerms = context.definition.w2b?.knowledgeTransfer;
  if (transferTerms === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  const registry = registryStateOf(context.state.world)?.registry;
  const record = registry?.records[p['artifactId'] as string];
  if (record === undefined) return refuse('knowledge:unknown-artifact');
  const fee = p['fee'] ?? 0;
  if (!isAmount(fee)) return refuse('knowledge:fee');
  const holds = (id: string) =>
    record.registrantId === id || registry?.holdings[`${id}/${record.artifactId}`] !== undefined;
  // The caller names the other side; who teaches is who holds the artifact.
  const otherId = p['counterpartyId'];
  if (!isName(otherId) || context.state.world.agents[otherId] === undefined)
    return refuse('knowledge:unknown-counterparty');
  const teacherId = holds(context.actorId) ? context.actorId : otherId;
  const learnerId = teacherId === context.actorId ? otherId : context.actorId;
  if (!holds(teacherId)) return refuse('knowledge:teacher-does-not-hold');
  if (holds(learnerId)) return refuse('knowledge:already-held');
  const gate = consentGate(context, `knowledge.${kind}`, otherId, {
    artifactId: record.artifactId,
    teacherId,
    learnerId,
    fee,
  });
  if (!gate.ready) return gate.outcome;
  const handled =
    kind === 'teach'
      ? handleTeachKnowledge({
          command: command(
            context,
            {
              copyId: context.requestId,
              artifactId: record.artifactId,
              parentArtifactId: record.spec.parentArtifactId,
              teacherId,
              learnerId,
              parentTechnique: record.spec.technique,
              terms: transferTerms,
              seed: context.manifest.seed,
              fee,
            },
            teacherId,
          ),
          projection: context.state.world,
          nextSequence: nextSequence(context),
        })
      : handleLicenseKnowledge({
          command: command(
            context,
            {
              licenseId: context.requestId,
              artifactId: record.artifactId,
              holderId: learnerId,
              fee,
            },
            teacherId,
          ),
          projection: context.state.world,
          nextSequence: nextSequence(context),
        });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  return commit(
    `feature.knowledge-${kind}`,
    {
      worldEvents: sequenced(context, handled.events),
      featureConsents: consumed(gate.own, gate.other, context.state),
    },
    { artifactId: record.artifactId, holderId: learnerId },
  );
}

// --- contacts, introductions, notices --------------------------------------------------------

function contactsFamily(context: FeatureOperationContext) {
  return context.state.w2b?.families['contacts'] ?? {};
}

function contactsExchange(context: FeatureOperationContext): FeatureOperationOutcome {
  const otherId = context.payload['otherId'];
  if (!isName(otherId) || context.state.world.agents[otherId] === undefined)
    return refuse('contacts:unknown-person');
  if (otherId === context.actorId) return refuse('contacts:self');
  const here = hereOf(context);
  if (here === null || here !== hereOf(context, otherId))
    return refuse('contacts:not-face-to-face');
  const gate = consentGate(context, 'contacts.exchange', otherId, {
    parties: [context.actorId, otherId].sort((a, b) => a.localeCompare(b, 'en')),
    placeId: here,
  });
  if (!gate.ready) return gate.outcome;
  const at = context.state.world.clock.now;
  const added = (ownerId: string, contactId: string) => ({
    type: 'ContactAdded',
    payload: {
      ownerId,
      contactId,
      source: 'face-to-face-exchange',
      sourceFactId: context.requestId,
      addedAt: at,
    },
  });
  return commit(
    'feature.contacts-exchange',
    {
      worldEvents: envelopes(context, [
        added(context.actorId, otherId),
        added(otherId, context.actorId),
      ]),
      featureConsents: consumed(gate.own, gate.other, context.state),
    },
    { contactId: otherId, placeId: here },
  );
}

function introductionPropose(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  const parties = names(p['partyIds']);
  if (parties === undefined || parties.length !== 2 || parties[0] === parties[1])
    return refuse('introduction:parties');
  const entries = (contactsFamily(context)['entries'] ?? {}) as Readonly<
    Record<string, { readonly sourceFactId: string }>
  >;
  // Absent references: the committed facts the introducer knows each party by.
  const given = names(p['factRefs']);
  if (given === undefined) return refuse('introduction:fact-refs');
  const factRefs =
    given.length > 0
      ? given
      : [
          ...new Set(
            parties
              .map((party) => entries[`${context.actorId}/${party}`]?.sourceFactId)
              .filter((ref): ref is string => ref !== undefined),
          ),
        ];
  const book = { entries: entries as never };
  const decided = decideIntroduction({
    book,
    introduction: {
      version: 'introductions-v1',
      introductionId: context.requestId,
      introducerId: context.actorId,
      partyIds: [parties[0]!, parties[1]!],
      factRefs,
      proposedAt: context.state.world.clock.now,
      status: 'proposed',
    } as never,
  });
  if (!decided.accepted) return refuse(`introduction:${decided.reason}`);
  return commit(
    'feature.introduction-propose',
    {
      worldEvents: envelopes(context, [
        {
          type: 'IntroductionProposed',
          payload: {
            introductionId: context.requestId,
            introducerId: context.actorId,
            partyIds: [parties[0], parties[1]],
            factRefs,
            proposedAt: context.state.world.clock.now,
          },
        },
      ]),
    },
    { introductionId: context.requestId },
  );
}

function introductionAccept(context: FeatureOperationContext): FeatureOperationOutcome {
  const introductionId = context.payload['introductionId'];
  const introductions = (context.state.w2b?.families['introductions']?.['introductions'] ??
    {}) as Readonly<
    Record<string, { readonly partyIds: readonly string[]; readonly status: string }>
  >;
  const introduction = isName(introductionId) ? introductions[introductionId] : undefined;
  if (introduction === undefined) return refuse('introduction:unknown');
  if (introduction.status !== 'proposed') return refuse('introduction:not-open');
  if (!introduction.partyIds.includes(context.actorId)) return refuse('introduction:not-a-party');
  const otherId = introduction.partyIds.find((id) => id !== context.actorId)!;
  const gate = consentGate(context, 'introduction.accept', otherId, { introductionId });
  if (!gate.ready) return gate.outcome;
  return commit(
    'feature.introduction-accept',
    {
      worldEvents: envelopes(context, [
        {
          type: 'IntroductionAccepted',
          payload: { introductionId, at: context.state.world.clock.now },
        },
      ]),
      featureConsents: consumed(gate.own, gate.other, context.state),
    },
    { introductionId },
  );
}

/** Who controls a place: the owner of the open enterprise there, else nobody but the author. */
function placeController(context: FeatureOperationContext, placeId: string): string | undefined {
  return Object.values(context.state.world.enterprises).find(
    (enterprise) =>
      enterprise.status !== 'closed' &&
      (enterprise as { readonly locationId?: string | null }).locationId === placeId,
  )?.ownerAgentId;
}

function noticePost(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = informationClause<PlaceNoticesTerms>(context, 'place-notices-v1');
  if (terms === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (typeof p['body'] !== 'string') return refuse('notice:body');
  const here = hereOf(context);
  if (here === null) return refuse('notice:not-present');
  const durationMs =
    p['durationHours'] === undefined ? undefined : (p['durationHours'] as number) * HOUR_MS;
  const decided = decidePostNotice(terms, {
    noticeId: context.requestId,
    placeId: here,
    authorId: context.actorId,
    authorPlaceId: here,
    postedAt: context.state.world.clock.now,
    ...(durationMs === undefined ? {} : { durationMs }),
    body: p['body'],
    ...(p['withContact'] === true ? { contactId: context.actorId } : {}),
  });
  if (!decided.accepted) return refuse(`notice:${decided.reason}`);
  const notice = decided.notice;
  return commit(
    'feature.notice-post',
    {
      worldEvents: envelopes(context, [
        {
          type: 'PlaceNoticePosted',
          payload: {
            noticeId: notice.noticeId,
            placeId: notice.placeId,
            authorId: notice.authorId,
            postedAt: notice.postedAt,
            expiresAt: notice.expiresAt,
            body: notice.body,
            ...(notice.contactId === undefined ? {} : { contactId: notice.contactId }),
          },
        },
      ]),
    },
    { noticeId: notice.noticeId, placeId: notice.placeId, expiresAt: notice.expiresAt },
  );
}

function noticeWithdraw(context: FeatureOperationContext): FeatureOperationOutcome {
  const notices = (context.state.w2b?.families['placeNotices']?.['notices'] ?? {}) as Readonly<
    Record<string, Parameters<typeof decideWithdrawNotice>[0]['notice']>
  >;
  const notice = notices[context.payload['noticeId'] as string];
  if (notice === undefined) return refuse('notice:unknown');
  const controllerId = placeController(context, notice.placeId) ?? notice.authorId;
  const decided = decideWithdrawNotice({
    notice,
    actorId: context.actorId,
    controllerId,
    at: context.state.world.clock.now,
  });
  if (!decided.accepted) return refuse(`notice:${decided.reason}`);
  return commit(
    'feature.notice-withdraw',
    {
      worldEvents: envelopes(context, [
        {
          type: 'PlaceNoticeWithdrawn',
          payload: {
            noticeId: notice.noticeId,
            withdrawnBy: context.actorId,
            at: context.state.world.clock.now,
          },
        },
      ]),
    },
    { noticeId: notice.noticeId },
  );
}

function noticeRead(context: FeatureOperationContext): FeatureOperationOutcome {
  const here = hereOf(context);
  if (here === null) return refuse('notice:not-present');
  return read({
    placeId: here,
    notices: noticesReadableAt(context.state.w2b?.families['placeNotices'] ?? {}, {
      placeId: here,
      readerPlaceId: here,
      at: context.state.world.clock.now,
    }),
  });
}

// --- commercial freedom ----------------------------------------------------------------------

/**
 * The premises a venue may open on: a land parcel the actor, or an enterprise the actor owns,
 * holds the current lease of. Floor area is the parcel's; condition is the
 * built-stock building's on that parcel when one exists, else new; comfort has no reading in this
 * definition and is neutral.
 */
function venueHolding(
  context: FeatureOperationContext,
  premisesId: string,
): { readonly holding: VenuePremisesHolding; readonly payee: BundleParty } | string {
  const ledger = context.state.w1?.leases;
  const parcel = ledger?.parcels[premisesId];
  if (ledger === undefined || parcel === undefined) return 'unknown-premises';
  const leaseId = ledger.currentLeaseByParcel[premisesId];
  const lessee = leaseId === undefined ? undefined : ledger.leases[leaseId]?.lesseeId;
  const world = context.state.world;
  const enterprise = lessee === undefined ? undefined : world.enterprises[lessee];
  const actorHolds = lessee === context.actorId || enterprise?.ownerAgentId === context.actorId;
  if (!actorHolds) return 'premises-not-held';
  const building = Object.values(builtStockLedgerOf(world)?.buildings ?? {}).find(
    (candidate) => candidate.parcelId === premisesId,
  ) as { readonly condition?: number } | undefined;
  return {
    holding: {
      premisesId,
      ownerId: parcel.owner,
      tenantId: context.actorId,
      floorArea: parcel.areaSqm,
      condition: building?.condition ?? 1,
      comfort: 0.5,
    },
    payee:
      enterprise !== undefined && enterprise.ownerAgentId === context.actorId
        ? { kind: 'enterprise', id: lessee! }
        : { kind: 'agent', id: context.actorId },
  };
}

function venueOpen(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = context.definition.w2b?.commerce?.customVenue;
  if (terms === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['premisesId'])) return refuse('venue:premises');
  if (typeof p['serviceLabel'] !== 'string') return refuse('venue:service-label');
  if (!isAmount(p['unitPrice'])) return refuse('venue:unit-price');
  const held = venueHolding(context, p['premisesId']);
  if (typeof held === 'string') return refuse(`venue:${held}`);
  const handled = handleOpenCustomVenue({
    command: command(context, {
      venueId: isName(p['venueId']) ? p['venueId'] : context.requestId,
      premisesId: p['premisesId'],
      serviceLabel: p['serviceLabel'],
      unitPrice: p['unitPrice'],
    }),
    projection: context.state.world,
    terms,
    holding: held.holding,
    payee: held.payee,
    nextSequence: nextSequence(context),
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  return worldCommit(context, 'feature.venue-open', handled.events, {
    venueId: isName(p['venueId']) ? p['venueId'] : context.requestId,
  });
}

function venueBook(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = context.definition.w2b?.commerce?.customVenue;
  if (terms === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  const state = commerceFreedomStateOf(context.state.world);
  const venue = state?.venues.venues[p['venueId'] as string];
  if (venue === undefined) return refuse('venue:unknown-venue');
  const minutes = p['stayMinutes'] ?? 60;
  if (!Number.isSafeInteger(minutes) || (minutes as number) < 1) return refuse('venue:stay');
  // The first free seat when none is named.
  const at = context.state.world.clock.now;
  const stayMs = (minutes as number) * 60_000;
  const taken = new Set(
    (state!.venues.bookings[venue.venueId] ?? [])
      .filter(
        (booking) => booking.slotStart < at + stayMs && at < booking.slotStart + booking.stayMs,
      )
      .map((booking) => booking.seat),
  );
  let seat = p['seat'] as number | undefined;
  if (seat === undefined)
    for (let candidate = 1; candidate <= venue.capacity; candidate += 1)
      if (!taken.has(candidate)) {
        seat = candidate;
        break;
      }
  if (seat === undefined) return refuse('venue:venue-full');
  const building = Object.values(builtStockLedgerOf(context.state.world)?.buildings ?? {}).find(
    (candidate) => candidate.parcelId === venue.premisesId,
  ) as { readonly condition?: number } | undefined;
  const handled = handleBookCustomVenue({
    command: command(context, {
      bookingId: context.requestId,
      venueId: venue.venueId,
      seat,
      stayMs,
    }),
    projection: context.state.world,
    terms,
    buildingCondition: building?.condition ?? 1,
    comfort: 0.5,
    nextSequence: nextSequence(context),
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  return worldCommit(context, 'feature.venue-book', handled.events, {
    bookingId: context.requestId,
    seat,
    price: venue.unitPrice,
  });
}

function bundleItems(value: unknown): readonly BundleItem[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items: BundleItem[] = [];
  for (const raw of value) {
    if (raw === null || typeof raw !== 'object') return undefined;
    const entry = raw as Record<string, unknown>;
    if (!isName(entry['commodity']) || !isPositive(entry['quantity'])) return undefined;
    items.push({ commodity: entry['commodity'], quantity: entry['quantity'] });
  }
  return items;
}

function bundlePublish(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = context.definition.w2b?.commerce?.bundles;
  if (terms === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  const items = bundleItems(p['items']);
  if (items === undefined) return refuse('bundle:items');
  if (!isPositive(p['price'])) return refuse('bundle:price');
  const seller = actingParty(context.state.world, context.actorId, p['enterpriseId']);
  if (typeof seller === 'string') return refuse(`bundle:${seller}`);
  const goods = new Set(context.definition.economy.goods.goods.map((good) => good.name));
  for (const item of items) if (!goods.has(item.commodity)) return refuse('bundle:unknown-good');
  const rawCard = p['card'];
  let card: { totalUses: number; price: number; validityMs: number } | undefined;
  if (rawCard !== undefined) {
    if (rawCard === null || typeof rawCard !== 'object') return refuse('bundle:card');
    const c = rawCard as Record<string, unknown>;
    card = {
      totalUses: c['uses'] as number,
      price: c['price'] as number,
      validityMs: ((c['validDays'] as number) ?? 30) * DAY_MS,
    };
  }
  const bundleId = isName(p['bundleId']) ? p['bundleId'] : context.requestId;
  const handled = handlePublishBundle({
    command: command(context, {
      bundleId,
      items,
      serviceText: typeof p['serviceText'] === 'string' ? p['serviceText'] : '',
      price: p['price'],
      ...(card === undefined ? {} : { card }),
    }),
    projection: context.state.world,
    terms,
    seller,
    nextSequence: nextSequence(context),
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  return worldCommit(context, 'feature.bundle-publish', handled.events, { bundleId });
}

function bundleBuy(context: FeatureOperationContext): FeatureOperationOutcome {
  const quantity = context.payload['quantity'] ?? 1;
  if (!Number.isSafeInteger(quantity) || (quantity as number) < 1) return refuse('bundle:quantity');
  const handled = handleBuyBundle({
    command: command(context, {
      bundleId: context.payload['bundleId'] as string,
      quantity: quantity as number,
    }),
    projection: context.state.world,
    nextSequence: nextSequence(context),
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  return worldCommit(context, 'feature.bundle-buy', handled.events, {
    saleId: context.requestId,
  });
}

function cardBuy(context: FeatureOperationContext): FeatureOperationOutcome {
  const cardId = isName(context.payload['cardId']) ? context.payload['cardId'] : context.requestId;
  const handled = handleBuyPrepaidCard({
    command: command(context, { cardId, bundleId: context.payload['bundleId'] as string }),
    projection: context.state.world,
    nextSequence: nextSequence(context),
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  return worldCommit(context, 'feature.card-buy', handled.events, { cardId });
}

function cardRedeem(context: FeatureOperationContext): FeatureOperationOutcome {
  const uses = context.payload['uses'] ?? 1;
  if (!Number.isSafeInteger(uses) || (uses as number) < 1) return refuse('prepaid-card:uses');
  const handled = handleRedeemPrepaidCard({
    command: command(context, {
      cardId: context.payload['cardId'] as string,
      uses: uses as number,
      redemptionId: context.requestId,
    }),
    projection: context.state.world,
    nextSequence: nextSequence(context),
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  return worldCommit(context, 'feature.card-redeem', handled.events, {
    cardId: context.payload['cardId'],
  });
}

function cardRefund(context: FeatureOperationContext): FeatureOperationOutcome {
  const handled = handleRefundPrepaidCard({
    command: command(context, { cardId: context.payload['cardId'] as string }),
    projection: context.state.world,
    nextSequence: nextSequence(context),
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  return worldCommit(context, 'feature.card-refund', handled.events, {
    cardId: context.payload['cardId'],
  });
}

function contactsList(context: FeatureOperationContext): FeatureOperationOutcome {
  return read({ contacts: contactsInBook(contactsFamily(context), context.actorId) });
}

const OPERATIONS: Readonly<
  Record<W2bFeatureOperation, (context: FeatureOperationContext) => FeatureOperationOutcome>
> = {
  'insurance.buy': insuranceBuy,
  'insurance.claim': insuranceClaim,
  'attestation.issue': attestationIssue,
  'attestation.reply': attestationReply,
  'attestation.revoke': attestationRevoke,
  'adjudication.open': adjudicationOpen,
  'adjudication.defend': adjudicationDefend,
  'adjudication.decide': adjudicationDecide,
  'adjudication.enforce': adjudicationEnforce,
  'commons.license': commonsLicense,
  'commons.harvest': commonsHarvest,
  'commons.survey': commonsSurvey,
  'research.start': researchStart,
  'research.complete': researchComplete,
  'invention.register': inventionRegister,
  'knowledge.teach': (context) => knowledgeTransfer(context, 'teach'),
  'knowledge.license': (context) => knowledgeTransfer(context, 'license'),
  'contacts.exchange': contactsExchange,
  'contacts.list': contactsList,
  'introduction.propose': introductionPropose,
  'introduction.accept': introductionAccept,
  'notice.post': noticePost,
  'notice.withdraw': noticeWithdraw,
  'notice.read': noticeRead,
  'venue.open': venueOpen,
  'venue.book': venueBook,
  'bundle.publish': bundlePublish,
  'bundle.buy': bundleBuy,
  'card.buy': cardBuy,
  'card.redeem': cardRedeem,
  'card.refund': cardRefund,
};

/** Runs one W2b operation; the caller has already checked that its feature is enabled. */
export function runW2bFeatureOperation(
  operation: W2bFeatureOperation,
  context: FeatureOperationContext,
): FeatureOperationOutcome {
  return OPERATIONS[operation](context);
}
