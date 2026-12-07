import { CITY_SERVICES_AUTHOR } from '@aivilization/content';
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
export const CITY_APP_SIGNPOST_PROVIDER: SignpostProvider = (query) => {
  const { state } = query;
  const registries = state.publicRegistries;
  const commerce = state.world.residentCommerce;
  const postings = Object.values(state.world.enterprises).filter(
    (enterprise) => enterprise.jobPosting !== undefined && enterprise.status === 'active',
  ).length;
  const reviewsTotal =
    (commerce?.market?.totalReviews ?? 0) + Object.keys(state.reviews?.reviews ?? {}).length;
  const proposals = Object.keys(state.world.publicGovernance?.authority.proposals ?? {}).length;
  const officeActs = Object.keys(
    state.world.publicGovernance?.authority.offices?.acts ?? {},
  ).length;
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
      count: fresh(query, 'decisions', proposals) + fresh(query, 'office-acts', officeActs),
      route: 'city query --app government --operation decisions',
    },
  ];
};

/**
 * Following's one per-resident line (D8). Wave 0 stores no speech index yet, so this reads the
 * follower's cursor as "how many of that subject's public records were already seen" and counts the
 * subject's public posts and reviews. It never reads direct messages, group messages or face-to-face
 * talk, and it never wakes anyone. Track T1 replaces this read with its indexed cursor in Wave 2.
 */
export const FOLLOW_SIGNPOST_PROVIDER: SignpostProvider = ({ actorId, state }) => {
  const edges = state.followEdges;
  if (edges === undefined) return [];
  const followed = Object.entries(edges.followers)
    .filter(([, followers]) => followers.includes(actorId))
    .map(([subjectId]) => subjectId);
  if (!followed.length) return [];
  const speech = new Map<string, number>();
  for (const document of Object.values(state.information.documents))
    if (
      !document.deleted &&
      document.authorId !== CITY_SERVICES_AUTHOR &&
      state.information.spaces[document.spaceId]?.visibility === 'public' &&
      followed.includes(document.authorId)
    )
      speech.set(document.authorId, (speech.get(document.authorId) ?? 0) + 1);
  for (const review of Object.values(state.world.residentCommerce?.market?.reviews ?? {}))
    if (followed.includes(review.reviewerId))
      speech.set(review.reviewerId, (speech.get(review.reviewerId) ?? 0) + 1);
  for (const review of Object.values(state.reviews?.reviews ?? {}))
    if (followed.includes(review.authorId))
      speech.set(review.authorId, (speech.get(review.authorId) ?? 0) + 1);
  let unread = 0;
  for (const subjectId of followed)
    unread += Math.max(
      0,
      (speech.get(subjectId) ?? 0) - (edges.cursors[actorId]?.[subjectId] ?? 0),
    );
  return [
    {
      app: 'life',
      label: '你关注的人的新公开话语，按时间',
      count: unread,
      route: 'city query --app life --operation follow',
    },
  ];
};

export const SIGNPOST_PROVIDERS: readonly SignpostProvider[] = [
  // [STAGE2-T4-ANCHOR] Track T4 only: append the six app providers (and only those).
  CITY_APP_SIGNPOST_PROVIDER,
  FOLLOW_SIGNPOST_PROVIDER,
];

export function signpostLinesFor(query: SignpostQuery): readonly SignpostLine[] {
  return SIGNPOST_PROVIDERS.flatMap((provider) => provider(query));
}
