import { ToolRefusal } from '../arguments';
import {
  isReviewStarBand,
  reviewById,
  type ReviewReadPort,
  type ReviewWritePort,
} from '../reviews/reviewTypes';
import { cityAppReviewPorts } from '../reviews/reviewPorts';
import type { OpenSocietyState } from '../types';
import type { ToolExecution } from '../informationTools';
import { CITY_APP_ENTRIES } from './cityAppEntries';
import type { CityAppId } from './cityAppTypes';

/**
 * Review side of the city apps (`city-apps-v2`, RFC D5/D6). Nothing here stores a second copy: the
 * facade calls the one authoritative `ReviewReadPort` / `ReviewWritePort` supplied by Track T3, so
 * `city.review`, `reviews.attach` and `reviews.reply` write and read the same record (same ID, same
 * revision). Eligibility is decided by the same FactRef resolver the review tools use. The text is
 * the author's own words; stars are optional and never aggregated into an average or a ranking.
 *
 * Evidence level: `脚本`.
 */
export type CityAppReviewPorts = {
  readonly read?: ReviewReadPort;
  readonly write?: ReviewWritePort;
};

function reviewAlias(app: CityAppId, operation: string): string | undefined {
  return CITY_APP_ENTRIES.find(
    (entry) => entry.app === app && entry.action === 'review' && entry.route === operation,
  )?.aliasOf;
}

/** Each app's review surface is scoped to the facts that app owns; `reviews` is the whole ledger. */
const REVIEW_APP_SCOPE: Readonly<Record<CityAppId, readonly string[] | undefined>> = {
  market: ['order'],
  work: ['employment'],
  government: ['office-act', 'ruling', 'registry'],
  reviews: undefined,
  life: undefined,
  bank: undefined,
};

/**
 * Execute one `city.review`. `attach` and `reply` are the only two review operations; both go to the
 * one shared record. A duplicate or an ineligible author is the domain's answer, not the facade's.
 * When the write port returns the domain event it becomes the same `reviewEvents` effect the review
 * tools emit, so the committed state is identical.
 */
export function executeCityAppReview(input: {
  readonly state: OpenSocietyState;
  readonly actorId: string;
  readonly requestId: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly ports?: CityAppReviewPorts;
}): ToolExecution {
  const { state, actorId, requestId, args } = input;
  if (state.cityLedgers === undefined) throw new ToolRefusal('city-ledgers-not-enabled');
  if (state.attestedReviews === undefined) throw new ToolRefusal('attested-reviews-not-enabled');
  const app = args.app;
  const operation = args.operation;
  if (typeof operation !== 'string') throw new ToolRefusal('unknown-city-app-operation');
  const alias = reviewAlias(app as CityAppId, operation);
  if (alias === undefined) throw new ToolRefusal('unknown-city-app-operation');
  const ports = input.ports ?? cityAppReviewPorts(state);
  const write = ports.write;
  if (write === undefined) throw new ToolRefusal('attested-reviews-not-wired');
  const inner =
    args.args !== null && typeof args.args === 'object' && !Array.isArray(args.args)
      ? (args.args as Readonly<Record<string, unknown>>)
      : {};
  const scope = REVIEW_APP_SCOPE[app as CityAppId];
  if (alias === 'reviews.attach') {
    const factKind = inner.factKind;
    if (typeof factKind === 'string' && scope !== undefined && !scope.includes(factKind))
      throw new ToolRefusal('review-fact-outside-app');
    const sourceId = inner.sourceId;
    const text = inner.content ?? inner.text;
    const subjectId = inner.subjectId;
    if (typeof factKind !== 'string' || typeof sourceId !== 'string' || typeof text !== 'string')
      throw new ToolRefusal('invalid-city-app-arguments');
    const stars = inner.stars;
    if (stars !== undefined && !isReviewStarBand(stars))
      throw new ToolRefusal('invalid-review-stars');
    const decision = write.attach({
      fact: { kind: factKind as never, sourceId },
      authorId: actorId,
      ...(typeof subjectId === 'string' ? { subjectId } : {}),
      text,
      ...(stars === undefined ? {} : { stars }),
      at: state.world.clock.now,
      requestId,
    });
    if (!decision.accepted) throw new ToolRefusal(decision.reason);
    const event = decision.event;
    return {
      data: {
        accepted: true,
        fact: { kind: factKind, sourceId },
        authorId: actorId,
        ...(event?.type === 'AttestedReviewPosted'
          ? {
              review: {
                id: event.review.id,
                source: 'attested-reviews-v1',
                authorId: event.review.authorId,
                subjectId: event.review.subjectId,
                at: event.review.at,
                revision: event.review.revision,
              },
            }
          : {}),
        ...(event === undefined ? {} : { note: 'The same record every app shows.' }),
      },
      effects: event === undefined ? {} : { reviewEvents: [event] },
    };
  }
  if (alias === 'reviews.reply') {
    const reviewId = inner.reviewId;
    const text = inner.content ?? inner.text;
    if (typeof reviewId !== 'string' || typeof text !== 'string')
      throw new ToolRefusal('invalid-city-app-arguments');
    const review = state.reviews === undefined ? undefined : reviewById(state.reviews, reviewId);
    if (!review) throw new ToolRefusal('review-not-found');
    if (scope !== undefined && !scope.includes(review.fact.kind))
      throw new ToolRefusal('review-fact-outside-app');
    const decision = write.reply({
      reviewId,
      authorId: actorId,
      text,
      at: state.world.clock.now,
      requestId,
    });
    if (!decision.accepted) throw new ToolRefusal(decision.reason);
    const event = decision.event;
    return {
      data: {
        accepted: true,
        reviewId,
        authorId: actorId,
        ...(event?.type === 'AttestedReviewReplied' ? { reply: event.reply } : {}),
      },
      effects: event === undefined ? {} : { reviewEvents: [event] },
    };
  }
  throw new ToolRefusal('unknown-city-app-operation');
}
