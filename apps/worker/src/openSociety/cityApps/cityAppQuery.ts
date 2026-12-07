import { CITY_SERVICES_AUTHOR } from '@aivilization/content';
import { bandCounts, type ReviewReadPort } from '../reviews/reviewTypes';
import type { OpenSocietyState } from '../types';
import { commerceRegistryLines } from '../publicRegistries';
import { publicMoneyView, publicServicesView } from '../publicMoney';
import { ToolRefusal } from '../arguments';
import { CITY_APP_IDS, type CityAppId } from './cityAppTypes';
import { cityAppPage, pageRequestOf, type CityAppRecord } from './paging';
import type { ToolExecution } from '../informationTools';

/**
 * Read side of the six apps (`city-apps-v2`). Every list uses the one deterministic order (time
 * newest first, ties by ID ascending) and the one page contract (total, start, end, revision).
 * Views show committed facts only; a review shows the author's words and per-band counts, never an
 * average, score, ranking or recommendation. Private facts (accounts, illness, wages, direct
 * messages) are not in any town-wide view (RFC D4, §4.4, §5).
 *
 * Evidence level: `脚本`.
 */
type Row = Record<string, unknown> & CityAppRecord;

const DEFAULT_VIEW: Readonly<Record<CityAppId, string>> = {
  market: 'offers',
  reviews: 'recent',
  work: 'postings',
  life: 'posts',
  bank: 'account',
  government: 'decisions',
};

function innerArgs(args: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  const value = args.args;
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
const str = (a: Readonly<Record<string, unknown>>, key: string): string | undefined => {
  const value = a[key];
  return typeof value === 'string' ? value : undefined;
};

function reviewReadPort(state: OpenSocietyState): ReviewReadPort {
  const store = state.reviews;
  return {
    get: (id) => store?.reviews[id],
    listByFact: (fact) =>
      Object.values(store?.reviews ?? {}).filter(
        (review) => review.fact.kind === fact.kind && review.fact.sourceId === fact.sourceId,
      ),
    listBySubject: (subjectId) =>
      Object.values(store?.reviews ?? {}).filter((review) => review.subjectId === subjectId),
    replyOf: (id) => store?.replies[id],
  };
}

const bandsOf = (stars: readonly (1 | 2 | 3 | 4 | 5 | undefined)[]) => ({
  1: stars.filter((star) => star === 1).length,
  2: stars.filter((star) => star === 2).length,
  3: stars.filter((star) => star === 3).length,
  4: stars.filter((star) => star === 4).length,
  5: stars.filter((star) => star === 5).length,
  total: stars.length,
});

function marketRows(
  state: OpenSocietyState,
  actorId: string,
  operation: string,
): Row[] | undefined {
  const commerce = state.world.residentCommerce;
  switch (operation) {
    case 'offers':
      return Object.values(commerce?.offers ?? {})
        .filter((offer) => offer.active)
        .map((offer) => ({
          id: offer.id,
          at: offer.at,
          sellerId: offer.sellerId,
          kind: offer.kind,
          commodity: offer.commodity,
          unitPrice: offer.unitPrice,
          maxQuantity: offer.maxQuantity,
          ...(offer.placeId === undefined ? {} : { placeId: offer.placeId }),
        }));
    case 'orders':
      return Object.values(commerce?.orders ?? {})
        .filter((order) => order.buyerId === actorId || order.sellerId === actorId)
        .map((order) => ({
          id: order.id,
          at: order.at,
          status: order.status,
          commodity: order.commodity,
          quantity: order.quantity,
          total: order.total,
          ...(order.buyerId === actorId
            ? { sellerId: order.sellerId }
            : { buyerId: order.buyerId }),
        }));
    case 'registry':
      return commerceRegistryLines(state, actorId, true).map((line) => line as Row);
    case 'prices':
      return Object.entries(state.world.marketPools)
        .map(([key, pool]) => ({
          id: key,
          at: 0,
          commodity: pool.commodity,
          commodityReserve: pool.commodityReserve,
          currencyReserve: pool.currencyReserve,
          ...(pool.regionId === undefined ? {} : { regionId: pool.regionId }),
        }))
        .sort((a, b) => a.id.localeCompare(b.id, 'en'));
    default:
      return undefined;
  }
}

function marketReviewRows(state: OpenSocietyState): Row[] {
  return Object.values(state.world.residentCommerce?.market?.reviews ?? {}).map((review) => ({
    id: review.id,
    at: review.at,
    source: 'market-street',
    orderId: review.orderId,
    reviewerId: review.reviewerId,
    sellerId: review.sellerId,
    commodity: review.commodity,
    content: review.content,
    ...(review.stars === undefined ? {} : { stars: review.stars }),
    ...(review.reply === undefined ? {} : { reply: review.reply }),
  }));
}

function reviewRows(
  state: OpenSocietyState,
  operation: string,
  inner: Readonly<Record<string, unknown>>,
): { rows: Row[]; extra: Readonly<Record<string, unknown>> } | undefined {
  const read = reviewReadPort(state);
  if (operation === 'market') {
    const reviews = Object.values(state.world.residentCommerce?.market?.reviews ?? {});
    return {
      rows: marketReviewRows(state),
      extra: { bands: bandsOf(reviews.map((review) => review.stars)) },
    };
  }
  let reviews;
  if (operation === 'subject') {
    const subjectId = str(inner, 'subjectId');
    reviews =
      subjectId === undefined
        ? Object.values(state.reviews?.reviews ?? {})
        : read.listBySubject(subjectId);
  } else if (operation === 'fact') {
    const kind = str(inner, 'factKind');
    const sourceId = str(inner, 'factSourceId');
    reviews =
      kind !== undefined && sourceId !== undefined
        ? read.listByFact({
            kind: kind as Parameters<ReviewReadPort['listByFact']>[0]['kind'],
            sourceId,
          })
        : Object.values(state.reviews?.reviews ?? {});
  } else {
    reviews = Object.values(state.reviews?.reviews ?? {});
  }
  const attested: Row[] = reviews.map((review) => {
    const reply = read.replyOf(review.id);
    return {
      id: review.id,
      at: review.at,
      revision: review.revision,
      factKind: review.fact.kind,
      factSourceId: review.fact.sourceId,
      authorId: review.authorId,
      subjectId: review.subjectId,
      content: review.text,
      ...(review.stars === undefined ? {} : { stars: review.stars }),
      ...(reply === undefined
        ? {}
        : {
            reply: {
              authorId: reply.authorId,
              content: reply.text,
              at: reply.at,
              revision: reply.revision,
            },
          }),
    };
  });
  // market-street-v1 reviews keep their own record; the reviews app shows them through this read
  // adapter and never copies them (D6). `recent` is the one view that shows both stores.
  const legacy = operation === 'recent' ? marketReviewRows(state) : [];
  const legacyStars = Object.values(state.world.residentCommerce?.market?.reviews ?? {}).map(
    (review) => review.stars,
  );
  return {
    rows: [...attested, ...legacy],
    extra: {
      bands:
        operation === 'recent'
          ? bandsOf([...reviews.map((review) => review.stars), ...legacyStars])
          : bandCounts(reviews),
    },
  };
}

function workRows(state: OpenSocietyState, actorId: string, operation: string): Row[] | undefined {
  if (operation === 'postings')
    return Object.values(state.world.enterprises)
      .filter((enterprise) => enterprise.jobPosting !== undefined && enterprise.status === 'active')
      .map((enterprise) => ({
        id: enterprise.enterpriseId,
        at: enterprise.foundedAt,
        enterpriseId: enterprise.enterpriseId,
        name: enterprise.name,
        occupationName: enterprise.occupationName,
        wageOffer: enterprise.jobPosting!.wageOffer,
        openSlots: Math.max(
          0,
          enterprise.jobPosting!.openSlots - enterprise.employeeAgentIds.length,
        ),
        employees: enterprise.employeeAgentIds.length,
      }));
  if (operation === 'employment') {
    const rows: Row[] = [];
    for (const enterprise of Object.values(state.world.enterprises))
      if (enterprise.employeeAgentIds.some((id) => id === actorId))
        rows.push({
          id: enterprise.enterpriseId,
          at: enterprise.foundedAt,
          enterpriseId: enterprise.enterpriseId,
          name: enterprise.name,
          occupationName: enterprise.occupationName,
          ...(enterprise.employeeWageOffers?.[actorId] === undefined
            ? {}
            : { wageOffer: enterprise.employeeWageOffers[actorId] }),
        });
    const agent = state.world.agents[actorId];
    if (agent?.job != null)
      rows.push({
        id: `occupation:${agent.job}`,
        at: 0,
        occupationName: agent.job,
        enterpriseId: null,
        source: 'public-employment',
      });
    return rows;
  }
  return undefined;
}

function lifeRows(state: OpenSocietyState, actorId: string, operation: string): Row[] | undefined {
  const docs = Object.values(state.information.documents).filter(
    (document) =>
      !document.deleted &&
      document.authorId !== CITY_SERVICES_AUTHOR &&
      state.information.spaces[document.spaceId]?.visibility === 'public',
  );
  if (operation === 'follow') {
    const followed = Object.entries(state.followEdges?.followers ?? {})
      .filter(([, followers]) => followers.includes(actorId))
      .map(([subjectId]) => subjectId);
    if (!followed.length) return [];
    const speech: Row[] = [
      ...docs
        .filter((document) => followed.includes(document.authorId))
        .map((document) => ({
          id: `post:${document.id}`,
          at: document.createdAt,
          kind: 'post',
          authorId: document.authorId,
          documentId: document.id,
          title: document.title ?? document.path,
        })),
      ...Object.values(state.world.residentCommerce?.market?.reviews ?? {})
        .filter((review) => followed.includes(review.reviewerId))
        .map((review) => ({
          id: `review:${review.id}`,
          at: review.at,
          kind: 'review',
          authorId: review.reviewerId,
          reviewId: review.id,
          sellerId: review.sellerId,
        })),
      ...Object.values(state.reviews?.reviews ?? {})
        .filter((review) => followed.includes(review.authorId))
        .map((review) => ({
          id: `attested-review:${review.id}`,
          at: review.at,
          kind: 'review',
          authorId: review.authorId,
          reviewId: review.id,
          subjectId: review.subjectId,
        })),
    ];
    return speech;
  }
  return undefined;
}
function bankRows(state: OpenSocietyState, actorId: string, operation: string): Row[] | undefined {
  if (operation === 'account') {
    const bank = state.world.bank;
    if (!bank) return [];
    const rows: Row[] = [
      {
        id: 'deposit',
        at: 0,
        kind: 'deposit',
        amount: bank.deposits[actorId] ?? 0,
        currency: agentCurrency(state, actorId),
      },
    ];
    for (const loan of Object.values(bank.loans))
      if (loan.borrowerAgentId === actorId)
        rows.push({
          id: loan.loanId,
          at: loan.issuedAt,
          kind: 'loan',
          status: loan.status,
          principal: loan.principal,
          accruedInterest: loan.accruedInterest,
          missedPayments: loan.missedPayments,
        });
    return rows;
  }
  return undefined;
}
function agentCurrency(state: OpenSocietyState, actorId: string): number {
  return state.world.agents[actorId]?.balance ?? 0;
}

function governmentRows(
  state: OpenSocietyState,
  actorId: string,
  operation: string,
): Row[] | undefined {
  const authority = state.world.publicGovernance?.authority;
  switch (operation) {
    case 'decisions':
      return Object.values(authority?.proposals ?? {}).map((proposal) => ({
        id: proposal.id,
        at: proposal.createdAt,
        revision: proposal.revision,
        authorId: proposal.authorId,
        status: proposal.status,
        kind: proposal.action.kind,
        text: proposal.text,
        closesAt: proposal.closesAt,
        expiresAt: proposal.expiresAt,
        votes: Object.keys(proposal.votes).length,
      }));
    case 'offices':
      return Object.values(authority?.offices?.acts ?? {}).map((act) => ({
        id: act.id,
        at: act.at,
        revision: act.revision,
        officeId: act.officeId,
        holderId: act.holderId,
        kind: act.action.kind,
        status: act.status,
      }));
    case 'registry':
      return commerceRegistryLines(state, actorId, true).map((line) => line as Row);
    case 'associations':
      return (state.publicRegistries?.associations.listed ?? []).map((id) => {
        const charter = state.collectives?.charters[id];
        return {
          id,
          at: state.publicRegistries?.associations.listedAt[id] ?? 0,
          title: charter?.title ?? id,
          members: charter?.members.length ?? 0,
        };
      });
    case 'archive':
      return archiveRows(state);
    case 'courts':
      return Object.values(state.world.publicCourts?.cases ?? {}).map((courtCase) => ({
        id: courtCase.id,
        at: courtCase.filedAt,
        revision: courtCase.revision,
        status: courtCase.status,
        filerId: courtCase.filerId,
        respondentId: courtCase.respondentId,
        recordKind: courtCase.record.kind,
        recordId: courtCase.record.id,
        claim: courtCase.claim,
        remedySought: courtCase.remedySought,
        fee: courtCase.fee,
        lapsesAt: courtCase.lapsesAt,
      }));
    case 'education':
      return locationRows(state, 'education');
    case 'health':
      return locationRows(state, 'healthcare');
    default:
      return undefined;
  }
}

function locationRows(state: OpenSocietyState, kind: 'education' | 'healthcare'): Row[] {
  return Object.values(state.world.locations)
    .filter((location) => location.kind === kind)
    .map((location) => ({
      id: location.locationId,
      at: 0,
      name: location.name,
      kind: location.kind,
    }));
}

function archiveRows(state: OpenSocietyState): Row[] {
  const archive = state.townArchive;
  if (!archive) return [];
  const size = archive.policy.itemsPerPage;
  const rows: Row[] = [];
  for (let i = 0; i < archive.items.total; i++) {
    const item = archive.items.pages[String(Math.floor(i / size))]?.[i % size];
    if (item === undefined) continue;
    rows.push({
      id: item.id,
      at: item.at,
      revision: item.revision,
      kind: item.kind,
      fact: item.fact,
      people: item.people,
      record: item.record,
    });
  }
  return rows;
}

function detailView(
  state: OpenSocietyState,
  operation: string,
): Readonly<Record<string, unknown>> | undefined {
  switch (operation) {
    case 'services': {
      const services = publicServicesView(state.world);
      return services === undefined ? undefined : { services };
    }
    case 'fiscal': {
      const money = publicMoneyView(state.world);
      return money === undefined ? undefined : { fiscal: money };
    }
    case 'transit': {
      const transit = state.world.publicTransit;
      if (!transit) return undefined;
      return {
        transit: {
          stops: transit.stops,
          nextAt: transit.nextAt ?? null,
          terms: transit.current.terms,
          revision: transit.current.revision,
          stats: transit.stats,
        },
      };
    }
    case 'employment':
      return state.world.publicEmployment === undefined
        ? undefined
        : { employment: state.world.publicEmployment };
    case 'housing':
      return {
        ...(state.world.publicHousing === undefined ? {} : { housing: state.world.publicHousing }),
        ...(state.world.housingChoice === undefined
          ? {}
          : { housingChoice: state.world.housingChoice }),
      };
    case 'terms': {
      const bank = state.world.bank;
      return bank === undefined
        ? undefined
        : {
            bank: {
              balance: bank.balance,
              depositAccounts: Object.keys(bank.deposits).length,
              loans: Object.keys(bank.loans).length,
            },
          };
    }
    default:
      return undefined;
  }
}

function listPage(
  state: OpenSocietyState,
  rows: readonly Row[],
  args: Readonly<Record<string, unknown>>,
  operation: string,
  app: CityAppId,
  extra: Readonly<Record<string, unknown>> = {},
) {
  const page = cityAppPage(rows, pageRequestOf(args, innerArgs(args)), state.revision);
  return { app, operation, ...page, ...extra };
}

/**
 * Execute one `city.query`. The app must be enabled (`city-apps-v2` is present in state); a view
 * the app does not list is refused rather than silently returning something else.
 */
export function executeCityAppQuery(input: {
  readonly state: OpenSocietyState;
  readonly actorId: string;
  readonly args: Readonly<Record<string, unknown>>;
}): ToolExecution {
  const { state, actorId, args } = input;
  if (state.cityLedgers === undefined) throw new ToolRefusal('city-apps-v2-not-enabled');
  const app = args.app;
  if (typeof app !== 'string' || !(CITY_APP_IDS as readonly string[]).includes(app))
    throw new ToolRefusal('unknown-city-app');
  const appId = app as CityAppId;
  const operation = str(args, 'operation') ?? DEFAULT_VIEW[appId];
  const inner = innerArgs(args);

  if ((appId === 'market' || appId === 'work') && operation === 'reviews') {
    const result = reviewRows(state, 'reviews', inner);
    if (result)
      return {
        data: listPage(state, result.rows, args, operation, appId, result.extra),
        effects: {},
      };
  }
  if (appId === 'market') {
    const rows = marketRows(state, actorId, operation);
    if (rows) return { data: listPage(state, rows, args, operation, appId), effects: {} };
  } else if (appId === 'reviews') {
    const result = reviewRows(state, operation, inner);
    if (result)
      return {
        data: listPage(state, result.rows, args, operation, appId, result.extra),
        effects: {},
      };
  } else if (appId === 'work') {
    const rows = workRows(state, actorId, operation);
    if (rows) return { data: listPage(state, rows, args, operation, appId), effects: {} };
  } else if (appId === 'life') {
    // Follow only reads public speech; posts/time-bound view reads are the ordinary list.
    const rows =
      operation === 'posts' ? lifePostRows(state, inner) : lifeRows(state, actorId, operation);
    if (rows) return { data: listPage(state, rows, args, operation, appId), effects: {} };
  } else if (appId === 'bank') {
    const rows = bankRows(state, actorId, operation);
    if (rows) return { data: listPage(state, rows, args, operation, appId), effects: {} };
  } else {
    const rows = governmentRows(state, actorId, operation);
    if (rows) return { data: listPage(state, rows, args, operation, appId), effects: {} };
  }
  // A detail view belongs to exactly one app; asking another app for it is not a view it lists.
  const detail =
    (appId === 'bank' && operation === 'terms') ||
    (appId === 'government' &&
      ['services', 'fiscal', 'transit', 'employment', 'housing'].includes(operation))
      ? detailView(state, operation)
      : undefined;
  if (detail)
    return { data: { app: appId, operation, revision: state.revision, ...detail }, effects: {} };
  throw new ToolRefusal('unknown-city-app-operation');
}

function lifePostRows(state: OpenSocietyState, inner: Readonly<Record<string, unknown>>): Row[] {
  const authorId = str(inner, 'authorId');
  return Object.values(state.information.documents)
    .filter(
      (document) =>
        !document.deleted &&
        document.authorId !== CITY_SERVICES_AUTHOR &&
        state.information.spaces[document.spaceId]?.visibility === 'public' &&
        (authorId === undefined || document.authorId === authorId),
    )
    .map((document) => ({
      id: document.id,
      at: document.createdAt,
      spaceId: document.spaceId,
      path: document.path,
      authorId: document.authorId,
      revision: document.revision,
      ...(document.title === undefined ? {} : { title: document.title }),
    }));
}
