/**
 * The thirteen `feature.invoke` operations of integration batch 4 (W1 credit/land/reports and the
 * W2a built stock, birth, presence, interrupt filter, utility and waste acts).
 *
 * Each operation calls the owning track's real handler over committed state and returns either a
 * refusal (a stable reason, never a silent success), a read, or the effects one ordinary commit
 * applies. Nothing here reads a clock beyond the world's own `clock.now`, draws randomness or
 * touches I/O; the runtime owns idempotence and the journal.
 *
 * Two-party acts (a sublease, a pregnancy, a licence) run only when the other party accepts: the
 * first party's call proposes an agreement (agreements-v1, gen2) whose one leg is the act, the
 * counterparty sees it in their brief and accepts it, and the acceptance performs the act through
 * the same handler. Neither party can consent for the other.
 */
import { createHash } from 'node:crypto';
import { proposeAgreement, type AgreementLeg } from '@aivilization/agreements';
import { agreementRulesOf } from './agreements/agreementPolicy';
import { nextAgreementId } from './agreements/agreementIds';
import {} from '@aivilization/commerce';
import {
  createEventEnvelope,
  refusal,
  type RefusalReason,
  reasonOfError,
} from '@aivilization/sim-core';
import {
  EMERGENCY_CATEGORIES,
  type EmergencyCategory,
  type InterruptFilterPreferences,
} from '@aivilization/society';
import {
  utilityNetworkLedgerOf,
  wasteStockLedgerOf,
  type TownDefinition,
  type WorldCommandPolicies,
  type WorldEvent,
} from '@aivilization/world';
import { countyOpeningOfDefinition } from './countyG2Founding';
import { activePartnersOf } from './household/householdRegistry';
import { landGrant } from './property/land';
import { FIRM_DECISION } from './enterprise/firmDecision';
import { firmDecide } from './enterprise/firmDecisions';
import type { HouseholdRegistryState } from './household/householdTypes';
import { interruptPreferencesOf } from './interrupts/interruptFilter';
import { lifeCourseV2PolicyOf } from './lifeCourse/policy';
import { startPregnancy } from './lifeCourse/service';
import { stableJson } from './jsonCommitments';
import { yuanText } from './units/humanUnits';
import type {
  FeatureConsent,
  OpenSocietyEffects,
  OpenSocietyManifest,
  OpenSocietyState,
} from './types';

/** The operations this module performs; the runtime dispatches the other fourteen itself. */
export const BATCH4_FEATURE_OPERATIONS = ['birth.agree', 'utility.connect', FIRM_DECISION] as const;
export type Batch4FeatureOperation = (typeof BATCH4_FEATURE_OPERATIONS)[number];

export function isBatch4FeatureOperation(name: string): name is Batch4FeatureOperation {
  return (BATCH4_FEATURE_OPERATIONS as readonly string[]).includes(name);
}

export type FeatureOperationContext = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly definition: TownDefinition;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
  readonly requestId: string;
  readonly payload: Readonly<Record<string, unknown>>;
  /** Set when an agreement's accepted act is performing this operation (`trial` in its dry run). */
  readonly agreementId?: string;
};

export type FeatureOperationOutcome =
  | { readonly kind: 'refused'; readonly reason: RefusalReason }
  | { readonly kind: 'read'; readonly data: unknown }
  | {
      readonly kind: 'commit';
      readonly capability: string;
      readonly effects: OpenSocietyEffects;
      readonly data: unknown;
    };

const refuse = (reason: RefusalReason): FeatureOperationOutcome => ({ kind: 'refused', reason });
const read = (data: unknown): FeatureOperationOutcome => ({ kind: 'read', data });
const commit = (
  capability: string,
  effects: OpenSocietyEffects,
  data: unknown,
): FeatureOperationOutcome => ({ kind: 'commit', capability, effects, data });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Canonical digest of the exact terms two parties consent to (key order does not matter). */
function termsDigest(value: unknown): string {
  const canonical = (input: unknown): unknown =>
    Array.isArray(input)
      ? input.map(canonical)
      : isRecord(input)
        ? Object.fromEntries(
            Object.keys(input)
              .sort()
              .map((key) => [key, canonical(input[key])]),
          )
        : input;
  return createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex')
    .slice(0, 32);
}

/** Envelopes for one commit's world events, numbered after the committed sequence. */
export function envelopes(
  context: FeatureOperationContext,
  facts: readonly { readonly type: string; readonly payload: unknown }[],
): WorldEvent[] {
  return facts.map(
    (fact, index) =>
      createEventEnvelope({
        id: `${context.requestId}:${fact.type}:${index}`,
        simulationId: context.manifest.simulationId,
        commandId: context.requestId,
        type: fact.type,
        occurredAt: context.state.world.clock.now,
        sequence: context.state.worldSequence + 1 + index,
        payload: fact.payload,
      }) as unknown as WorldEvent,
  );
}

/** Renumbers handler-built events after the committed sequence, keeping their content. */
export function sequenced(
  context: FeatureOperationContext,
  events: readonly WorldEvent[],
): WorldEvent[] {
  return events.map((event, index) => ({
    ...event,
    sequence: context.state.worldSequence + 1 + index,
  }));
}

/**
 * agreements-v1: the agreement whose acceptance is performing an institution's two-party act right
 * now (set by the settlement port around the act's own handler; everything here is synchronous).
 */
let agreedAct:
  | {
      readonly agreementId: string;
      readonly operation: string;
      readonly proposerId: string;
      readonly counterpartyIds: readonly string[];
    }
  | undefined;

/**
 * The act port's runner (`agreements/actPort.ts` registers it on load): runs an operation as an
 * accepted agreement's act. The gate uses it to try a proposal before making it, so an offer that
 * could not be carried out now is refused with the institution's own reason instead of proposed.
 */
let agreedActRunner:
  | ((input: {
      readonly context: FeatureOperationContext;
      readonly operation: string;
      readonly counterpartyIds: readonly string[];
    }) => FeatureOperationOutcome)
  | undefined;
export function registerAgreedActRunner(runner: NonNullable<typeof agreedActRunner>): void {
  agreedActRunner = runner;
}

/** Runs `perform` as the accepted agreement's act: its consent gate is open for exactly this act. */
export function withAgreedAct<T>(act: NonNullable<typeof agreedAct>, perform: () => T): T {
  const previous = agreedAct;
  agreedAct = act;
  try {
    return perform();
  } finally {
    agreedAct = previous;
  }
}

/** A short human line for an act leg: the operation and its arguments as the proposer wrote them. */
function actSummary(operation: string, payload: Readonly<Record<string, unknown>>): string {
  // The acts a menu starts read as words in the other side's waiting line, not as JSON.
  if (operation === FIRM_DECISION) return String(payload['summary']);
  if (operation === 'birth.agree' && typeof payload['carryingPartnerId'] === 'string')
    return `要个孩子（${String(payload['carryingPartnerId'])} 怀孕）`;
  if (operation === 'subscription.open')
    return `订专栏 ${String(payload['periods'])} 期，每期 ${String(payload['feePerPeriod'])} 元（${String(payload['subscriberId'])} 订 ${String(payload['publisherId'])} 的）`;
  if (operation === 'service.order') {
    const effect = payload['effect'];
    const kind =
      effect !== null && typeof effect === 'object' && 'kind' in effect
        ? String((effect as { kind?: unknown }).kind)
        : '服务';
    const note =
      typeof payload['note'] === 'string' && payload['note'].trim() !== ''
        ? payload['note']
        : undefined;
    const priceCents = typeof payload['priceCents'] === 'number' ? payload['priceCents'] : 0;
    return note ?? `服务订单（${kind}）：${yuanText(priceCents)}`;
  }
  if (operation === 'land.grant') {
    const parcelId = typeof payload['parcelId'] === 'string' ? payload['parcelId'] : '公地';
    const offer = typeof payload['offer'] === 'number' ? payload['offer'] : undefined;
    if (payload['homestead'] === true)
      return `申请宅基地 ${parcelId}${offer === undefined ? '' : `，宅基地分配费 ${yuanText(offer)}`}`;
    return `申请批地 ${parcelId}${offer === undefined ? '' : `，报价 ${yuanText(offer)}`}`;
  }
  if (operation === 'building.contract')
    return `在 ${String(payload['parcelId'])} 包工包料盖楼，总价 ${yuanText(Number(payload['price']))}`;
  if (operation === 'property.sell')
    return `买卖房产 ${String(payload['propertyId'])}，${yuanText(Number(payload['price']))}`;
  if (operation === 'property.lien')
    return `抵押房产 ${String(payload['propertyId'])}，担保 ${yuanText(Number(payload['amount']))}`;
  const args = JSON.stringify(payload);
  return `${operation} ${args.length > 300 ? `${args.slice(0, 299)}…` : args}`;
}

/**
 * The consent gate of an act that needs somebody else's yes (gen2, agreements-v1), one person's or
 * several people's. The first party's call does not perform the act: it proposes an agreement whose
 * one leg is this act with these arguments, addressed to all of them; each reads it in their brief
 * and answers with one `respond`. The last yes performs the act through this same handler, as its
 * proposer; that is the only way the gate opens. A town without agreements cannot perform two-party acts (generation 1's
 * byte-identical consent records are gone; gen-1 towns run at tag `society-gen1`).
 */
export function consentGate(
  context: FeatureOperationContext,
  operation: string,
  counterparty: string | readonly string[],
  terms: unknown,
  /** Promises the agreement carries beside the act (a sale's handover by a date). */
  extraLegs: readonly AgreementLeg[] = [],
):
  | { readonly ready: true; readonly own: FeatureConsent; readonly other: FeatureConsent }
  | { readonly ready: false; readonly outcome: FeatureOperationOutcome } {
  const counterpartyIds = typeof counterparty === 'string' ? [counterparty] : counterparty;
  const first = counterpartyIds[0]!;
  const digest = termsDigest(terms);
  const at = context.state.world.clock.now;
  const consent = (actorId: string, other: string): FeatureConsent => ({
    key: `${operation}:${digest}:${actorId}`,
    operation,
    actorId,
    counterpartyId: other,
    termsDigest: digest,
    at,
  });
  if (
    agreedAct !== undefined &&
    agreedAct.operation === operation &&
    agreedAct.proposerId === context.actorId &&
    agreedAct.counterpartyIds.length === counterpartyIds.length &&
    counterpartyIds.every((id) => agreedAct!.counterpartyIds.includes(id))
  )
    return {
      ready: true,
      own: consent(context.actorId, first),
      other: consent(first, context.actorId),
    };
  const agreements = context.state.agreements;
  if (agreements === undefined)
    return { ready: false, outcome: refuse(`${operation}:needs-agreements`) };
  if (counterpartyIds.includes(context.actorId))
    return { ready: false, outcome: refuse(refusal('with-yourself')) };
  // The same act still waiting for the same people is that offer; a second copy asks them twice.
  const waiting = agreements.openAgreements
    .map((id) => agreements.agreements[id]!)
    .find(
      ({ proposerId, legs }) =>
        proposerId === context.actorId &&
        legs.some(
          (leg) =>
            leg.kind === 'act' &&
            leg.operation === operation &&
            stableJson(leg.payload) === stableJson(context.payload),
        ),
    );
  if (waiting !== undefined)
    return {
      ready: false,
      outcome: read({ agreement: waiting.id, already: 'same-offer-waiting', counterpartyIds }),
    };
  // Try the act as if accepted now: what could not be carried out is refused, not offered.
  const trial = agreedActRunner?.({ context, operation, counterpartyIds });
  if (trial?.kind === 'refused') return { ready: false, outcome: trial };
  const summary = actSummary(operation, context.payload);
  const decided = proposeAgreement({
    state: agreements,
    rules: agreementRulesOf(context.definition, {}),
    id: nextAgreementId(agreements),
    at,
    proposerId: context.actorId,
    counterpartyIds,
    text:
      typeof context.payload['note'] === 'string' && context.payload['note'].trim() !== ''
        ? context.payload['note']
        : summary,
    legs: [
      { kind: 'act', by: context.actorId, operation, payload: context.payload, summary },
      ...extraLegs,
    ],
  });
  if (!decided.ok) return { ready: false, outcome: refuse(decided.reason) };
  return {
    ready: false,
    outcome: commit(
      `feature.${operation}.propose`,
      { agreementEvents: decided.events },
      {
        status: 'proposed',
        agreement: decided.agreement.id,
        counterpartyIds,
        note:
          counterpartyIds.length === 1
            ? '对方会看到这份约定，答应了才算数。'
            : '每个人都会看到这份约定，全部答应了才算数。',
      },
    ),
  };
}

// --- W2a: utilities, waste, reports -----------------------------------------------

function utilityConnect(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = context.definition.w2?.utilityNetwork;
  if (terms === undefined) return refuse('feature-not-defined');
  const accounts = ownAccounts(context);
  const ledger = utilityNetworkLedgerOf(context.state.world);
  const own = terms.connections
    .filter((connection) => accounts.has(connection.accountId))
    .map((connection) => ({
      ...connection,
      active: ledger?.connections[connection.connectionId]?.activeAt !== undefined,
    }));
  const connectionId = context.payload['connectionId'];
  if (connectionId === undefined) return read({ connections: own });
  if (!isName(connectionId)) return refuse('utility:connectionId');
  if (!own.some((connection) => connection.connectionId === connectionId))
    return refuse(refusal('utility:connection-not-yours'));
  // Opening activates the written connection in the network ledger, which a town has only when
  // its definition carries the network law (tariffs, depreciation, period).
  if (ledger === undefined) return refuse('utility-network-law-not-defined');
  const connection = ledger.connections[connectionId];
  if (connection === undefined) return refuse(`utility:unknown-connection:${connectionId}`);
  if (connection.activeAt !== undefined) return refuse(refusal('utility:already-open'));
  return commit(
    'feature.utility-connect',
    {
      worldEvents: envelopes(context, [
        {
          type: 'NetworkConnectionOpened',
          payload: {
            connectionId,
            at: context.state.world.clock.now,
            change: 'connection-opened',
            carrier: connection.carrier,
            mode: connection.mode,
          },
        },
      ]),
    },
    { connectionId },
  );
}

/** The caller's own accounts: themselves, their household and the enterprises they own. */
function ownAccounts(context: FeatureOperationContext): ReadonlySet<string> {
  const accounts = new Set<string>([context.actorId]);
  // A county-v3 town has the v2 opening under the v3 id (W3 block Ⅲ utility-law wiring).
  const opening = countyOpeningOfDefinition(context.definition);
  const household = opening?.residents.find(
    (resident) => resident.id === context.actorId,
  )?.householdId;
  if (household !== undefined) accounts.add(household);
  for (const enterprise of Object.values(context.state.world.enterprises))
    if (enterprise.ownerAgentId === context.actorId) accounts.add(enterprise.enterpriseId);
  return accounts;
}

// --- W2a: birth, presence, interrupt filter ----------------------------------------------------

/** Registered couples: the town's household registry, or the couples its opening registered. */
function partnerRegistry(context: FeatureOperationContext): HouseholdRegistryState {
  if (context.state.households !== undefined) return context.state.households;
  const partnerships: Record<string, HouseholdRegistryState['partnerships'][string]> = {};
  for (const household of countyOpeningOfDefinition(context.definition)?.households ?? []) {
    if (household.partnerIds === undefined) continue;
    const [first, second] = [...household.partnerIds].sort();
    const id = `opening-${household.householdId}`;
    partnerships[id] = {
      id,
      memberIds: [first!, second!],
      since: 0,
      revision: 1,
      status: 'active',
    };
  }
  return { version: 'household-registry-v1', partnerships, proposals: {}, kin: {}, agreements: {} };
}

function birthAgree(context: FeatureOperationContext): FeatureOperationOutcome {
  const lifeCourse = context.state.lifeCourse;
  if (lifeCourse === undefined) return refuse('life-course-not-enabled');
  const policy = lifeCourseV2PolicyOf(context.definition);
  if (policy === undefined) return refuse('feature-not-defined');
  const partnerId = context.payload['partnerId'];
  const carryingPartnerId = context.payload['carryingPartnerId'];
  if (!isName(partnerId) || partnerId === context.actorId) return refuse('birth:partnerId');
  if (!isName(carryingPartnerId) || ![context.actorId, partnerId].includes(carryingPartnerId))
    return refuse('birth:carryingPartnerId');
  const registry = partnerRegistry(context);
  if (!activePartnersOf(registry, context.actorId).includes(partnerId))
    return refuse('birth-partners-not-registered');
  const partnerIds = [context.actorId, partnerId].sort() as [string, string];
  const householdId =
    countyOpeningOfDefinition(context.definition)?.households.find(
      (household) =>
        household.partnerIds !== undefined &&
        [...household.partnerIds].sort().join('|') === partnerIds.join('|'),
    )?.householdId ?? `household:${partnerIds.join('+')}`;
  if (
    Object.values(lifeCourse.pregnancies).some(
      (pregnancy) =>
        pregnancy.status === 'expecting' && pregnancy.carryingPartnerId === carryingPartnerId,
    )
  )
    return refuse('birth:already-expecting');
  const gate = consentGate(context, 'birth.agree', partnerId, {
    partnerIds,
    carryingPartnerId,
    householdId,
  });
  if (!gate.ready) return gate.outcome;
  const consents = [gate.own, gate.other]
    .sort((left, right) => left.actorId.localeCompare(right.actorId, 'en'))
    .map((consent) => ({
      consentId: consent.key,
      residentId: consent.actorId,
      at: consent.at,
      decision: 'consent' as const,
    }));
  const result = startPregnancy({
    policy,
    state: lifeCourse,
    registry,
    command: {
      householdId,
      partnerIds,
      carryingPartnerId,
      consents,
      at: context.state.world.clock.now,
      pregnancyId: `pregnancy-${context.requestId}`,
      simulationId: context.manifest.simulationId,
      requestId: `${context.requestId}:pregnancy`,
      nextSequence: context.state.worldSequence + 1,
    },
  });
  if (!result.accepted) return refuse(result.reason);
  const payload = result.event.payload as { pregnancyId: string; dueAt: number };
  return commit(
    'feature.birth-agree',
    {
      worldEvents: sequenced(context, [result.event]),
    },
    { pregnancyId: payload.pregnancyId, dueAt: payload.dueAt, partnerIds, carryingPartnerId },
  );
}

const OPERATIONS: Readonly<
  Record<Batch4FeatureOperation, (context: FeatureOperationContext) => FeatureOperationOutcome>
> = {
  'birth.agree': birthAgree,
  'utility.connect': utilityConnect,
  [FIRM_DECISION]: firmDecide,
};

/** Runs one batch-4 operation; the caller has already checked that its mechanism is enabled. */
export function runBatch4FeatureOperation(
  operation: Batch4FeatureOperation,
  context: FeatureOperationContext,
): FeatureOperationOutcome {
  return OPERATIONS[operation](context);
}
