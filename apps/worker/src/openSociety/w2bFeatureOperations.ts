/**
 * The W2b `feature.invoke` operations (W2b integration): insurance, attestations, the commons licence and harvest, research trials and inventions, knowledge
 * transfer, the contact book and introductions, place notices, and the commercial-freedom acts
 * (custom venues, bundles, prepaid cards).
 *
 * Each operation reads committed state, calls the owning package's decision or `world` handler and
 * returns a stable refusal, a read, or the effects of one ordinary commit. Money only moves inside
 * the balanced transactions or boundary flows those handlers build; goods only move between named
 * holders; a replay applies the committed facts and never decides again. Two-party acts (teaching, licensing, exchanging contacts, accepting an introduction) use the same
 * consent gate as the batch-4 acts: each side's call records its consent to the exact terms and the
 * second matching call performs the act.
 */
import type { BundleItem, BundleParty, VenuePremisesHolding } from '@aivilization/commerce';
import {
  createAccountingTransaction,
  roundCents,
  settleRegeneratingStock,
  type RegeneratingStockLaw,
} from '@aivilization/economy';
import { enterpriseMayOperate, isEnterpriseOperational } from '@aivilization/enterprise';
import {
  decidePostNotice,
  decideWithdrawNotice,
  type PlaceNoticesTerms,
} from '@aivilization/information';
import { asAgentId, refusal, type RefusalReason, refusalCodeOf } from '@aivilization/sim-core';
import {
  builtStockLedgerOf,
  commerceFreedomStateOf,
  handleBookCustomVenue,
  handleBuyBundle,
  handleBuyPrepaidCard,
  isAgentOnOutwork,
  outworkAway,
  marketCalendarScheduleOf,
  planMarketStallOpen,
  handleOpenCustomVenue,
  handlePublishBundle,
  handleRedeemPrepaidCard,
  handleRefundPrepaidCard,
  readW2bProjection,
  type WorldEvent,
} from '@aivilization/world';
import {
  consentGate,
  envelopes,
  sequenced,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from './featureOperations';
import { presentAtPlace } from './nearby/nearbyIndex';
import { noticesReadableAt } from './placeNotices/placeNoticesState';
import type { OpenSocietyEffects } from './types';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** Every operation this module performs, with the feature key that enables it. */
export const W2B_FEATURE_OPERATION_KEYS = {
  'market.stall': 'market-calendar-v1',
  'contacts.exchange': 'contact-book-v1',
  'notice.post': 'place-notices-v1',
  'notice.withdraw': 'place-notices-v1',
} as const;
type W2bFeatureOperation = keyof typeof W2B_FEATURE_OPERATION_KEYS;

export function isW2bFeatureOperation(name: string): name is W2bFeatureOperation {
  return Object.hasOwn(W2B_FEATURE_OPERATION_KEYS, name);
}

const refuse = (reason: RefusalReason): FeatureOperationOutcome => ({ kind: 'refused', reason });
const read = (data: unknown): FeatureOperationOutcome => ({ kind: 'read', data });
const commit = (
  capability: string,
  effects: OpenSocietyEffects,
  data: unknown,
): FeatureOperationOutcome => ({ kind: 'commit', capability, effects, data });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;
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

function informationClause<T>(context: FeatureOperationContext, key: string): T | undefined {
  const clauses = context.definition.w2b?.information as
    | Readonly<Record<string, unknown>>
    | undefined;
  return clauses?.[key] as T | undefined;
}

function hereOf(context: FeatureOperationContext): string | null {
  return context.state.world.agents[context.actorId]?.locationId ?? null;
}

// --- market calendar -------------------------------------------------------------------------

function marketStall(context: FeatureOperationContext): FeatureOperationOutcome {
  const schedule = marketCalendarScheduleOf(context.definition, context.state.world);
  if (schedule === undefined) return refuse('feature-not-defined');
  const world = context.state.world;
  if (world.transitByAgent?.[context.actorId] !== undefined) return refuse(refusal('in-transit'));
  if (isAgentOnOutwork(world, context.actorId)) return refuse(outworkAway(world, context.actorId));
  const placeId =
    typeof context.payload['placeId'] === 'string'
      ? context.payload['placeId']
      : (world.agents[context.actorId]?.locationId ?? '');
  if (!isName(placeId)) return refuse('market:place-required');
  const firmId = context.payload['asEnterpriseId'];
  const firm = typeof firmId === 'string' ? world.enterprises[firmId] : undefined;
  if (firmId !== undefined) {
    if (firm === undefined || !isEnterpriseOperational(firm))
      return refuse(refusal('enterprise-closed'));
    if (!enterpriseMayOperate(firm, context.actorId, 'trade'))
      return refuse(refusal('enterprise-not-yours-to-trade'));
  }
  const calendar = context.manifest.worldPolicies['calendar'] as
    | { readonly dayLengthMs?: number }
    | undefined;
  const dayLengthMs = calendar?.dayLengthMs ?? context.manifest.rhythm?.dayLengthMs ?? DAY_MS;
  const at = world.clock.now;
  const planned = planMarketStallOpen({
    projection: world,
    schedule,
    actorId: context.actorId,
    ...(firm === undefined ? {} : { firm }),
    placeId,
    dayIndex: Math.floor(at / dayLengthMs),
    atMs: at,
    dayLengthMs,
    requestId: context.requestId,
    simulationId: context.manifest.simulationId,
    nextSequence: nextSequence(context),
  });
  if (!planned.accepted) return refuse(planned.reason);
  const stall = planned.event.payload.stall;
  return commit(
    'feature.market-stall',
    { worldEvents: [planned.event] },
    {
      stallId: stall.stallId,
      sellerId: stall.sellerId,
      placeId: stall.placeId,
      dayIndex: stall.dayIndex,
      validUntil: stall.validUntil,
      feeCents: stall.feeCents,
    },
  );
}

/**
 * Swapping contacts with the person in front of you: each has the other's from then on, as it goes
 * when two people add each other. Face to face only.
 */
function contactsExchange(context: FeatureOperationContext): FeatureOperationOutcome {
  if (context.payload['noticeId'] !== undefined) return noticeTakeContact(context);
  const otherId = context.payload['otherId'];
  if (!isName(otherId) || context.state.world.agents[otherId] === undefined)
    return refuse(refusal('contacts:unknown-person'));
  if (otherId === context.actorId) return refuse(refusal('contacts:self'));
  const here = hereOf(context);
  if (here === null || !presentAtPlace(context.state, otherId, here))
    return refuse(refusal('contacts:not-face-to-face', { residentId: otherId }));
  return commit(
    'feature.contacts-exchange',
    {
      worldEvents: envelopes(
        context,
        [
          [otherId, context.actorId],
          [context.actorId, otherId],
        ].map(([ownerId, contactId]) => ({
          type: 'ContactAdded' as const,
          payload: {
            ownerId: ownerId!,
            contactId: contactId!,
            source: 'face-to-face-exchange' as const,
            sourceFactId: context.requestId,
            addedAt: context.state.world.clock.now,
          },
        })),
      ),
    },
    { otherId, placeId: here },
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
  if (here === null) return refuse(refusal('notice:not-present'));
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
  if (notice === undefined) return refuse(refusal('notice:unknown'));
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

/**
 * `contacts.exchange` with a notice: taking down the contact a notice here carries (contact-book-v1
 * source `notice-contact`). The reader stands at the notice, which is up and gives its author's
 * contact; the reader's book gets the author. The source was in the closed set from the start, but
 * no call ever added it, so a notice "with contact" let no one write to its author.
 */
function noticeTakeContact(context: FeatureOperationContext): FeatureOperationOutcome {
  const here = hereOf(context);
  if (here === null) return refuse(refusal('notice:not-present'));
  const noticeId = context.payload['noticeId'];
  if (!isName(noticeId)) return refuse('notice:noticeId');
  const notice = noticesReadableAt(context.state.w2b?.families['placeNotices'] ?? {}, {
    placeId: here,
    readerPlaceId: here,
    at: context.state.world.clock.now,
  }).find((candidate) => candidate.noticeId === noticeId);
  if (notice === undefined) return refuse('notice:not-here');
  if (notice.contactId === undefined) return refuse(refusal('notice:no-contact-on-it'));
  if (notice.contactId === context.actorId) return refuse(refusal('contacts:self'));
  return commit(
    'feature.contacts-exchange',
    {
      worldEvents: envelopes(context, [
        {
          type: 'ContactAdded',
          payload: {
            ownerId: context.actorId,
            contactId: notice.contactId,
            source: 'notice-contact',
            sourceFactId: notice.noticeId,
            addedAt: context.state.world.clock.now,
          },
        },
      ]),
    },
    { contactId: notice.contactId, noticeId: notice.noticeId },
  );
}

const OPERATIONS: Readonly<
  Record<W2bFeatureOperation, (context: FeatureOperationContext) => FeatureOperationOutcome>
> = {
  'market.stall': marketStall,
  'contacts.exchange': contactsExchange,
  'notice.post': noticePost,
  'notice.withdraw': noticeWithdraw,
};

/** Runs one W2b operation; the caller has already checked that its feature is enabled. */
export function runW2bFeatureOperation(
  operation: W2bFeatureOperation,
  context: FeatureOperationContext,
): FeatureOperationOutcome {
  return OPERATIONS[operation](context);
}
