import type { CityAppEntry, CityAppId, CityInfrastructureRoute } from './cityAppTypes';

/**
 * The six-app catalogue (`city-apps-v2`): every read view, every act alias and every review
 * operation, plus the §4.4 infrastructure mapping table. Act entries name an existing capability in
 * `aliasOf`; the runtime rewrites a `city.act` request to that exact capability, so the business
 * operation keeps one implementation and one event sequence (RFC D4 alias equivalence).
 *
 * This module owns data only (no tool definitions), so the tools and the routing table can both
 * import it without an import cycle. `CITY_APP_CAPABILITY_TOOLS` stays empty until Wave 2 merges
 * the track into catalogue v91; `CITY_APP_CAPABILITY_TOOLS_V1` is exported from `cityAppTools.ts`.
 *
 * Evidence level: `脚本`.
 */
const entry = (
  app: CityAppId,
  action: CityAppEntry['action'],
  route: string,
  aliasOf?: string,
): CityAppEntry => ({ app, action, route, ...(aliasOf === undefined ? {} : { aliasOf }) });

const query = (app: CityAppId, route: string): CityAppEntry => entry(app, 'query', route);
const act = (app: CityAppId, route: string, aliasOf: string): CityAppEntry =>
  entry(app, 'act', route, aliasOf);
const review = (app: CityAppId, route: string, aliasOf: string): CityAppEntry =>
  entry(app, 'review', route, aliasOf);

export const CITY_APP_ENTRIES: readonly CityAppEntry[] = [
  // 市集 market: what is for sale, at what price, where; the public register; counter and orders.
  query('market', 'offers'),
  query('market', 'orders'),
  query('market', 'registry'),
  query('market', 'prices'),
  query('market', 'reviews'),
  act('market', 'publish-offer', 'offers.publish'),
  act('market', 'restock-offer', 'offers.restock'),
  act('market', 'withdraw-offer', 'offers.withdraw'),
  act('market', 'create-order', 'orders.create'),
  act('market', 'buy-now', 'orders.buy-now'),
  act('market', 'accept-order', 'orders.accept'),
  act('market', 'pay-order', 'orders.pay'),
  act('market', 'deliver-order', 'orders.deliver'),
  act('market', 'confirm-order', 'orders.confirm'),
  act('market', 'cancel-order', 'orders.cancel'),
  act('market', 'refund-order', 'orders.refund'),
  act('market', 'send-parcel', 'parcels.send'),
  act('market', 'collect-parcel', 'parcels.collect'),
  review('market', 'review-order', 'reviews.attach'),

  // 点评 reviews: one shared record per (fact, author); per-band counts only.
  query('reviews', 'recent'),
  query('reviews', 'subject'),
  query('reviews', 'fact'),
  query('reviews', 'market'),
  act('reviews', 'write-order-review', 'orders.review'),
  act('reviews', 'reply-to-review', 'orders.reply'),
  review('reviews', 'attach', 'reviews.attach'),
  review('reviews', 'reply', 'reviews.reply'),

  // 职场 work: hiring, applications, who works where, shifts and wages.
  query('work', 'postings'),
  query('work', 'employment'),
  query('work', 'reviews'),
  act('work', 'apply-job', 'world.apply_job'),
  act('work', 'join-enterprise', 'world.join_enterprise'),
  act('work', 'leave-enterprise', 'world.leave_enterprise'),
  act('work', 'post-job', 'world.post_job'),
  act('work', 'layoff', 'world.layoff_employee'),
  act('work', 'found-enterprise', 'world.found_enterprise'),
  act('work', 'work', 'world.work'),
  review('work', 'review-employment', 'reviews.attach'),

  // 生活圈 life: posts, messages, groups and following; speech stays the author's own words.
  query('life', 'posts'),
  query('life', 'follow'),
  act('life', 'create-post', 'files.create'),
  act('life', 'send-message', 'messages.send'),
  act('life', 'create-group', 'groups.create'),
  act('life', 'send-group-message', 'groups.send'),
  act('life', 'follow', 'follow.follow'),
  act('life', 'unfollow', 'follow.unfollow'),

  // 银行 bank: my account, deposits, loans, escrow and common accounts; the terms are public.
  query('bank', 'account'),
  query('bank', 'terms'),
  act('bank', 'deposit', 'world.deposit'),
  act('bank', 'withdraw', 'world.withdraw'),
  act('bank', 'borrow', 'world.borrow'),
  act('bank', 'repay-loan', 'world.repay_loan'),
  act('bank', 'transfer', 'payments.transfer'),
  act('bank', 'open-common-account', 'funds.open'),
  act('bank', 'contribute', 'funds.contribute'),

  // 政务与公开登记 government: enterprises, collectives, decisions, offices, courts, services.
  query('government', 'decisions'),
  query('government', 'offices'),
  query('government', 'registry'),
  query('government', 'associations'),
  query('government', 'archive'),
  query('government', 'services'),
  query('government', 'fiscal'),
  // balance-of-payments-v1: one read-only report, refused as an unknown view when the town does
  // not keep the sub-projection.
  query('government', 'balance-of-payments'),
  query('government', 'courts'),
  query('government', 'transit'),
  query('government', 'education'),
  query('government', 'health'),
  query('government', 'employment'),
  query('government', 'housing'),
  query('government', 'reviews'),
  act('government', 'propose', 'governance.propose'),
  act('government', 'vote', 'governance.vote'),
  act('government', 'object', 'governance.object'),
  act('government', 'stand', 'governance.stand'),
  act('government', 'elect', 'governance.elect'),
  act('government', 'act-office', 'governance.act'),
  act('government', 'file-case', 'courts.file'),
  act('government', 'answer-case', 'courts.answer'),
  act('government', 'rule-case', 'courts.rule'),
  act('government', 'create-collective', 'collectives.create'),
  act('government', 'join-collective', 'collectives.join'),
  act('government', 'create-register', 'registers.create'),
  act('government', 'put-record', 'records.put'),
  act('government', 'pay-fee', 'payments.transfer'),
  // Body intents: the resident acts in person; these are not a seventh app.
  act('government', 'travel', 'world.move'),
  act('government', 'study', 'world.study'),
  act('government', 'see-doctor', 'world.doctor'),
  act('government', 'ride', 'transit.ride'),
  review('government', 'review-office-act', 'reviews.attach'),
  review('government', 'review-ruling', 'reviews.attach'),
];

const routeOf = (app: CityAppId, route: string, action: CityAppEntry['action']) => {
  const found = CITY_APP_ENTRIES.find(
    (candidate) =>
      candidate.app === app && candidate.route === route && candidate.action === action,
  );
  if (!found) throw new Error(`missing-city-app-entry:${app}/${action}/${route}`);
  return { app, route };
};

/**
 * The §4.4 infrastructure table, one row per infrastructure. 查 is in the app's query view, 办 is
 * either a body intent (traffic, school, hospital) or a government/market/bank business, and 评
 * falls onto the reviews app.
 */
export const CITY_INFRASTRUCTURE_ROUTES: readonly CityInfrastructureRoute[] = [
  {
    infrastructure: 'transit',
    label: '交通：班次、票价、座位、账目；办是身体的出行意图',
    query: routeOf('government', 'transit', 'query'),
    act: { ...routeOf('government', 'travel', 'act'), intent: 'body' },
  },
  {
    infrastructure: 'logistics',
    label: '物流：我的寄送订单、运费、账目；寄件是身体或市集的动作',
    query: routeOf('market', 'orders', 'query'),
    act: routeOf('market', 'send-parcel', 'act'),
    review: routeOf('market', 'review-order', 'review'),
  },
  {
    infrastructure: 'banking',
    label: '支付与银行',
    query: routeOf('bank', 'account', 'query'),
    act: routeOf('bank', 'transfer', 'act'),
  },
  {
    infrastructure: 'communication',
    label: '通信与公告：生活圈；公告在政务',
    query: routeOf('life', 'posts', 'query'),
    act: routeOf('life', 'create-post', 'act'),
  },
  {
    infrastructure: 'registries',
    label: '公共登记与档案',
    query: routeOf('government', 'registry', 'query'),
    act: routeOf('government', 'create-register', 'act'),
  },
  {
    infrastructure: 'market',
    label: '市场与交易场所',
    query: routeOf('market', 'offers', 'query'),
    act: routeOf('market', 'create-order', 'act'),
    review: routeOf('market', 'review-order', 'review'),
  },
  {
    infrastructure: 'school',
    label: '学校：课程、学费、在岗教师、账目；办是身体的上学意图',
    query: routeOf('government', 'education', 'query'),
    act: { ...routeOf('government', 'study', 'act'), intent: 'body' },
    review: routeOf('reviews', 'attach', 'review'),
  },
  {
    infrastructure: 'hospital',
    label: '医院：收费、在岗医护、账目；办是身体的看病意图，不公开病情',
    query: routeOf('government', 'health', 'query'),
    act: { ...routeOf('government', 'see-doctor', 'act'), intent: 'body' },
    review: routeOf('reviews', 'attach', 'review'),
  },
  {
    infrastructure: 'courts',
    label: '裁决与执行：起诉、应诉在政务；居民附裁决评法官',
    query: routeOf('government', 'courts', 'query'),
    act: routeOf('government', 'file-case', 'act'),
    review: routeOf('government', 'review-ruling', 'review'),
  },
];

/** Every act facade entry routed to its existing capability. */
export const CITY_APP_ACT_ALIASES: ReadonlyMap<string, string> = new Map(
  CITY_APP_ENTRIES.filter((candidate) => candidate.action === 'act').map((candidate) => [
    `${candidate.app}/${candidate.route}`,
    candidate.aliasOf!,
  ]),
);
