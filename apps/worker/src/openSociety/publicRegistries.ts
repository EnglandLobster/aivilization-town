import { CITY_DIRECTORY_SPACE, CITY_SERVICES_AUTHOR } from '@aivilization/content';
import { canReadGroup, reviewsOfSubject } from '@aivilization/information';
import type { Order } from '@aivilization/commerce';
import { numberArg, stringArg, ToolRefusal } from './arguments';
import type { OpenSocietyCommit, OpenSocietyEffects, OpenSocietyState } from './types';

/**
 * public-registries-v1. Official places that record facts already committed (which associations
 * list themselves, completed orders, cancellations and refunds after payment, loan defaults), and
 * per-resident cursors so that every wake carries the same short signposts with a count of what is
 * new since that resident last looked. Code records facts only: nothing is scored, ranked or
 * summarised, and every list is by time.
 */
export const PUBLIC_REGISTRIES_POLICY = {
  version: 'public-registries-v1',
  /** Commerce fact lines are kept in pages of this size, so appending one copies one page. */
  linesPerPage: 64,
  /** Unread @-mentions of a resident kept for their wake context (newest). */
  mentionsKept: 20,
  /** Distinct residents one group message can mention. */
  mentionsPerMessage: 10,
  /** Literal purpose excerpt in the association list; the full text is read one at a time. */
  purposeExcerptChars: 300,
} as const;
export type PublicRegistriesPolicy = typeof PUBLIC_REGISTRIES_POLICY;
function assertPublicRegistriesPolicy(p: PublicRegistriesPolicy) {
  if (
    p.version !== PUBLIC_REGISTRIES_POLICY.version ||
    Object.entries(p).some(
      ([k, v]) => k !== 'version' && (!Number.isSafeInteger(v) || Number(v) < 1),
    )
  )
    throw Error('invalid-public-registries-policy');
}

type CommerceFactKind =
  | 'order-completed'
  | 'order-cancelled-after-payment'
  | 'order-refunded'
  | 'order-settled'
  | 'loan-defaulted';
/** One public line, made of facts the commit already recorded. */
export type CommerceFact = {
  /** Stable public id of this line (`commerce-N`); it never changes or moves. */
  readonly id: string;
  /** 1-based line number, in commit order. */
  readonly n: number;
  readonly kind: CommerceFactKind;
  readonly at: number;
  /** Journal revision of the commit that recorded the fact. */
  readonly revision: number;
  readonly amount: number;
  readonly orderId?: string;
  readonly buyerId?: string;
  readonly sellerId?: string;
  /** What the buyer got back of what they paid, at this line. */
  readonly refunded?: number;
  /** The party whose own command cancelled or refunded. */
  readonly by?: string;
  readonly loanId?: string;
  readonly borrowerId?: string;
  readonly lender?: 'town-bank';
};
type PublicPlace =
  | 'posts'
  | 'associations'
  | 'commerce'
  | 'decisions'
  | 'office-acts'
  /** market-street-v1: every review in town. */
  | 'reviews'
  /** market-street-v1: reviews of my own sales; a cursor for what is pushed to me, not a signpost. */
  | 'reviews-of-me'
  /** town-archive-v1: the town's public history. */
  | 'history';
export type PublicRegistriesState = {
  readonly policy: PublicRegistriesPolicy;
  readonly commerce: {
    readonly total: number;
    readonly pages: Readonly<Record<string, readonly CommerceFact[]>>;
    /** Line numbers per party, oldest first. */
    readonly byResident: Readonly<Record<string, readonly number[]>>;
  };
  readonly associations: {
    /** Listed collectives in listing order. */
    readonly listed: readonly string[];
    readonly listedAt: Readonly<Record<string, number>>;
    /** Listings ever made: what "new since your last look" counts. */
    readonly listings: number;
  };
  /** Documents residents created in public spaces. */
  readonly posts: number;
  /** Public proposals opened. */
  readonly decisions: number;
  /** Acts of public office holders. */
  readonly officeActs: number;
  /** Per resident and group: messages by others since joining (the group's own count for them). */
  readonly groupMessages: Readonly<Record<string, Readonly<Record<string, number>>>>;
  /** Per resident: group messages that mention `@their-id`, newest last. */
  readonly mentions: Readonly<Record<string, readonly string[]>>;
  /** Per resident: place (or `group:ID`) to the count they had seen at their last read. */
  readonly cursors: Readonly<Record<string, Readonly<Record<string, number>>>>;
};
export type PlaceRead = {
  readonly ownerId: string;
  readonly place: string;
  readonly through: number;
};

export function emptyPublicRegistries(policy: PublicRegistriesPolicy): PublicRegistriesState {
  assertPublicRegistriesPolicy(policy);
  return {
    policy,
    commerce: { total: 0, pages: {}, byResident: {} },
    associations: { listed: [], listedAt: {}, listings: 0 },
    posts: 0,
    decisions: 0,
    officeActs: 0,
    groupMessages: {},
    mentions: {},
    cursors: {},
  };
}

const SETTLED = new Set<Order['status']>(['completed', 'cancelled', 'refunded', 'settled']);
function orderFact(order: Order, previous: Order['status'] | undefined, actorId: string) {
  if (order.status === previous || !SETTLED.has(order.status)) return undefined;
  if (order.status === 'cancelled' && order.paid <= 0) return undefined;
  const kind: CommerceFactKind =
    order.status === 'completed'
      ? 'order-completed'
      : order.status === 'cancelled'
        ? 'order-cancelled-after-payment'
        : order.status === 'refunded'
          ? 'order-refunded'
          : 'order-settled';
  const party = actorId === order.buyerId || actorId === order.sellerId;
  return {
    kind,
    amount: order.paid,
    orderId: order.id,
    buyerId: order.buyerId,
    sellerId: order.sellerId,
    refunded: order.refunded,
    ...((kind === 'order-cancelled-after-payment' || kind === 'order-refunded') && party
      ? { by: actorId }
      : {}),
  };
}
/**
 * `@resident-id` in a group message names that member. A civilization member's id holds `:`
 * (`@bl:ctv2-r052`), so a colon joins the mention when a letter or digit follows it; `@bob: hi`
 * still names `bob`.
 */
export const MENTION = /@([A-Za-z0-9](?:[A-Za-z0-9_-]|:(?=[A-Za-z0-9])){0,95})/g;

/**
 * The member a mention names: the longest of its colon-joined prefixes that is a member, so
 * `@bob:hi` names `bob` exactly as before colons could join a mention.
 */
export function mentionedMember(mention: string, members: readonly string[]): string | undefined {
  for (let id = mention; ; id = id.slice(0, id.lastIndexOf(':'))) {
    if (members.includes(id)) return id;
    if (!id.includes(':')) return undefined;
  }
}

/**
 * Records the public facts of one commit and moves the cursors it carries. `before` is the state
 * the commit applied to and `after` the state it produced. O(events in the commit, plus the members
 * of a group that got a message); nothing here scans the town.
 */
export function recordPublicFacts(
  before: OpenSocietyState,
  after: OpenSocietyState,
  commit: Pick<OpenSocietyCommit, 'actorId' | 'sequence' | 'at'> & OpenSocietyEffects,
): OpenSocietyState {
  const registries = after.publicRegistries;
  if (!registries) return after;
  const policy = registries.policy;
  let commerce = registries.commerce;
  let associations = registries.associations;
  let { posts, decisions, officeActs } = registries;
  let groupMessages = registries.groupMessages;
  let mentions = registries.mentions;
  let cursors = registries.cursors;
  const addLine = (fact: Omit<CommerceFact, 'id' | 'n' | 'revision' | 'at'>, at: number) => {
    const n = commerce.total + 1;
    const page = String(Math.floor((n - 1) / policy.linesPerPage));
    const line: CommerceFact = { id: `commerce-${n}`, n, at, revision: commit.sequence, ...fact };
    const byResident = { ...commerce.byResident };
    for (const id of [fact.buyerId, fact.sellerId, fact.borrowerId])
      if (id !== undefined) byResident[id] = [...(byResident[id] ?? []), n];
    commerce = {
      total: n,
      pages: { ...commerce.pages, [page]: [...(commerce.pages[page] ?? []), line] },
      byResident,
    };
  };
  const statuses = new Map<string, Order['status']>();
  for (const e of commit.worldEvents ?? []) {
    // order-settlement-v2: an order the town confirmed is a completed order like any other.
    if (e.type === 'ResidentCommerceCommitted' || e.type === 'ResidentOrdersAutoConfirmed')
      for (const c of e.type === 'ResidentCommerceCommitted'
        ? e.payload.events
        : e.payload.commerce.events) {
        if (c.type !== 'OrderChanged') continue;
        const previous = statuses.has(c.order.id)
          ? statuses.get(c.order.id)
          : before.world.residentCommerce?.orders[c.order.id]?.status;
        statuses.set(c.order.id, c.order.status);
        const fact = orderFact(c.order, previous, commit.actorId);
        if (fact) addLine(fact, e.occurredAt);
      }
    else if (e.type === 'LoanDefaulted')
      addLine(
        {
          kind: 'loan-defaulted',
          amount: e.payload.outstandingPrincipal + e.payload.outstandingInterest,
          loanId: e.payload.loanId,
          borrowerId: e.payload.borrowerAgentId,
          lender: 'town-bank',
        },
        e.payload.defaultedAt,
      );
    else if (e.type === 'LoanInstallmentCollected' && e.payload.status === 'defaulted') {
      // credit-v2: the installment that crosses the default threshold is the default; what is owed
      // is read from the book it produced.
      const loan = after.world.bank?.loans[e.payload.loanId];
      addLine(
        {
          kind: 'loan-defaulted',
          amount: loan ? loan.principal + loan.accruedInterest : 0,
          loanId: e.payload.loanId,
          borrowerId: e.payload.borrowerAgentId,
          lender: 'town-bank',
        },
        e.payload.settledAt,
      );
    } else if (e.type === 'ResidentPublicGovernanceCommitted')
      for (const g of e.payload.events) {
        if (g.type === 'PublicProposalOpened') decisions++;
        else if (g.type === 'PublicOfficeActed') officeActs++;
      }
  }
  for (const e of commit.informationEvents ?? [])
    if (
      e.type === 'DocumentCreated' &&
      e.document.authorId !== CITY_SERVICES_AUTHOR &&
      after.information.spaces[e.document.spaceId]?.visibility === 'public'
    )
      posts++;
  for (const e of commit.collectiveEvents ?? []) {
    if (e.type !== 'CollectiveCharterChanged') continue;
    const c = e.charter;
    const listedNow = c.status === 'active' && c.listed === true;
    const was = associations.listed.includes(c.id);
    if (listedNow && !was)
      associations = {
        listed: [...associations.listed, c.id],
        listedAt: { ...associations.listedAt, [c.id]: commit.at },
        listings: associations.listings + 1,
      };
    else if (!listedNow && was) {
      const listedAt = { ...associations.listedAt };
      delete listedAt[c.id];
      associations = {
        ...associations,
        listed: associations.listed.filter((id) => id !== c.id),
        listedAt,
      };
    }
  }
  const communication = after.communication;
  for (const e of commit.communicationEvents ?? []) {
    if (e.type !== 'GroupMessageSent' || !communication) continue;
    const m = e.message;
    const members = (communication.groups[m.groupId]?.members ?? []).filter(
      (id) => id !== m.authorId && !communication.blocked[id]?.includes(m.authorId),
    );
    if (!members.length) continue;
    const counts: Record<string, Readonly<Record<string, number>>> = { ...groupMessages };
    for (const id of members)
      counts[id] = { ...counts[id], [m.groupId]: (counts[id]?.[m.groupId] ?? 0) + 1 };
    groupMessages = counts;
    const named = new Set<string>();
    for (const match of m.content.matchAll(MENTION)) {
      if (named.size >= policy.mentionsPerMessage) break;
      const member = mentionedMember(match[1]!, members);
      if (member !== undefined) named.add(member);
    }
    if (named.size) {
      const kept: Record<string, readonly string[]> = { ...mentions };
      for (const id of named) kept[id] = [...(kept[id] ?? []), m.id].slice(-policy.mentionsKept);
      mentions = kept;
    }
  }
  for (const read of commit.placeReads ?? []) {
    if (read.ownerId !== commit.actorId) throw Error('invalid-place-read-owner');
    cursors = {
      ...cursors,
      [read.ownerId]: { ...cursors[read.ownerId], [read.place]: read.through },
    };
  }
  return {
    ...after,
    publicRegistries: {
      policy,
      commerce,
      associations,
      posts,
      decisions,
      officeActs,
      groupMessages,
      mentions,
      cursors,
    },
  };
}

function placeTotal(
  state: OpenSocietyState,
  r: PublicRegistriesState,
  place: PublicPlace,
  actorId: string,
) {
  switch (place) {
    case 'reviews':
      // attested-reviews-v1: one merged count over the legacy street reviews and the unified store.
      return (
        (state.world.residentCommerce?.market?.totalReviews ?? 0) +
        (state.reviews === undefined ? 0 : Object.keys(state.reviews.reviews).length)
      );
    case 'reviews-of-me':
      return (
        (state.world.residentCommerce?.market?.bySeller[actorId]?.reviews.length ?? 0) +
        (state.reviews === undefined ? 0 : reviewsOfSubject(state.reviews, actorId).length)
      );
    case 'posts':
      return r.posts;
    case 'associations':
      return r.associations.listings;
    case 'commerce':
      return r.commerce.total;
    case 'decisions':
      return r.decisions;
    case 'office-acts':
      return r.officeActs;
    case 'history':
      return state.townArchive?.items.total ?? 0;
  }
}
/**
 * The effect that records this resident's look at a place: its count now becomes what they have
 * seen. Empty without the policy, or when nothing is new.
 */
export function placeReadEffects(
  state: OpenSocietyState,
  actorId: string,
  place: PublicPlace | `group:${string}`,
): Pick<OpenSocietyEffects, 'placeReads'> {
  const r = state.publicRegistries;
  if (!r) return {};
  const through = place.startsWith('group:')
    ? (r.groupMessages[actorId]?.[place.slice('group:'.length)] ?? 0)
    : placeTotal(state, r, place as PublicPlace, actorId);
  return (r.cursors[actorId]?.[place] ?? 0) === through
    ? {}
    : { placeReads: [{ ownerId: actorId, place, through }] };
}

/**
 * The wake signposts: the same places, one line each, for every resident, with the count of entries
 * newer than this resident's last read of that place. O(places + the groups this resident has had
 * messages in); about 1.5 KB at most.
 */
export function publicSignposts(state: OpenSocietyState, actorId: string) {
  const r = state.publicRegistries;
  if (!r) return undefined;
  const seen = r.cursors[actorId] ?? {};
  const line = (place: PublicPlace, what: string, readWith: string) => {
    const total = placeTotal(state, r, place, actorId);
    return { place, what, total, newSinceYourLastLook: total - (seen[place] ?? 0), readWith };
  };
  let groupNew = 0,
    groupsWithNew = 0;
  for (const [groupId, count] of Object.entries(r.groupMessages[actorId] ?? {})) {
    const fresh = count - (seen[`group:${groupId}`] ?? 0);
    if (fresh > 0 && state.communication && canReadGroup(state.communication, actorId, groupId)) {
      groupNew += fresh;
      groupsWithNew++;
    }
  }
  const governance = state.world.publicGovernance?.authority;
  return {
    version: r.policy.version,
    places: [
      line(
        'posts',
        'Resident posts in public spaces: claims in their authors’ words, by time',
        state.cityChannels
          ? `town files index (the apps: town files read --space-id ${CITY_DIRECTORY_SPACE} --path index.md)`
          : 'town files index',
      ),
      ...(state.collectives
        ? [
            line(
              'associations',
              'Official register: associations that list themselves, their purpose as written and how to apply',
              'town collectives directory',
            ),
          ]
        : []),
      ...(state.world.residentCommerce
        ? [
            line(
              'commerce',
              'Official register: completed orders, orders cancelled or refunded after payment, loan defaults',
              'town orders registry [--resident-id ID]',
            ),
          ]
        : []),
      ...(state.world.residentCommerce?.market
        ? [
            line(
              'reviews',
              state.reviews === undefined
                ? 'Residents’ reviews of orders they completed, with sellers’ replies: their own words and stars, by time'
                : 'Residents’ reviews of orders and of their own verified facts, with replies: their own words and stars, by time',
              state.reviews === undefined
                ? 'town orders reviews (a seller’s shop: town offers storefront --seller-id ID; offers: town offers list --query WORD)'
                : 'town reviews list (a seller’s shop: town offers storefront --seller-id ID)',
            ),
          ]
        : []),
      ...(governance
        ? [line('decisions', 'Public proposals and their votes', 'town governance list')]
        : []),
      ...(governance?.offices
        ? [
            line(
              'office-acts',
              'Acts of elected office holders',
              'town governance offices --section acts',
            ),
          ]
        : []),
      ...(state.townArchive
        ? [
            line(
              'history',
              'Official archive: elections, office acts, public decisions and reversals, rulings, arrivals and deaths, enterprises, associations and shops, one line each',
              'town history list [--kind KIND] [--resident-id ID]',
            ),
          ]
        : []),
      ...(state.communication
        ? [
            {
              place: 'groups',
              what: 'Messages in groups you belong to (not pushed; an @your-id mention is)',
              newSinceYourLastLook: groupNew,
              groupsWithNew,
              readWith: 'town groups messages --group-id GROUP (your groups: town groups list)',
            },
          ]
        : []),
    ],
    note:
      'The same places for everyone. A count is the entries newer than your last read of that place; reading it sets the count to 0. Official registers record committed facts; posts and messages are claims. Nothing is ranked, scored or summarised; read what you want, when you want. A group message naming @your-id and an application to an association you vote in are addressed to you.' +
      (state.world.residentCommerce?.market
        ? ' So is a new review of something you sold (shown when you wake; it does not wake you).'
        : ''),
  };
}

/** Unread group messages that name this resident (`@their-id`), newest first. */
export function unreadMentions(state: OpenSocietyState, actorId: string) {
  const ids = state.publicRegistries?.mentions[actorId] ?? [];
  const c = state.communication;
  if (!c || !ids.length) return [];
  const read = new Set(c.readMessageIds?.[actorId] ?? []);
  return ids
    .map((id) => c.messages[id])
    .filter(
      (m): m is NonNullable<typeof m> =>
        m !== undefined &&
        !read.has(m.id) &&
        canReadGroup(c, actorId, m.groupId) &&
        !c.blocked[actorId]?.includes(m.authorId),
    )
    .reverse();
}

/** One commerce register line by its public id (`commerce-N`). O(1). */
export function commerceLineById(r: PublicRegistriesState, id: string): CommerceFact | undefined {
  const match = /^commerce-([1-9][0-9]{0,15})$/.exec(id);
  const n = match ? Number(match[1]) : 0;
  if (!Number.isSafeInteger(n) || n < 1 || n > r.commerce.total) return undefined;
  return r.commerce.pages[String(Math.floor((n - 1) / r.policy.linesPerPage))]?.[
    (n - 1) % r.policy.linesPerPage
  ];
}
/** The line recording that `buyerId` completed `orderId`; O(that resident's own lines). */
export function completedOrderLine(r: PublicRegistriesState, buyerId: string, orderId: string) {
  const own = r.commerce.byResident[buyerId] ?? [];
  for (let i = own.length - 1; i >= 0; i--) {
    const line = commerceLineById(r, `commerce-${own[i]!}`);
    if (line?.kind === 'order-completed' && line.orderId === orderId && line.buyerId === buyerId)
      return line;
  }
  return undefined;
}
/** A resident's own lines (as buyer, seller or borrower), newest first. O(limit). */
export function residentCommerceLines(r: PublicRegistriesState, residentId: string, limit: number) {
  const own = r.commerce.byResident[residentId] ?? [];
  const items: CommerceFact[] = [];
  for (let i = own.length - 1; i >= 0 && items.length < limit; i--)
    items.push(commerceLineById(r, `commerce-${own[i]!}`)!);
  return { items, total: own.length };
}

function commerceLines(r: PublicRegistriesState, numbers: readonly number[] | undefined) {
  const line = (n: number) =>
    r.commerce.pages[String(Math.floor((n - 1) / r.policy.linesPerPage))]![
      (n - 1) % r.policy.linesPerPage
    ]!;
  const total = numbers ? numbers.length : r.commerce.total;
  const at = (i: number) => line(numbers ? numbers[i]! : i + 1);
  return { total, at };
}

/** Whether this line names the viewer as one of its parties. */
function isParty(line: CommerceFact, actorId: string) {
  return line.buyerId === actorId || line.sellerId === actorId || line.borrowerId === actorId;
}
const roundPrice = (n: number) => Math.round(n * 100) / 100;

/**
 * D7 (`city-apps-v2`): the public register line as a non-party sees it. Only the anonymous price
 * of a transaction is public — the good, quantity, unit price and date; parties, the order total and
 * refund/private details are not. A loan-default line carries no goods, so nothing but its kind and
 * date is public. This is a whitelist construction, never a copy-then-delete of the source object.
 */
function publicCommerceLine(
  state: OpenSocietyState,
  line: CommerceFact,
  actorId: string,
  /** False keeps the historical `public-registries-v1` full line byte-for-byte. */
  anonymize: boolean,
): Record<string, unknown> {
  if (!anonymize || isParty(line, actorId)) return { ...line };
  if (line.orderId === undefined)
    return { id: line.id, n: line.n, kind: line.kind, at: line.at, revision: line.revision };
  const order = state.world.residentCommerce?.orders[line.orderId];
  if (order === undefined)
    return { id: line.id, n: line.n, kind: line.kind, at: line.at, revision: line.revision };
  const unitPrice = order.quantity > 0 ? roundPrice(order.total / order.quantity) : undefined;
  return {
    id: line.id,
    n: line.n,
    kind: line.kind,
    at: line.at,
    revision: line.revision,
    commodity: order.commodity,
    quantity: order.quantity,
    ...(unitPrice === undefined ? {} : { unitPrice }),
  };
}

/** Every public register line, in commit order (oldest first), projected for this viewer. */
export function commerceRegistryLines(
  state: OpenSocietyState,
  actorId: string,
  anonymize: boolean,
): readonly Record<string, unknown>[] {
  const r = state.publicRegistries;
  if (!r) return [];
  const lines: Record<string, unknown>[] = [];
  for (let n = 1; n <= r.commerce.total; n++) {
    const line = commerceLineById(r, `commerce-${n}`);
    if (line !== undefined) lines.push(publicCommerceLine(state, line, actorId, anonymize));
  }
  return lines;
}

/**
 * The public register as a newest-first page. `anonymize` is D7: on a `city-apps-v2` town a
 * non-party sees the anonymous price line only, while a party still sees their own full record.
 * O(page).
 */
export function commerceRegistryPage(
  state: OpenSocietyState,
  actorId: string,
  options: {
    readonly residentId?: string;
    readonly offset?: number;
    readonly limit?: number;
    readonly anonymize: boolean;
  },
): { readonly items: readonly Record<string, unknown>[]; readonly total: number } {
  const r = state.publicRegistries;
  if (!r) throw new ToolRefusal('public-registries-not-enabled');
  const offset = options.offset ?? 0;
  const limit = options.limit ?? 10;
  const { total, at } = commerceLines(
    r,
    options.residentId ? (r.commerce.byResident[options.residentId] ?? []) : undefined,
  );
  const items: Record<string, unknown>[] = [];
  for (let i = total - 1 - offset; i >= 0 && items.length < limit; i--)
    items.push(publicCommerceLine(state, at(i), actorId, options.anonymize));
  return { items, total };
}

/**
 * `town orders registry` and `town collectives directory`: the official registers, newest first,
 * paged; each read is O(page). Reading a whole register moves the reader's signpost count to 0.
 * Under `city-apps-v2` (D7) the commerce register is anonymous for non-parties.
 */
export function executeRegistryTool(
  state: OpenSocietyState,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
): { readonly data: unknown; readonly effects: OpenSocietyEffects } {
  const r = state.publicRegistries;
  if (!r) throw new ToolRefusal('public-registries-not-enabled');
  const offset = numberArg(args, 'offset');
  const limit = Math.min(numberArg(args, 'limit', 10), 30);
  const newestFirst = <T>(total: number, at: (i: number) => T) => {
    const items: T[] = [];
    for (let i = total - 1 - offset; i >= 0 && items.length < limit; i--) items.push(at(i));
    return { items, total, nextOffset: offset + limit < total ? offset + limit : null };
  };
  if (name === 'orders.registry') {
    const resident = stringArg(args, 'residentId');
    const residentId = resident === '' ? undefined : resident;
    const cityLedgers = state.cityLedgers !== undefined;
    // D7: another resident's transactions are not a per-person public list; only your own filter is
    // exact, and a non-party filter would turn the register into a side channel.
    if (cityLedgers && residentId !== undefined && residentId !== actorId)
      throw new ToolRefusal('registry-resident-filter-own-only');
    const page = commerceRegistryPage(state, actorId, {
      ...(residentId === undefined ? {} : { residentId }),
      offset,
      limit,
      anonymize: cityLedgers,
    });
    return {
      data: {
        items: page.items,
        total: page.total,
        nextOffset: offset + limit < page.total ? offset + limit : null,
        source: 'committed-commerce-and-credit-facts',
        note: cityLedgers
          ? 'Facts as committed, public as anonymous prices: good, quantity, unit price and date. Parties are shown only to the parties themselves; order totals and private details are never in the public view. Each line keeps its id. Not a rating.'
          : 'Facts as committed: parties, kind, amount, time. Each line keeps its id. Not a rating; what it means is for you to judge.',
      },
      effects: placeReadEffects(state, actorId, 'commerce'),
    };
  }
  const collectives = state.collectives;
  if (!collectives) throw new ToolRefusal('collectives-not-enabled');
  const entry = (id: string, full: boolean) => {
    const c = collectives.charters[id]!;
    const excerpt = c.terms.slice(0, r.policy.purposeExcerptChars);
    return {
      id: c.id,
      name: c.title,
      ...(full
        ? { purpose: c.terms }
        : { purposeExcerpt: excerpt, purposeTruncated: excerpt.length < c.terms.length }),
      memberCount: c.members.length,
      foundedAt: c.at,
      listedAt: r.associations.listedAt[id]!,
      youAreAMember: c.members.includes(actorId),
      applyWith: `town collectives apply --id ${c.id} --content '...'`,
      ...(full ? {} : { readWith: `town collectives directory --id ${c.id}` }),
    };
  };
  const id = stringArg(args, 'id');
  if (id) {
    if (!Object.hasOwn(r.associations.listedAt, id))
      throw new ToolRefusal('listed-collective-not-found');
    return {
      data: {
        ...entry(id, true),
        provenance: 'charter-text-as-written',
        admission:
          'Applying asks its voters. A member proposes an amendment adding you, the voters decide, you join it, and a member executes it.',
      },
      effects: {},
    };
  }
  const listed = r.associations.listed;
  return {
    data: {
      ...newestFirst(listed.length, (i) => entry(listed[i]!, false)),
      note: 'Listed by their own members, newest listing first. Purpose is the charter text as written.',
    },
    effects: placeReadEffects(state, actorId, 'associations'),
  };
}
