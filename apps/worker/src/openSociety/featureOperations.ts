/**
 * Acts of the town's institutions that a resident starts by name (`feature.invoke`). Each returns a
 * refusal, a read, or the effects of one commit; the runtime owns idempotence and the journal.
 *
 * An act that takes two runs only when the other accepts: the first one's call proposes an
 * agreement whose one leg is the act, and the acceptance performs it through the same handler.
 * Neither can consent for the other.
 */
import { countyOpeningOfDefinition } from '@aivilization/content/countyTown2024G2';
import { createHash } from 'node:crypto';
import {
  legsWithPaid,
  paidBefore,
  proposeAgreement,
  type AgreementLeg,
} from '@aivilization/agreements';
import {
  agreementRulesOf,
  firmAccountsOf,
  firmMoneyProblem,
  townActor,
} from './agreements/agreementPolicy';
import { nextAgreementId } from './agreements/agreementIds';
import { paymentsAmong, paymentsMeant } from './agreements/payments';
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
import { haveChild, marry, part } from './household/couples';
import { landGrant } from './property/land';
import { FIRM_DECISION } from './enterprise/firmDecision';
import { firmDecide } from './enterprise/firmDecisions';
import {
  CERTIFICATE_FEATURE_OPERATIONS,
  runCertificateFeatureOperation,
} from './agreements/certificateTools';
import { interruptPreferencesOf } from './interrupts/interruptFilter';
import { stableJson } from './jsonCommitments';
import { propertyName } from './housing/homeNames';
import { leasesText } from './housing/leaseWithTitle';
import { yuanText } from './units/humanUnits';
import type {
  FeatureConsent,
  OpenSocietyEffects,
  OpenSocietyManifest,
  OpenSocietyState,
} from './types';

/** The operations this module performs; the runtime dispatches the other fourteen itself. */
export const BATCH4_FEATURE_OPERATIONS = [
  'couple.marry',
  'couple.child',
  'couple.part',
  'utility.connect',
  FIRM_DECISION,
  ...CERTIFICATE_FEATURE_OPERATIONS,
] as const;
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
  /** Of the offer an act that takes two is made by: what it takes the place of, how long it stands. */
  readonly offer?: {
    readonly replaces?: string;
    readonly expiresAt?: number;
    /** The payments made before that its proposer says are part of it, by their numbers. */
    readonly paid?: readonly string[];
  };
  /** Set when an agreement's accepted act is performing this operation (`trial` in its dry run). */
  readonly agreementId?: string;
  /** What of the act's own price was paid before, as both signed. */
  readonly paidCents?: number;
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
  context: Pick<FeatureOperationContext, 'state' | 'manifest' | 'requestId'>,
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

/** What an act takes, apart from how the offer to do it stands (`offer` in what was asked for). */
export function withOffer(context: FeatureOperationContext): FeatureOperationContext {
  const { offer, ...payload } = context.payload;
  return offer === undefined
    ? context
    : { ...context, payload, offer: offer as NonNullable<FeatureOperationContext['offer']> };
}

/** A short human line for an act leg: the operation and its arguments as the proposer wrote them. */
function actSummary(
  { state, manifest, definition, actorId, payload }: FeatureOperationContext,
  operation: string,
): string {
  const called = (id: unknown) =>
    `${propertyName(state.world, definition, String(id))}（${String(id)}）`;
  // The acts a menu starts read as words in the other side's waiting line, not as JSON.
  if (operation === FIRM_DECISION) return String(payload['summary']);
  if (operation === 'cert.issue') return `发行凭证：${String(payload['text'] ?? '')}`;
  if (operation === 'couple.marry') return '结为夫妻';
  if (operation === 'couple.child') return '要一个孩子';
  if (operation === 'couple.part') return '两人离婚';
  if (operation === 'place.rent') return '租用一处地方';
  if (operation === 'place.give_back') return `提前退租，租约 ${String(payload['leaseId'])} 作废`;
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
    return `买卖房产 ${called(payload['propertyId'])}，${yuanText(Number(payload['price']))}${feeText(definition.w3?.property?.transferFeeBps ?? 0, Number(payload['price']))}${leasesText({ state, manifest }, String(payload['propertyId']), [actorId, payload['counterpartyId']])}`;
  if (operation === 'property.lien')
    return `抵押房产 ${called(payload['propertyId'])}，担保 ${yuanText(Number(payload['amount']))}`;
  const args = JSON.stringify(payload);
  return `${operation} ${args.length > 300 ? `${args.slice(0, 299)}…` : args}`;
}

/** What of a price the town keeps for passing the title. */
const feeText = (bps: number, cents: number): string => {
  const fee = Math.round((cents * bps) / 10_000);
  return fee === 0 ? '' : `（过户费 ${yuanText(fee)}从里面扣，卖方到手 ${yuanText(cents - fee)}）`;
};

/** Which firm an offer is to found or to share out anew; nothing for any other act. */
function heldTogether(
  operation: string,
  payload: FeatureOperationContext['payload'],
): string | undefined {
  if (operation !== FIRM_DECISION) return undefined;
  const { act, name, enterpriseId } = payload;
  if (act === 'found') return `found:${String(name)}`;
  return act === 'partners' ? `partners:${String(enterpriseId)}` : undefined;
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
  /** What the act has one pay the other as it is performed. */
  price?: { readonly from: string; readonly to: string; readonly cents: number },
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
  const summary = actSummary(context, operation);
  const payments = paymentsAmong(context.state);
  const paidIds = paymentsMeant(context.state, context.offer?.paid);
  if (paidIds !== undefined && 'refused' in paidIds)
    return { ready: false, outcome: refuse(paidIds.refused) };
  const legs: readonly AgreementLeg[] = [
    {
      kind: 'act',
      by: context.actorId,
      operation,
      payload: context.payload,
      summary,
      ...(price === undefined ? {} : { price }),
    },
    ...extraLegs,
  ];
  const counted = legsWithPaid(agreements, legs, payments, paidIds?.ids);
  if ('refused' in counted) return { ready: false, outcome: refuse(counted.refused) };
  // The same act still waiting for the same people is that offer; a second copy asks them twice.
  const waiting = agreements.openAgreements
    .map((id) => agreements.agreements[id]!)
    .find(
      (one) =>
        one.proposerId === context.actorId &&
        one.legs.some(
          (leg) =>
            leg.kind === 'act' &&
            leg.operation === operation &&
            stableJson(leg.payload) === stableJson(context.payload),
        ) &&
        stableJson(one.legs.map(paidBefore)) === stableJson(counted.legs.map(paidBefore)),
    );
  if (waiting !== undefined)
    return {
      ready: false,
      outcome: read({ agreement: waiting.id, already: 'same-offer-waiting', counterpartyIds }),
    };
  // Said again with other terms, an offer to hold a firm together is the offer as it is now.
  const signers = [context.actorId, ...counterpartyIds].sort();
  const holding = heldTogether(operation, context.payload);
  const superseded =
    holding === undefined
      ? undefined
      : agreements.openAgreements
          .map((id) => agreements.agreements[id]!)
          .find(
            (one) =>
              stableJson([one.proposerId, ...one.counterpartyIds].sort()) === stableJson(signers) &&
              one.legs.some(
                (leg) => leg.kind === 'act' && heldTogether(leg.operation, leg.payload) === holding,
              ),
          );
  // Try the act as if accepted now: what could not be carried out is refused, not offered.
  const trial = agreedActRunner?.({
    context: { ...context, paidCents: paidBefore(counted.legs[0]!) },
    operation,
    counterpartyIds,
  });
  if (trial?.kind === 'refused') return { ready: false, outcome: trial };
  const alone = firmMoneyProblem(context.state, context.actorId, extraLegs);
  if (alone !== undefined) return { ready: false, outcome: refuse(alone) };
  const { replaces = superseded?.id, expiresAt } = context.offer ?? {};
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
    legs,
    payments,
    ...(paidIds === undefined ? {} : { paidIds: paidIds.ids }),
    ...(replaces === undefined ? {} : { replaces }),
    ...(expiresAt === undefined ? {} : { expiresAt }),
    ...townActor(context.state),
    firmAccounts: firmAccountsOf(context.state, [context.actorId, ...counterpartyIds]),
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
        ...(replaces === undefined ? {} : { replaces }),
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

const OPERATIONS: Readonly<
  Record<Batch4FeatureOperation, (context: FeatureOperationContext) => FeatureOperationOutcome>
> = {
  'couple.marry': marry,
  'couple.child': haveChild,
  'couple.part': part,
  'utility.connect': utilityConnect,
  [FIRM_DECISION]: firmDecide,
  'cert.issue': (c) => runCertificateFeatureOperation('cert.issue', c),
  'cert.buy': (c) => runCertificateFeatureOperation('cert.buy', c),
  'cert.list': (c) => runCertificateFeatureOperation('cert.list', c),
  'cert.reprice': (c) => runCertificateFeatureOperation('cert.reprice', c),
  'cert.unlist': (c) => runCertificateFeatureOperation('cert.unlist', c),
  'cert.buy-ask': (c) => runCertificateFeatureOperation('cert.buy-ask', c),
  'cert.claim': (c) => runCertificateFeatureOperation('cert.claim', c),
};

/** Runs one batch-4 operation; the caller has already checked that its mechanism is enabled. */
export function runBatch4FeatureOperation(
  operation: Batch4FeatureOperation,
  context: FeatureOperationContext,
): FeatureOperationOutcome {
  return OPERATIONS[operation](context);
}
