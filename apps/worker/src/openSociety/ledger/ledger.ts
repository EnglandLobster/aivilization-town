/**
 * Generic read-side ledger (`ledger-v2`): folds every committed event's accounting transactions
 * (via the same extractor the balance-of-payments report uses) and real goods transfers into one
 * read model. It is not a second book: nothing here moves money or goods, and every entry names the
 * committed event it came from (what the clock pays all day, the last one). A resident reads their own side (personal account
 * plus enterprises they own), by counterparty or by purpose.
 *
 * Storage is chunked into fixed pages keyed by a deterministic hash of the entry id. A commit that
 * adds a transaction clones only the touched pages (bounded copy-on-write), never the whole ledger;
 * snapshots persist the same pages. `ledger-v1` snapshots (one flat record) are normalized on load
 * and verify comparison, so old archives replay to the same semantic entries.
 */
import {
  PAYMENT_PURPOSE_LABELS,
  PAYMENT_PURPOSES,
  type PaymentPurpose,
} from '@aivilization/commerce';
import type { RemittanceSender } from '@aivilization/economy';
import type { WorldEvent } from '@aivilization/world';
import type { TracedTransaction } from '../moneyTrace';

export const LEDGER_VERSION = 'ledger-v2' as const;
export const LEGACY_LEDGER_VERSION = 'ledger-v1' as const;
export const LEDGER_PAGE_COUNT = 512;

const DAY_MS = 86_400_000;
/**
 * What the clock settles a few cents at a time while people work, study and live somewhere: a day
 * of it between the same accounts is one entry, not a thousand. Whatever somebody does is its own.
 */
const BY_THE_CLOCK: ReadonlySet<string> = new Set([
  'ResidentTimeSettled',
  'ResidentLaborCommitted',
  'PublicLaborCommitted',
  'ResidentStudyCommitted',
  'ResidentialUpkeepCharged',
]);

export type LedgerAccountEntry = {
  readonly accountId: string;
  readonly sector: string;
  readonly amount: number;
};

export type LedgerMoneyEntry = {
  readonly id: string;
  readonly at: number;
  readonly eventId: string;
  readonly eventType: string;
  readonly reason: string;
  readonly purpose: PaymentPurpose;
  readonly note?: string;
  readonly ref?: string;
  readonly actorId?: string;
  readonly entries: readonly LedgerAccountEntry[];
};

export type LedgerGoodsEntry = {
  readonly id: string;
  readonly at: number;
  readonly eventId: string;
  readonly eventType: string;
  readonly fromId: string;
  readonly toId: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly note?: string;
};

export type LedgerPages<T> = readonly Readonly<Record<string, T>>[];

export type LedgerState = {
  readonly version: typeof LEDGER_VERSION;
  readonly moneyPages: LedgerPages<LedgerMoneyEntry>;
  readonly goodsPages: LedgerPages<LedgerGoodsEntry>;
};

function emptyPages<T>(): LedgerPages<T> {
  return Array.from({ length: LEDGER_PAGE_COUNT }, () => ({}));
}

export function emptyLedgerState(): LedgerState {
  return {
    version: LEDGER_VERSION,
    moneyPages: emptyPages<LedgerMoneyEntry>(),
    goodsPages: emptyPages<LedgerGoodsEntry>(),
  };
}

/** Deterministic page for an entry id (FNV-1a, independent of insertion order). */
function pageIndexOf(id: string): number {
  let hash = 2166136261;
  for (let index = 0; index < id.length; index++) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % LEDGER_PAGE_COUNT;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
const num = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/**
 * Accepts the current page shape unchanged and migrates a flat `ledger-v1` snapshot by placing
 * each entry into the same deterministic page a fresh replay produces. Key order inside a page is
 * irrelevant because state digests use canonical JSON; page array order is fixed by `pageIndexOf`.
 */
export function normalizeLedgerState(value: unknown): LedgerState {
  if (value === null || typeof value !== 'object') throw new Error('invalid-ledger-state');
  const candidate = value as {
    readonly version?: unknown;
    readonly moneyPages?: unknown;
    readonly goodsPages?: unknown;
    readonly money?: unknown;
    readonly goods?: unknown;
  };
  if (
    candidate.version === LEDGER_VERSION &&
    Array.isArray(candidate.moneyPages) &&
    Array.isArray(candidate.goodsPages) &&
    candidate.moneyPages.length === LEDGER_PAGE_COUNT &&
    candidate.goodsPages.length === LEDGER_PAGE_COUNT
  )
    return value as LedgerState;
  if (candidate.version !== LEGACY_LEDGER_VERSION && candidate.version !== undefined)
    throw new Error('unsupported-ledger-version');
  const moneyPages: Record<string, LedgerMoneyEntry>[] = Array.from(
    { length: LEDGER_PAGE_COUNT },
    () => ({}),
  );
  const goodsPages: Record<string, LedgerGoodsEntry>[] = Array.from(
    { length: LEDGER_PAGE_COUNT },
    () => ({}),
  );
  const money = isRecord(candidate.money) ? candidate.money : {};
  for (const entry of Object.values(money) as LedgerMoneyEntry[])
    moneyPages[pageIndexOf(entry.id)]![entry.id] = entry;
  const goods = isRecord(candidate.goods) ? candidate.goods : {};
  for (const entry of Object.values(goods) as LedgerGoodsEntry[])
    goodsPages[pageIndexOf(entry.id)]![entry.id] = entry;
  return { version: LEDGER_VERSION, moneyPages, goodsPages };
}

type FoundReceipt = {
  id?: string;
  purpose?: string;
  note?: string;
  ref?: string;
  actorId?: string;
};

type ExtractedFacts = {
  receipts: FoundReceipt[];
  transactions: TracedTransaction[];
};

/**
 * One walk finds both nested accounting transactions and `PaymentReceiptRecorded` facts. The old
 * fold walked every event payload twice (once per extractor); a time-advance commit can hold
 * thousands of physiology/labour events, so one traversal per event matters.
 */
function extractEventFacts(payload: unknown): ExtractedFacts {
  const receipts: FoundReceipt[] = [];
  const transactions: TracedTransaction[] = [];
  const walk = (value: unknown, depth: number, receiptsOnly: boolean) => {
    if (value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1, receiptsOnly);
      return;
    }
    const v = value as Record<string, unknown>;
    if (v.type === 'PaymentReceiptRecorded' && isRecord(v.receipt)) {
      const r = v.receipt;
      const id = str(r.id);
      const purpose = str(r.purpose);
      const note = str(r.note);
      const ref = str(r.ref);
      const actorId = str(r.actorId);
      receipts.push({
        ...(id === undefined ? {} : { id }),
        ...(purpose === undefined ? {} : { purpose }),
        ...(note === undefined ? {} : { note }),
        ...(ref === undefined ? {} : { ref }),
        ...(actorId === undefined ? {} : { actorId }),
      });
    }
    // Transaction extraction stops at depth 12 exactly as `accountingTransactions` does; the
    // receipts walk has no depth bound and must see deeply nested payloads too.
    if (
      !receiptsOnly &&
      depth <= 12 &&
      typeof v.transactionId === 'string' &&
      Array.isArray(v.entries)
    ) {
      const entries = v.entries.flatMap((entry: unknown) => {
        const e = entry as {
          account?: { accountId?: unknown; sector?: unknown };
          amount?: unknown;
        };
        return typeof e?.account?.accountId === 'string' &&
          typeof e.account.sector === 'string' &&
          typeof e.amount === 'number' &&
          Number.isFinite(e.amount)
          ? [
              {
                account: { accountId: e.account.accountId, sector: e.account.sector },
                amount: e.amount,
              },
            ]
          : [];
      });
      transactions.push({
        transactionId: v.transactionId,
        reason: typeof v.reason === 'string' ? v.reason : 'unspecified',
        entries,
      });
      // The transaction extractor does not descend into a transaction object; the receipt walker
      // did. Keep the extra walk receipts-only and exact.
      for (const item of Object.values(v)) walk(item, depth + 1, true);
      return;
    }
    for (const item of Object.values(v)) walk(item, depth + 1, receiptsOnly);
  };
  walk(payload, 0, false);
  return { receipts, transactions };
}

/** Money somebody of the family sends home, by who sends it. */
export const remittanceText = (sender: RemittanceSender | undefined): string =>
  sender === undefined
    ? '在外地的家人寄回来的钱'
    : `在外地打工的${sender.kin}${sender.name}寄回来的钱`;

/** What a transaction says it was, where its purpose alone would not say it. */
const NAMED: readonly (readonly [RegExp, string])[] = [
  [/^pension-|retirement-pension/u, '养老金'],
  [/^public-office-salary$/u, '公职薪水'],
  [/^piecework-bonus:/u, '计件奖金'],
  [/^outwork-wage$/u, '外出打工的工钱'],
  [/^agreement-deposit$/u, '押金'],
  [/^agreement-claim$/u, '凭证款'],
  [/^agreement-case$/u, '判决的赔付'],
  [/upkeep/u, '住处的维护费'],
  [/^sector-tax$/u, '行业月税'],
  [/^sector-subsidy$/u, '行业补贴'],
  [/^definition-transfer-superior-grant$/u, '上级拨款'],
  [/^superior-advance/u, '上级垫的钱'],
  [/^social-insurance-contribution/u, '社保个人缴费'],
  [/^social-insurance-employer-contribution/u, '社保单位缴费'],
  [/^social-insurance-firm-arrears/u, '社保单位欠费补缴'],
  [/^social-insurance-medical/u, '社保医疗报销'],
  [/^social-insurance-work-injury/u, '社保工伤待遇'],
  [/^social-insurance-disability/u, '丧失劳动能力补助'],
  [/^social-insurance-pension/u, '社保养老金'],
  [/^social-insurance-arrears/u, '社保欠付补发'],
  [/^social-insurance-treasury-top-up/u, '镇库补贴社保'],
  [/tax/u, '税'],
];

/** The same in words; undefined: its purpose says enough. */
export function paymentWords(reason: string, event: WorldEvent): string | undefined {
  if (event.type === 'DefinitionTransferPosted' && event.payload.kind === 'remittance')
    return remittanceText(event.payload.sender);
  const [, bill] = /^utility-bill:(.+)$/u.exec(reason) ?? [];
  if (bill !== undefined) return `${bill}费`;
  return NAMED.find(([pattern]) => pattern.test(reason))?.[1];
}

/** What a payment was for, from what its transaction says of itself. */
export function purposeOfReason(reason: string, eventType: string): PaymentPurpose {
  if (/upkeep/iu.test(`${eventType} ${reason}`)) return 'fee';
  if (eventType === 'EnterprisePieceBonusPaid') return 'wages';
  const r = reason.toLowerCase();
  if (r.includes('payments.transfer')) return 'other';
  if (r === 'definition-transfer-remittance') return 'remittance';
  if (r.includes('care') || r.includes('family')) return 'family';
  if (/wage|labor|salary/u.test(r)) return 'wages';
  if (r.includes('tax') || r.includes('filing') || r.includes('fee')) return 'fee';
  if (r.includes('rent')) return 'rent';
  if (r.includes('medical') || r.includes('clinic')) return 'medical';
  if (r.includes('study')) return 'tuition';
  if (r.includes('obligation') || r.includes('case') || r.includes('loan') || r.includes('claim'))
    return 'debt';
  if (
    r.includes('trade') ||
    /purchase|sale|price/u.test(r) ||
    r.includes('order') ||
    r.includes('commerce') ||
    r.includes('goods') ||
    eventType === 'ResidentCommerceCommitted'
  )
    return 'goods';
  return 'other';
}

function canonicalPartyId(id: string): string {
  if (id === 'public') return 'public';
  if (id.startsWith('enterprise:')) return id;
  return id;
}

function goodsEntryOf(input: {
  readonly id: string;
  readonly at: number;
  readonly eventId: string;
  readonly eventType: string;
  readonly fromId: string;
  readonly toId: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly note?: string;
}): LedgerGoodsEntry | undefined {
  if (input.fromId === input.toId) return undefined;
  if (!(Number.isFinite(input.quantity) && input.quantity > 0)) return undefined;
  return {
    id: input.id,
    at: input.at,
    eventId: input.eventId,
    eventType: input.eventType,
    fromId: canonicalPartyId(input.fromId),
    toId: canonicalPartyId(input.toId),
    commodity: input.commodity,
    quantity: input.quantity,
    ...(input.note === undefined ? {} : { note: input.note }),
  };
}

export function foldLedgerWorldEvents(
  state: LedgerState,
  events: readonly WorldEvent[] | undefined,
): LedgerState {
  if (events === undefined || events.length === 0) return state;
  const moneyPages = state.moneyPages;
  const goodsPages = state.goodsPages;
  const touchedMoney = new Map<number, Record<string, LedgerMoneyEntry>>();
  const touchedGoods = new Map<number, Record<string, LedgerGoodsEntry>>();

  const moneyHas = (id: string): boolean => {
    const index = pageIndexOf(id);
    const local = touchedMoney.get(index);
    if (local !== undefined) return Object.hasOwn(local, id);
    const page = moneyPages[index];
    return page !== undefined && Object.hasOwn(page, id);
  };
  const putMoney = (entry: LedgerMoneyEntry) => {
    const index = pageIndexOf(entry.id);
    let page = touchedMoney.get(index);
    if (page === undefined) {
      page = { ...(moneyPages[index] ?? {}) };
      touchedMoney.set(index, page);
    }
    page[entry.id] = entry;
  };
  const goodsHas = (id: string): boolean => {
    const index = pageIndexOf(id);
    const local = touchedGoods.get(index);
    if (local !== undefined) return Object.hasOwn(local, id);
    const page = goodsPages[index];
    return page !== undefined && Object.hasOwn(page, id);
  };
  const addGoods = (entry: LedgerGoodsEntry) => {
    if (goodsHas(entry.id)) return;
    const index = pageIndexOf(entry.id);
    let page = touchedGoods.get(index);
    if (page === undefined) {
      page = { ...(goodsPages[index] ?? {}) };
      touchedGoods.set(index, page);
    }
    page[entry.id] = entry;
  };

  /** One more part of what the clock pays all day: the day's entry comes to that much more. */
  const addToDay = (part: LedgerMoneyEntry) => {
    // Midnight settles the day that is over.
    const day = Math.ceil(part.at / DAY_MS) - 1;
    const keyOf = ({ sector, accountId }: LedgerAccountEntry) => `${sector}/${accountId}`;
    const accounts = part.entries.map(keyOf).sort().join('|');
    const id = `day-${day}:${part.reason}:${accounts}`;
    const index = pageIndexOf(id);
    const before = (touchedMoney.get(index) ?? moneyPages[index])?.[id];
    putMoney({
      ...part,
      id,
      entries: part.entries.map((one) => ({
        ...one,
        amount:
          one.amount + (before?.entries.find((other) => keyOf(other) === keyOf(one))?.amount ?? 0),
      })),
    });
  };
  const paidByClock = new Set<string>();

  for (const event of events) {
    const at = typeof event.occurredAt === 'number' ? event.occurredAt : 0;
    const { receipts, transactions } = extractEventFacts(event.payload);
    const isByClock = BY_THE_CLOCK.has(event.type);
    for (const tx of transactions) {
      if (moneyHas(tx.transactionId) || paidByClock.has(tx.transactionId)) continue;
      if (isByClock) paidByClock.add(tx.transactionId);
      const receipt = receipts.find((r) => r.id === `${tx.transactionId}:receipt`);
      const purpose: PaymentPurpose =
        receipt?.purpose !== undefined &&
        (PAYMENT_PURPOSES as readonly string[]).includes(receipt.purpose)
          ? (receipt.purpose as PaymentPurpose)
          : purposeOfReason(tx.reason, event.type);
      // Where nobody wrote what it was and its purpose does not say, the town does.
      const note =
        receipt?.note ??
        (event.type === 'ResidentAgreementSettled' ? event.payload.note : undefined) ??
        (purpose === 'other' || purpose === 'remittance' || purpose === 'fee'
          ? paymentWords(tx.reason, event)
          : undefined);
      // What an agreement, an obligation or a case moved says which one it was.
      const ref =
        receipt?.ref ??
        (event.type === 'ResidentAgreementSettled' ? str(event.payload.ref) : undefined);
      (isByClock ? addToDay : putMoney)({
        id: tx.transactionId,
        at,
        eventId: event.id,
        eventType: event.type,
        reason: tx.reason,
        purpose,
        ...(note === undefined ? {} : { note }),
        ...(ref === undefined ? {} : { ref }),
        ...(receipt?.actorId === undefined ? {} : { actorId: receipt.actorId }),
        entries: tx.entries.map((entry) => ({
          accountId: entry.account.accountId,
          sector: entry.account.sector,
          amount: entry.amount,
        })),
      });
    }
    const payload = event.payload as Record<string, unknown>;
    if (event.type === 'ResourceTransferred') {
      const from = str(payload['sourceAgentId']);
      const to = str(payload['targetAgentId']);
      const commodity = str(payload['commodityName']);
      const quantity = num(payload['quantity']);
      if (
        from !== undefined &&
        to !== undefined &&
        commodity !== undefined &&
        quantity !== undefined
      ) {
        const entry = goodsEntryOf({
          id: `${event.id}:goods:0`,
          at,
          eventId: event.id,
          eventType: event.type,
          fromId: from,
          toId: to,
          commodity,
          quantity,
          ...(str(payload['note']) === undefined ? {} : { note: str(payload['note'])! }),
        });
        if (entry !== undefined) addGoods(entry);
      }
    } else if (event.type === 'ResidentAgreementSettled') {
      const list = Array.isArray(payload['goods']) ? payload['goods'] : [];
      for (const [index, raw] of list.entries()) {
        if (!isRecord(raw)) continue;
        const from = str(raw['from']);
        const to = str(raw['to']);
        const commodity = str(raw['commodity']);
        const quantity = num(raw['quantity']);
        if (
          from === undefined ||
          to === undefined ||
          commodity === undefined ||
          quantity === undefined
        )
          continue;
        const entry = goodsEntryOf({
          id: `${event.id}:goods:${index}`,
          at,
          eventId: event.id,
          eventType: event.type,
          fromId: from,
          toId: to,
          commodity,
          quantity,
        });
        if (entry !== undefined) addGoods(entry);
      }
    } else if (event.type === 'ResidentCommerceCommitted') {
      const list = Array.isArray(payload['stockTransfers']) ? payload['stockTransfers'] : [];
      for (const [index, raw] of list.entries()) {
        if (!isRecord(raw)) continue;
        const from = str(raw['from']);
        const to = str(raw['to']);
        const commodity = str(raw['commodity']);
        const quantity = num(raw['quantity']);
        if (
          from === undefined ||
          to === undefined ||
          commodity === undefined ||
          quantity === undefined
        )
          continue;
        if (from === 'escrow' || to === 'escrow') continue;
        const toId = raw['toKind'] === 'enterprise' ? `enterprise:${to}` : to;
        const fromId = raw['fromKind'] === 'enterprise' ? `enterprise:${from}` : from;
        const entry = goodsEntryOf({
          id: `${event.id}:stock:${index}`,
          at,
          eventId: event.id,
          eventType: event.type,
          fromId,
          toId,
          commodity,
          quantity,
        });
        if (entry !== undefined) addGoods(entry);
      }
    }
  }
  if (touchedMoney.size === 0 && touchedGoods.size === 0) return state;
  let nextMoneyPages = moneyPages;
  if (touchedMoney.size > 0) {
    const pages = moneyPages.slice();
    for (const [index, page] of touchedMoney) pages[index] = page;
    nextMoneyPages = pages;
  }
  let nextGoodsPages = goodsPages;
  if (touchedGoods.size > 0) {
    const pages = goodsPages.slice();
    for (const [index, page] of touchedGoods) pages[index] = page;
    nextGoodsPages = pages;
  }
  return {
    version: LEDGER_VERSION,
    moneyPages: nextMoneyPages,
    goodsPages: nextGoodsPages,
  };
}

export type LedgerPartyKind = 'resident' | 'enterprise' | 'public' | 'service' | 'other';
export type LedgerParty = { readonly kind: LedgerPartyKind; readonly id: string };

export function ledgerPartyOfAccount(accountId: string, sector: string): LedgerParty {
  if (sector === 'agent' && accountId.startsWith('agent:'))
    return { kind: 'resident', id: accountId.slice('agent:'.length) };
  if (sector === 'enterprise' && accountId.startsWith('enterprise:'))
    return { kind: 'enterprise', id: accountId.slice('enterprise:'.length) };
  if (sector === 'social-insurance') return { kind: 'public', id: 'social-insurance' };
  if (sector === 'treasury' || accountId === 'treasury:public-treasury')
    return { kind: 'public', id: 'public' };
  if (sector === 'public-service') return { kind: 'service', id: accountId };
  return { kind: 'other', id: accountId };
}

export type LedgerMoneyView = {
  readonly id: string;
  readonly at: number;
  readonly direction: 'in' | 'out';
  readonly amountCents: number;
  readonly counterparty: LedgerParty;
  readonly purpose: PaymentPurpose;
  readonly purposeLabel: string;
  /** What its transaction says of itself. */
  readonly reason: string;
  readonly note?: string;
  readonly ref?: string;
  readonly eventType: string;
  readonly eventId: string;
  readonly accountId: string;
};

export type LedgerGoodsView = {
  readonly id: string;
  readonly at: number;
  readonly direction: 'in' | 'out';
  readonly counterparty: LedgerParty;
  readonly commodity: string;
  readonly quantity: number;
  readonly note?: string;
  readonly eventType: string;
  readonly eventId: string;
};

/** The accounts whose entries belong to this resident: personal account plus owned firms. */
export function ledgerAccountsOf(
  world: {
    readonly enterprises: Readonly<
      Record<
        string,
        {
          readonly enterpriseId: string;
          readonly ownerAgentId: string;
          readonly status: string;
        }
      >
    >;
  },
  actorId: string,
): ReadonlySet<string> {
  const accounts = new Set([`agent:${actorId}`]);
  for (const firm of Object.values(world.enterprises))
    if (firm.ownerAgentId === actorId) accounts.add(`enterprise:${firm.enterpriseId}`);
  return accounts;
}

function partyOfPartyId(id: string): LedgerParty {
  if (id === 'public') return { kind: 'public', id };
  if (id.startsWith('enterprise:'))
    return { kind: 'enterprise', id: id.slice('enterprise:'.length) };
  if (id === 'treasury:public-treasury') return { kind: 'public', id: 'public' };
  return { kind: 'resident', id };
}

function partyAccountOf(id: string): string | undefined {
  const party = partyOfPartyId(id);
  if (party.kind === 'resident') return `agent:${party.id}`;
  if (party.kind === 'enterprise') return `enterprise:${party.id}`;
  return undefined;
}

type MoneyIndexRef = {
  readonly entry: LedgerMoneyEntry;
  readonly side: LedgerAccountEntry;
  readonly other: LedgerAccountEntry;
  readonly sideIndex: number;
};

type MoneyPageIndex = {
  readonly byAccount: Map<string, MoneyIndexRef[]>;
  readonly byPurpose: Map<PaymentPurpose, LedgerMoneyEntry[]>;
};
type GoodsPageIndex = {
  readonly byAccount: Map<string, LedgerGoodsEntry[]>;
};

// Page objects are immutable (fold clones a touched page and keeps the rest), so their indexes are
// reused across ledger revisions: a transaction-bearing commit re-indexes only the pages it wrote.
const moneyPageIndexCache = new WeakMap<object, MoneyPageIndex>();
const goodsPageIndexCache = new WeakMap<object, GoodsPageIndex>();

function moneyPageIndexOf(page: Readonly<Record<string, LedgerMoneyEntry>>): MoneyPageIndex {
  const cached = moneyPageIndexCache.get(page);
  if (cached !== undefined) return cached;
  const byAccount = new Map<string, MoneyIndexRef[]>();
  const byPurpose = new Map<PaymentPurpose, LedgerMoneyEntry[]>();
  for (const entry of Object.values(page)) {
    const list = byPurpose.get(entry.purpose);
    if (list === undefined) byPurpose.set(entry.purpose, [entry]);
    else list.push(entry);
    for (const [sideIndex, side] of entry.entries.entries()) {
      if (side.amount === 0) continue;
      const other = entry.entries.find(
        (candidate) =>
          candidate.accountId !== side.accountId &&
          Math.sign(candidate.amount) === -Math.sign(side.amount),
      );
      if (other === undefined) continue;
      const ref = { entry, side, other, sideIndex };
      const refs = byAccount.get(side.accountId);
      if (refs === undefined) byAccount.set(side.accountId, [ref]);
      else refs.push(ref);
    }
  }
  const index: MoneyPageIndex = { byAccount, byPurpose };
  moneyPageIndexCache.set(page, index);
  return index;
}

function goodsPageIndexOf(page: Readonly<Record<string, LedgerGoodsEntry>>): GoodsPageIndex {
  const cached = goodsPageIndexCache.get(page);
  if (cached !== undefined) return cached;
  const byAccount = new Map<string, LedgerGoodsEntry[]>();
  for (const entry of Object.values(page)) {
    const fromAccount = partyAccountOf(entry.fromId);
    if (fromAccount !== undefined) {
      const list = byAccount.get(fromAccount);
      if (list === undefined) byAccount.set(fromAccount, [entry]);
      else list.push(entry);
    }
    const toAccount = partyAccountOf(entry.toId);
    if (toAccount !== undefined && toAccount !== fromAccount) {
      const list = byAccount.get(toAccount);
      if (list === undefined) byAccount.set(toAccount, [entry]);
      else list.push(entry);
    }
  }
  const index: GoodsPageIndex = { byAccount };
  goodsPageIndexCache.set(page, index);
  return index;
}

function moneyRefsForAccount(ledger: LedgerState, account: string, out: MoneyIndexRef[]): void {
  for (const page of ledger.moneyPages) {
    const refs = moneyPageIndexOf(page).byAccount.get(account);
    if (refs !== undefined) for (const ref of refs) out.push(ref);
  }
}

function goodsEntriesForAccount(
  ledger: LedgerState,
  account: string,
  out: LedgerGoodsEntry[],
): void {
  for (const page of ledger.goodsPages) {
    const entries = goodsPageIndexOf(page).byAccount.get(account);
    if (entries !== undefined) for (const entry of entries) out.push(entry);
  }
}

const moneyViewsCache = new WeakMap<LedgerState, Map<string, readonly LedgerMoneyView[]>>();
const goodsViewsCache = new WeakMap<LedgerState, Map<string, readonly LedgerGoodsView[]>>();

export function ledgerMoneyViewsFor(
  state: { readonly ledger?: LedgerState; readonly world: Parameters<typeof ledgerAccountsOf>[0] },
  actorId: string,
  options: { readonly withPartyId?: string; readonly purpose?: PaymentPurpose } = {},
): readonly LedgerMoneyView[] {
  return moneyViews(state.ledger, ledgerAccountsOf(state.world, actorId), options);
}

/** Everything that came into or left one account. */
export const ledgerMoneyOf = (
  { ledger }: { readonly ledger?: LedgerState },
  accountId: string,
): readonly LedgerMoneyView[] => moneyViews(ledger, new Set([accountId]));

function moneyViews(
  ledger: LedgerState | undefined,
  accounts: ReadonlySet<string>,
  options: { readonly withPartyId?: string; readonly purpose?: PaymentPurpose } = {},
): readonly LedgerMoneyView[] {
  if (ledger === undefined) return [];
  const accountsKey = [...accounts].sort((a, b) => a.localeCompare(b, 'en')).join('\0');
  const cacheKey = `${accountsKey}\0${options.withPartyId ?? ''}\0${options.purpose ?? ''}`;
  let perLedger = moneyViewsCache.get(ledger);
  if (perLedger === undefined) {
    perLedger = new Map();
    moneyViewsCache.set(ledger, perLedger);
  }
  const cached = perLedger.get(cacheKey);
  if (cached !== undefined) return cached;
  const refs: MoneyIndexRef[] = [];
  for (const account of accounts) moneyRefsForAccount(ledger, account, refs);
  refs.sort(
    (a, b) =>
      a.entry.at - b.entry.at ||
      a.entry.id.localeCompare(b.entry.id, 'en') ||
      a.sideIndex - b.sideIndex,
  );
  const out: LedgerMoneyView[] = [];
  for (const { entry, side, other } of refs) {
    const counterparty = ledgerPartyOfAccount(other.accountId, other.sector);
    if (options.withPartyId !== undefined) {
      const wanted = options.withPartyId;
      const matches =
        (counterparty.kind === 'resident' && counterparty.id === wanted) ||
        (counterparty.kind === 'enterprise' &&
          (counterparty.id === wanted || `enterprise:${counterparty.id}` === wanted)) ||
        (counterparty.kind === 'public' && wanted === 'public') ||
        counterPartyMatchesOther(counterparty, wanted);
      if (!matches) continue;
    }
    if (options.purpose !== undefined && entry.purpose !== options.purpose) continue;
    out.push({
      id: `${entry.id}:${side.accountId}`,
      at: entry.at,
      direction: side.amount > 0 ? 'in' : 'out',
      amountCents: Math.abs(side.amount),
      counterparty,
      purpose: entry.purpose,
      purposeLabel: PAYMENT_PURPOSE_LABELS[entry.purpose],
      reason: entry.reason,
      ...(entry.note === undefined ? {} : { note: entry.note }),
      ...(entry.ref === undefined ? {} : { ref: entry.ref }),
      eventType: entry.eventType,
      eventId: entry.eventId,
      accountId: side.accountId,
    });
  }
  perLedger.set(cacheKey, out);
  return out;
}

function counterPartyMatchesOther(counterparty: LedgerParty, wanted: string): boolean {
  return (
    counterparty.kind === 'other' &&
    (counterparty.id === wanted || counterparty.id.endsWith(wanted))
  );
}

export function ledgerGoodsViewsFor(
  state: { readonly ledger?: LedgerState; readonly world: Parameters<typeof ledgerAccountsOf>[0] },
  actorId: string,
  options: { readonly withPartyId?: string } = {},
): readonly LedgerGoodsView[] {
  const ledger = state.ledger;
  if (ledger === undefined) return [];
  const accounts = ledgerAccountsOf(state.world, actorId);
  const accountsKey = [...accounts].sort((a, b) => a.localeCompare(b, 'en')).join('\0');
  const cacheKey = `${accountsKey}\0${options.withPartyId ?? ''}`;
  let perLedger = goodsViewsCache.get(ledger);
  if (perLedger === undefined) {
    perLedger = new Map();
    goodsViewsCache.set(ledger, perLedger);
  }
  const cached = perLedger.get(cacheKey);
  if (cached !== undefined) return cached;
  const seen = new Set<string>();
  const entries: LedgerGoodsEntry[] = [];
  for (const account of accounts) {
    const candidates: LedgerGoodsEntry[] = [];
    goodsEntriesForAccount(ledger, account, candidates);
    for (const entry of candidates) {
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      entries.push(entry);
    }
  }
  entries.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id, 'en'));
  const out: LedgerGoodsView[] = [];
  for (const entry of entries) {
    const fromParty = partyOfPartyId(entry.fromId);
    const toParty = partyOfPartyId(entry.toId);
    const fromMine =
      (fromParty.kind === 'resident' && accounts.has(`agent:${fromParty.id}`)) ||
      (fromParty.kind === 'enterprise' && accounts.has(`enterprise:${fromParty.id}`));
    const toMine =
      (toParty.kind === 'resident' && accounts.has(`agent:${toParty.id}`)) ||
      (toParty.kind === 'enterprise' && accounts.has(`enterprise:${toParty.id}`));
    if (!fromMine && !toMine) continue;
    const counterparty = fromMine ? toParty : fromParty;
    if (options.withPartyId !== undefined) {
      const wanted = options.withPartyId;
      const matches =
        counterparty.id === wanted ||
        `enterprise:${counterparty.id}` === wanted ||
        (counterparty.kind === 'resident' && counterparty.id === wanted);
      if (!matches) continue;
    }
    out.push({
      id: entry.id,
      at: entry.at,
      direction: fromMine ? 'out' : 'in',
      counterparty,
      commodity: entry.commodity,
      quantity: entry.quantity,
      ...(entry.note === undefined ? {} : { note: entry.note }),
      eventType: entry.eventType,
      eventId: entry.eventId,
    });
  }
  perLedger.set(cacheKey, out);
  return out;
}

/** Read-only helper for tests and diagnostics: every folded money entry. */
export function ledgerMoneyEntries(ledger: LedgerState): readonly LedgerMoneyEntry[] {
  const out: LedgerMoneyEntry[] = [];
  for (const page of ledger.moneyPages) out.push(...Object.values(page));
  return out.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id, 'en'));
}
