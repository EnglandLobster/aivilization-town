import { ToolRefusal } from '../arguments';
import {
  isReviewStarBand,
  type ReviewReadPort,
  type ReviewWritePort,
} from '../reviews/reviewTypes';
import type { OpenSocietyState } from '../types';
import type { ToolExecution } from '../informationTools';
import { CITY_APP_ENTRIES } from './cityAppEntries';
import type { CityAppId } from './cityAppTypes';

/**
 * Review side of the city apps (`city-apps-v2`, RFC D5/D6). Nothing here stores a second copy: the
 * facade calls the Wave 0 `ReviewWritePort` / `ReviewReadPort` exactly as Track T3 implements them.
 * Until T3 lands (Wave 2) the port is absent and a write is refused with a stable reason rather than
 * falling back to a private copy or to a legacy review. The text is the author's own words; stars
 * are optional and never aggregated into an average or a ranking.
 *
 * Evidence level: `脚本`.
 */
export type CityAppReviewPorts = {
  readonly read?: ReviewReadPort;
  readonly write?: ReviewWritePort;
};

/** Wave 1 default: Track T3 supplies the ports when Wave 2 wires the shared review store. */
export const CITY_APP_REVIEW_PORTS: CityAppReviewPorts = {};

function reviewAlias(app: CityAppId, operation: string): string | undefined {
  return CITY_APP_ENTRIES.find(
    (entry) => entry.app === app && entry.action === 'review' && entry.route === operation,
  )?.aliasOf;
}

/**
 * Execute one `city.review`. `attach` and `reply` are the only two review operations; both go to the
 * one shared record. A duplicate or an ineligible author is the domain's answer, not the facade's.
 */
export function executeCityAppReview(input: {
  readonly state: OpenSocietyState;
  readonly actorId: string;
  readonly requestId: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly ports?: CityAppReviewPorts;
}): ToolExecution {
  const { state, actorId, requestId, args } = input;
  if (state.attestedReviews === undefined) throw new ToolRefusal('attested-reviews-not-enabled');
  const app = args.app;
  const operation = args.operation;
  if (typeof operation !== 'string') throw new ToolRefusal('unknown-city-app-operation');
  const alias = reviewAlias(app as CityAppId, operation);
  if (alias === undefined) throw new ToolRefusal('unknown-city-app-operation');
  const ports = input.ports ?? CITY_APP_REVIEW_PORTS;
  const write = ports.write;
  if (write === undefined) throw new ToolRefusal('attested-reviews-not-wired');
  const inner =
    args.args !== null && typeof args.args === 'object' && !Array.isArray(args.args)
      ? (args.args as Readonly<Record<string, unknown>>)
      : {};
  if (alias === 'reviews.attach') {
    const factKind = inner.factKind;
    const sourceId = inner.sourceId;
    const text = inner.text;
    const subjectId = inner.subjectId;
    if (
      typeof factKind !== 'string' ||
      typeof sourceId !== 'string' ||
      typeof text !== 'string' ||
      typeof subjectId !== 'string'
    )
      throw new ToolRefusal('invalid-city-app-arguments');
    const stars = inner.stars;
    if (stars !== undefined && !isReviewStarBand(stars))
      throw new ToolRefusal('invalid-review-stars');
    const decision = write.attach({
      fact: { kind: factKind as never, sourceId },
      authorId: actorId,
      subjectId,
      text,
      ...(stars === undefined ? {} : { stars }),
      at: state.world.clock.now,
      requestId,
    });
    return decision.accepted
      ? {
          data: { accepted: true, fact: { kind: factKind, sourceId }, authorId: actorId },
          effects: {},
        }
      : { data: { accepted: false, reason: decision.reason }, effects: {} };
  }
  if (alias === 'reviews.reply') {
    const reviewId = inner.reviewId;
    const text = inner.text;
    if (typeof reviewId !== 'string' || typeof text !== 'string')
      throw new ToolRefusal('invalid-city-app-arguments');
    const decision = write.reply({
      reviewId,
      authorId: actorId,
      text,
      at: state.world.clock.now,
      requestId,
    });
    return decision.accepted
      ? { data: { accepted: true, reviewId, authorId: actorId }, effects: {} }
      : { data: { accepted: false, reason: decision.reason }, effects: {} };
  }
  throw new ToolRefusal('unknown-city-app-operation');
}
