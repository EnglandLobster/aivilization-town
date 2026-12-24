import { CITY_SERVICES_AUTHOR } from '@aivilization/content';
import type { Order } from '@aivilization/commerce';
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
export type PublicRegistriesState = {
  readonly policy: PublicRegistriesPolicy;
  readonly commerce: {
    readonly total: number;
    readonly pages: Readonly<Record<string, readonly CommerceFact[]>>;
    /** Line numbers per party, oldest first. */
    readonly byResident: Readonly<Record<string, readonly number[]>>;
  };
  /** Documents residents created in public spaces. */
  readonly posts: number;
  /** Public proposals opened. */
  readonly decisions: number;
  /** Acts of public office holders. */
  readonly officeActs: number;
  /** Per resident: place to the count they had seen at their last read. */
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
    posts: 0,
    decisions: 0,
    officeActs: 0,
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
 * Records the public facts of one commit and moves the cursors it carries. `before` is the state
 * the commit applied to and `after` the state it produced. O(events in the commit); nothing here scans the
 * town.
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
  let { posts, decisions, officeActs } = registries;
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
      posts,
      decisions,
      officeActs,
      cursors,
    },
  };
}
