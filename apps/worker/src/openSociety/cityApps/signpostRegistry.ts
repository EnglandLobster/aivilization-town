import { followSignpostLine } from '../follow/followIndex';
import type { SignpostLine, SignpostProvider, SignpostQuery } from './cityAppTypes';

/**
 * Signpost line providers (`city-apps-v2`). One registry, read-only at runtime: Track T4 appends its
 * providers here and the whole town's wake signpost is assembled by `signpostLinesFor`. A provider
 * may only count what the resident can already read; it never ranks, recommends, wakes or reveals
 * private state (D8, §4.5). In particular no provider reads mood, illness, wages, accounts, direct
 * messages or household details, so no private count (for example by illness kind) can leak through
 * a signpost.
 *
 * Evidence level: `脚本`.
 */

/** Public count of one public-registry place, relative to this resident's last look. */
function fresh(
  query: SignpostQuery,
  place: 'posts' | 'commerce' | 'decisions' | 'office-acts' | 'reviews',
  total: number,
): number {
  const seen = query.state.publicRegistries?.cursors[query.actorId]?.[place] ?? 0;
  return Math.max(0, total - seen);
}

/** The six app lines, all town-wide (the same for every resident). */
const CITY_APP_SIGNPOST_PROVIDER: SignpostProvider = (query) => {
  const { state } = query;
  const registries = state.publicRegistries;
  const commerce = state.world.residentCommerce;
  const postings = Object.values(state.world.enterprises).filter(
    (enterprise) => enterprise.jobPosting !== undefined && enterprise.status === 'active',
  ).length;
  const reviewsTotal =
    (commerce?.market?.totalReviews ?? 0) + Object.keys(state.reviews?.reviews ?? {}).length;
  const now = state.world.clock.now;
  const authority = state.world.publicGovernance?.authority;
  const proposals = Object.keys(authority?.proposals ?? {}).length;
  const openVotingProposals = Object.values(authority?.proposals ?? {}).filter(
    (p) => p.status === 'voting' && p.closesAt > now && p.votes[query.actorId] === undefined,
  ).length;
  const openElections = Object.values(authority?.offices?.seats ?? {}).filter(
    (seat) =>
      seat.electionClosesAt > now &&
      Object.keys(seat.candidates).length > 0 &&
      seat.ballots[query.actorId] === undefined,
  ).length;
  const officeActs = Object.keys(authority?.offices?.acts ?? {}).length;
  return [
    {
      app: 'market',
      label: '市集：在售报价与公开成交价',
      count: fresh(query, 'commerce', registries?.commerce.total ?? 0),
      route: 'city query --app market --operation offers',
    },
    {
      app: 'reviews',
      label: '点评：居民对已发生事实的原话，各档照实计数',
      count: fresh(query, 'reviews', reviewsTotal),
      route: 'city query --app reviews --operation recent',
    },
    {
      app: 'work',
      label: '职场：公开招聘与雇佣记录',
      count: postings,
      route: 'city query --app work --operation postings',
    },
    {
      app: 'life',
      label: '生活圈：居民公开帖子与关注的人的新内容',
      count: fresh(query, 'posts', registries?.posts ?? 0),
      route: 'city query --app life --operation posts',
    },
    {
      app: 'bank',
      label: '银行：利率、准备金与共同账户的公开条款',
      count: 0,
      route: 'city query --app bank --operation terms',
    },
    {
      app: 'government',
      label: '政务与公开登记：公共决定、公职行为、登记与裁决',
      count:
        Math.max(fresh(query, 'decisions', proposals), openVotingProposals) +
        openElections +
        fresh(query, 'office-acts', officeActs),
      route: 'city query --app government --operation decisions',
    },
  ];
};

/**
 * Following's one per-resident line (D8). It reads Track T1's own index and cursor
 * (`followSignpostLine`): public posts, reviews and replies since the follower's cursor, never a
 * direct message, a group message or face-to-face talk, and it wakes nobody. With following off the
 * function returns nothing, so the line is absent rather than zero.
 */
const FOLLOW_SIGNPOST_PROVIDER: SignpostProvider = ({ actorId, state }) => {
  const line = followSignpostLine(state, actorId);
  return line === undefined ? [] : [line];
};

const SIGNPOST_PROVIDERS: readonly SignpostProvider[] = [
  // [STAGE2-T4-ANCHOR] Track T4 only: append the six app providers (and only those).
  CITY_APP_SIGNPOST_PROVIDER,
  FOLLOW_SIGNPOST_PROVIDER,
];

export function signpostLinesFor(query: SignpostQuery): readonly SignpostLine[] {
  return SIGNPOST_PROVIDERS.flatMap((provider) => provider(query));
}
