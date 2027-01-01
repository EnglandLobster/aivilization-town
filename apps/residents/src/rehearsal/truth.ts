/**
 * Whether what a resident was told is so. Nothing here knows a tool or a table: the rules compare
 * the words with the committed state of the town by what they have in common (a record's ID and its
 * field names, the money and goods that moved, the instant the body is free again).
 */
import type { OpenSocietyRuntime } from '@aivilization/worker';
import { residentIdentity } from '@aivilization/worker';
import { writtenCalls } from './writtenCalls';

type State = OpenSocietyRuntime['state'];
type Fields = Readonly<Record<string, unknown>>;
export type Mismatch = { readonly key: string; readonly fact: string };

const isRecord = (value: unknown): value is Fields =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isScalar = (value: unknown): value is string | number | boolean =>
  ['string', 'number', 'boolean'].includes(typeof value);
const camel = (key: string) => key.replace(/_([a-z0-9])/gu, (_, c: string) => c.toUpperCase());
const yuan = (cents: number) => Math.round(cents) / 100;

export const DAY_MS = 86_400_000;
export function townTime(at: number): string {
  const minutes = Math.floor((at % DAY_MS) / 60_000);
  const two = (n: number) => String(n).padStart(2, '0');
  return `第 ${Math.floor(at / DAY_MS) + 1} 天 ${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
}

/** The minute something is over: the first whole one after it, as residents are told it. */
const overBy = (at: number): string => townTime(Math.ceil(at / 60_000) * 60_000);

/** Every record of the town that carries its own ID, by that ID. */
export class TownRecords {
  private found: Map<string, Fields[]> | undefined;
  constructor(private readonly state: State) {}
  /** Read when first asked for: most of what residents are told holds no word to look up. */
  get byId(): ReadonlyMap<string, Fields[]> {
    if (this.found !== undefined) return this.found;
    const byId = (this.found = new Map<string, Fields[]>());
    const seen = new Set<object>();
    const walk = (value: unknown, depth: number): void => {
      if (value === null || typeof value !== 'object' || depth > 7 || seen.has(value)) return;
      seen.add(value);
      for (const [key, entry] of Object.entries(value)) {
        if (isRecord(entry))
          for (const [name, id] of Object.entries(entry))
            if (id === key && /(?:^id|Id)$/u.test(name)) {
              const known = byId.get(key);
              if (known === undefined) byId.set(key, [entry]);
              else if (!known.includes(entry)) known.push(entry);
              break;
            }
        walk(entry, depth + 1);
      }
    };
    // Turns and experiences are the run's own log, not things a resident can be shown.
    const { world, agreements, information, groups, households, w1, w3, reviews } = this
      .state as unknown as Record<string, unknown>;
    for (const part of [world, agreements, information, groups, households, w1, w3, reviews])
      walk(part, 0);
    return byId;
  }
}

/**
 * A row that names a record by its ID says the same as the record wherever both have the field:
 * `unit_price_yuan` is its `unitPrice` (or `unitPriceCents`), `place_id` its `placeId`.
 */
export function rowsAgainstRecords(data: unknown, records: TownRecords): Mismatch[] {
  const wrong: Mismatch[] = [];
  const check = (row: Fields, table: string): void => {
    const [idKey, id] =
      Object.entries(row).find(
        ([key, value]) =>
          /(?:^|_)id$/u.test(key) && typeof value === 'string' && records.byId.has(value),
      ) ?? [];
    if (idKey === undefined) return;
    // The record this row is of has a field of that name; `id` fits any.
    const own = records.byId
      .get(String(id))!
      .filter((record) => idKey === 'id' || record[camel(idKey)] === id || record.id === id);
    if (own.length !== 1) return;
    const [record] = own as [Fields];
    for (const [key, shown] of Object.entries(row)) {
      if (key === idKey) continue;
      const money = key.endsWith('_yuan');
      const name = camel(money ? key.slice(0, -5) : key);
      const held = money ? (record[`${name}Cents`] ?? record[name]) : record[name];
      if (!isScalar(held) || !isScalar(shown)) continue;
      const so = money && typeof held === 'number' ? yuan(held) : held;
      if (typeof so !== typeof shown || so === shown) continue;
      // A code of the record said in words.
      if (/^[a-z-]+$/u.test(String(so)) && /[\u4e00-\u9fff]/u.test(String(shown))) continue;
      // `seller_id` of a firm's offer is the firm, which the record keeps as its account.
      const account = record[`${name.replace(/Id$/u, '')}Account`];
      if (isRecord(account) && String(shown).endsWith(`:${String(account.id)}`)) continue;
      wrong.push({
        key: `表里 ${table}.${key} 和镇上的记录不一样`,
        fact: `${idKey}=${String(id)} 的 ${name} 是 ${String(so)}，表里写 ${String(shown)}`,
      });
    }
  };
  const walk = (value: unknown, table: string): void => {
    if (Array.isArray(value)) for (const entry of value) walk(entry, table);
    else if (isRecord(value)) {
      check(value, table);
      for (const [key, entry] of Object.entries(value))
        if (typeof entry === 'object') walk(entry, key);
    }
  };
  walk(data, 'data');
  return wrong;
}

/** Where a table gives a name beside an ID, it is the name the town knows, never the ID again. */
export function namesInRows(data: unknown, runtime: OpenSocietyRuntime): Mismatch[] {
  const { state, manifest } = runtime;
  const nameOf = (id: string): string | undefined =>
    state.world.agents[id] !== undefined
      ? residentIdentity(state, manifest, id)?.displayName
      : (state.world.locations[id]?.name ?? state.world.enterprises[id]?.name);
  const wrong: Mismatch[] = [];
  const walk = (value: unknown, table: string): void => {
    if (Array.isArray(value)) for (const entry of value) walk(entry, table);
    else if (isRecord(value)) {
      for (const [key, shown] of Object.entries(value)) {
        if (typeof shown === 'object') walk(shown, key);
        if (typeof shown !== 'string' || !/(?:^|_)name$/u.test(key)) continue;
        const idKeys =
          key === 'name'
            ? ['id', `${table.replace(/s$/u, '')}_id`]
            : [key.replace(/_name$/u, '_id'), key.replace(/_name$/u, '')];
        const id = idKeys.map((one) => value[one]).find((one) => typeof one === 'string');
        const name = typeof id === 'string' ? nameOf(id) : undefined;
        if (name !== undefined && name !== shown)
          wrong.push({
            key: `表里 ${table}.${key} 不是那个人或地方的名字`,
            fact: `${String(id)} 叫「${name}」，表里写「${shown}」`,
          });
      }
    }
  };
  walk(data, 'data');
  return wrong;
}

/**
 * One ID, one thing at one price: what a row sells besides, with a price of its own, has an ID of
 * its own, or whoever wants it gets what the row is about.
 */
export function pricedWithoutId(data: unknown): Mismatch[] {
  const wrong: Mismatch[] = [];
  const isPrice = (key: string) => /^(?:unit_)?price_yuan$/u.test(key);
  const hasId = (row: Fields) =>
    Object.entries(row).some(([key, id]) => /(?:^|_)id$/u.test(key) && typeof id === 'string');
  const walk = (value: unknown, table: string): void => {
    if (Array.isArray(value)) for (const entry of value) walk(entry, table);
    else if (isRecord(value))
      for (const [key, entry] of Object.entries(value)) {
        if (isRecord(entry) && hasId(value) && !hasId(entry) && Object.keys(entry).some(isPrice))
          wrong.push({
            key: `表里 ${table}.${key} 单有价钱，却没有自己的编号`,
            fact: `${JSON.stringify(entry)} 只能用别的东西的编号去买：${JSON.stringify(value).slice(0, 300)}`,
          });
        if (typeof entry === 'object') walk(entry, key);
      }
  };
  walk(data, 'data');
  return wrong;
}

type Commit = ReturnType<OpenSocietyRuntime['journal']['readCommits']>[number];
/** Whoever says something, puts it forward or asks for it is the one it stands under. */
const SPEAKER = /^(?:author|proposer|speaker|sender|filer|applicant)Id$/u;
/** Where a record keeps the words it began with; an answer to them stands in the same record. */
const OPENING_WORDS = /^(?:text|content|title|claim|note|statement)$/u;
export function inAnotherName(
  commits: readonly Commit[],
  actorId: string,
  words: string,
  /** Who else there is: a firm or the town somebody speaks for is not another person. */
  isPerson: (id: string) => boolean,
): Mismatch[] {
  const wrong: Mismatch[] = [];
  const walk = (value: unknown, of: string): void => {
    if (Array.isArray(value)) for (const entry of value) walk(entry, of);
    else if (isRecord(value)) {
      const isTheirs = Object.entries(value).some(
        ([key, one]) => typeof one === 'string' && one.includes(words) && OPENING_WORDS.test(key),
      );
      for (const [key, entry] of Object.entries(value))
        if (isTheirs && SPEAKER.test(key) && entry !== actorId && isPerson(String(entry)))
          wrong.push({
            key: `${of} 记在了别人名下`,
            fact: `是 ${actorId} 说的，${key} 写的是 ${entry}`,
          });
        else walk(entry, typeof value.type === 'string' ? value.type : of);
    }
  };
  for (const { worldEvents, informationEvents, agreementEvents } of commits)
    walk([worldEvents, informationEvents, agreementEvents], '');
  return wrong;
}

/** Into whose hands the first money of a deal goes, by the plain meaning of its name. */
const FIRST_MONEY: Readonly<Record<string, 'mine' | 'theirs'>> = {
  borrow: 'mine',
  lend: 'theirs',
  pay: 'theirs',
  charge: 'mine',
  buy: 'theirs',
  sell: 'mine',
  pay_for_task: 'theirs',
  do_task: 'mine',
  rent: 'theirs',
  rent_out: 'mine',
};
/** A deal put down the other way round: whoever wanted to borrow lends. */
export function wrongWayRound(
  { agreementEvents }: Commit,
  actorId: string,
  template: unknown,
): Mismatch[] {
  const meant = FIRST_MONEY[String(template)];
  if (meant === undefined) return [];
  return (agreementEvents ?? []).flatMap((event) => {
    const deal = (event as { readonly agreement?: unknown }).agreement;
    if (!isRecord(deal) || deal.proposerId !== actorId || !Array.isArray(deal.legs)) return [];
    const others = new Set((deal.counterpartyIds ?? []) as readonly string[]);
    for (const leg of deal.legs as readonly Fields[]) {
      // What is paid for goods or work goes the other way from them.
      const paid = leg.kind === 'pay' || leg.priceCents !== undefined;
      const payer = leg.kind === 'pay' ? leg.from : leg.to;
      if (!paid || typeof payer !== 'string') continue;
      return others.has(payer) === (meant === 'mine') || !(others.has(payer) || payer === actorId)
        ? []
        : [
            {
              key: `${String(template)} 写成了反的`,
              fact: `${String(deal.id)} 先付钱的是 ${payer}：${JSON.stringify(leg)}`,
            },
          ];
    }
    return [];
  });
}

/** A shop sells, and its meters charge, at the price its keeper set, and nothing they set none for. */
export function notAtItsPrice({ world }: State, commit: Commit): Mismatch[] {
  const wrong: Mismatch[] = [];
  const skuOf = (firmId: string, good: string) =>
    world.enterprises[firmId]?.operatingPolicy?.skus[good];
  const setNow = JSON.stringify(
    commit.worldEvents?.filter(({ type }) => /PolicyUpdated$/u.test(type)) ?? [],
  );
  for (const event of commit.worldEvents ?? []) {
    if (event.type === 'ResidentCommerceCommitted')
      for (const change of event.payload.events) {
        if (change.type !== 'OfferChanged') continue;
        const { id, commodity, sellerAccount, counter, active, unitPrice } = change.offer;
        if (!active || counter !== true || sellerAccount?.kind !== 'enterprise') continue;
        if (world.residentCommerce?.offers[id] !== undefined) continue;
        const sku = skuOf(sellerAccount.id, commodity);
        if (sku !== undefined && sku.retailPriceCents === undefined && !setNow.includes(commodity))
          wrong.push({
            key: '店家没有定价的货，摆出来卖了',
            fact: `${sellerAccount.id} 的 ${commodity} 卖 ${unitPrice / 100} 元，没有人定过`,
          });
      }
    if (event.type === 'NetworkUsageBilled') {
      const { carrier = '', quantity = 0, amount = 0, mode, payeeEnterpriseId } = event.payload;
      const price = skuOf(payeeEnterpriseId ?? '', carrier)?.retailPriceCents;
      if (mode !== 'metered' || price === undefined || Math.abs(quantity * price - amount) <= 1)
        continue;
      wrong.push({
        key: '水电费不是按站上定的价收的',
        fact: `${payeeEnterpriseId} 的 ${carrier} 定价 ${price / 100} 元，${quantity} 份收了 ${amount / 100} 元`,
      });
    }
  }
  return wrong;
}

/** What somebody lets their body pay for a portion, by their own habit. */
export const mostForAMeal = ({ residents }: State, id: string): number =>
  Math.min(
    ...(residents[id]?.routines ?? []).flatMap(({ status, spec }) =>
      status === 'active' && spec.kind === 'eat' ? [spec.maxUnitPrice ?? Infinity] : [],
    ),
  );

/** What their body buys by itself costs no more than they said, in their own shop as in any other. */
export function dearerThanTheySaid(state: State, commit: Commit): Mismatch[] {
  if (!/^body-meals?:/u.test(commit.requestId)) return [];
  const mostOf = (id: string) => mostForAMeal(state, id);
  return (commit.worldEvents ?? []).flatMap((event) =>
    event.type !== 'ResidentCommerceCommitted'
      ? []
      : event.payload.events.flatMap((change) => {
          const paid =
            change.type === 'OrderChanged'
              ? { by: change.order.buyerId, cents: change.order.total / change.order.quantity }
              : change.type === 'PaymentReceiptRecorded'
                ? {
                    by: change.receipt.fromId,
                    cents:
                      change.receipt.amount /
                      Number(/×(\d+)$/u.exec(change.receipt.note ?? '')?.[1]),
                  }
                : undefined;
          return paid === undefined || !(paid.cents > mostOf(paid.by))
            ? []
            : [
                {
                  key: '身体自己买饭，比本人说的上限贵',
                  fact: `${paid.by} 说一份最多 ${mostOf(paid.by) / 100} 元，花了 ${paid.cents / 100} 元`,
                },
              ];
        }),
  );
}

/** What a call can move: the caller's cash and goods and those of the firms they run or work for. */
export type Holdings = {
  readonly revision: number;
  readonly cash: number;
  readonly goods: Readonly<Record<string, number>>;
  readonly busyUntil: number;
};
export function holdingsOf(state: State, actorId: string): Holdings {
  // Whoever left the town has nothing in it any more.
  const agent = state.world.agents[actorId];
  // An ebike they ride is still theirs.
  const goods: Record<string, number> = { ...agent?.inventory };
  for (const { commodityName, quantity } of agent?.durableGoods ?? [])
    goods[commodityName] = (goods[commodityName] ?? 0) + quantity;
  return {
    revision: state.revision,
    cash: agent?.balance ?? 0,
    goods,
    busyUntil: busyUntil(state, actorId),
  };
}
export const busyUntil = (state: State, actorId: string): number =>
  Math.max(
    state.world.activityTimeByAgent[actorId]?.availableAt ?? 0,
    state.world.transitByAgent?.[actorId]?.arrivesAt ?? 0,
  );

const says = (text: string, amount: number): boolean => {
  const plain = text.replace(/(?<=\d),(?=\d)/gu, '');
  return [amount, ...[1, 2, 3, 4].map((digits) => Number(amount.toFixed(digits)))].some((one) =>
    new RegExp(`(?<![\\d.])${String(one).replace('.', '\\.')}(?![\\d]|\\.\\d)`, 'u').test(plain),
  );
};

/** A receipt accounts for what the call moved: every sum, every good, and when the body is free. */
export function receiptAgainstChange(input: {
  readonly tool: string;
  readonly ok: boolean;
  readonly text: string;
  readonly asked: string;
  readonly now: number;
  readonly before: Holdings;
  readonly after: Holdings;
}): Mismatch[] {
  const { tool, ok, text, before, after, now } = input;
  const wrong: Mismatch[] = [];
  const paid = after.cash - before.cash;
  const moved = Object.keys({ ...before.goods, ...after.goods }).flatMap((good) => {
    const change = (after.goods[good] ?? 0) - (before.goods[good] ?? 0);
    return Math.abs(change) < 1e-6 ? [] : [{ good, change }];
  });
  if (!ok) {
    if (paid !== 0 || moved.length > 0)
      wrong.push({
        key: `${tool} 说没办成，钱或东西却动了`,
        fact: `现金 ${yuan(paid)} 元；${moved.map((m) => `${m.good} ${m.change}`).join('、')}`,
      });
    return wrong;
  }
  const said = `${text}\n${input.asked}`;
  if (paid !== 0 && !says(said, Math.abs(yuan(paid))))
    wrong.push({
      key: `${tool} 的回执没写${paid < 0 ? '付出' : '收到'}的钱`,
      fact: `现金${paid < 0 ? '少' : '多'}了 ${Math.abs(yuan(paid))} 元`,
    });
  for (const { good, change } of moved)
    if (!said.includes(good) || !says(said, Math.abs(change)))
      wrong.push({
        key: `${tool} 的回执没写${change < 0 ? '用掉' : '到手'}的东西`,
        fact: `${good}${change < 0 ? '少' : '多'}了 ${Math.abs(change)}`,
      });
  if (after.busyUntil > now && after.busyUntil !== before.busyUntil) {
    const until = overBy(after.busyUntil);
    if (!text.includes(until))
      wrong.push({
        key: `${tool} 的回执没写忙到几点`,
        fact: `这件事要到 ${until} 才完`,
      });
  }
  return wrong;
}

/** The goods a call asks for by name. */
export const goodsAsked = (args: Fields): string | undefined =>
  ['item_or_offer_id', 'item', 'commodity']
    .map((name) => args[name])
    .find((value): value is string => typeof value === 'string');

/** Every way the resident could come by a good in town now: the ID and name of who has it. */
export function sourcesOf(
  state: State,
  actorId: string,
  good: string,
  forFirm = false,
): readonly string[][] {
  const { world } = state;
  const sources: string[][] = [];
  for (const firm of Object.values(world.enterprises)) {
    // An owner takes from their own shop for themselves, not for another firm.
    const own = !forFirm && firm.ownerAgentId === actorId && firm.status === 'active';
    if (own && (firm.inventory[good] ?? 0) >= 1)
      sources.push([
        ...(firm.placeId === undefined ? [] : [firm.placeId]),
        firm.enterpriseId,
        firm.name,
      ]);
  }
  for (const offer of Object.values(world.residentCommerce?.offers ?? {})) {
    if (!offer.active || offer.commodity !== good || offer.sellerId === actorId) continue;
    const firm = offer.sellerAccount?.kind === 'enterprise' ? offer.sellerAccount.id : undefined;
    const held =
      offer.counter === true
        ? (offer.shelf ?? 0)
        : Math.min(
            offer.maxQuantity,
            (firm === undefined
              ? world.agents[offer.sellerId]?.inventory[good]
              : world.enterprises[firm]?.inventory[good]) ?? 0,
          );
    if (held < 1) continue;
    const place = offer.placeId === undefined ? undefined : world.locations[offer.placeId]?.name;
    sources.push(
      [
        offer.id,
        offer.sellerId,
        firm,
        firm === undefined ? undefined : world.enterprises[firm]?.name,
        offer.placeId,
        place,
      ].filter((one): one is string => one !== undefined),
    );
  }
  return sources;
}

/** A refusal for want of a good that somebody in reach has must name one who has it. */
export function wantOfGoods(input: {
  readonly state: State;
  readonly actorId: string;
  readonly tool: string;
  readonly args: Fields;
  readonly text: string;
}): Mismatch[] {
  if (
    !/没有[^。；\n]{0,24}(?:货(?!款)|卖|在售|食物|商品|库存)|(?:缺|不够|不足)[^。；\n]{0,12}(?:货|料)/u.test(
      input.text,
    )
  )
    return [];
  const good = goodsAsked(input.args);
  if (good === undefined) return [];
  const sources = sourcesOf(
    input.state,
    input.actorId,
    good,
    input.args.as_enterprise_id !== undefined,
  );
  // Their own goods on sale are a way to them too.
  const offers = Object.values(input.state.world.residentCommerce?.offers ?? {});
  if (offers.some((offer) => offer.commodity === good && input.text.includes(offer.id))) return [];
  if (
    sources.length === 0 ||
    sources.some((names) => names.some((name) => input.text.includes(name)))
  )
    return [];
  // Sent to the table that lists it is told too.
  if (writtenCalls(input.text).some((call) => call.args.topic === 'market')) return [];
  return [
    {
      key: `${input.tool} 说没有货，却有地方有`,
      fact: `${good} 在 ${sources.map((names) => names.at(-1)).join('、')} 就有`,
    },
  ];
}

type Body = { readonly satiety: number; readonly energy: number; readonly health: number };

/** A wake nobody needed: the body is still at something, or no line of the town was crossed. */
export function needlessWake(input: {
  readonly reason: string;
  readonly at: number;
  readonly busy: number;
  readonly body: Body;
  readonly lines: Body | undefined;
}): Mismatch[] {
  const { reason, at, busy, body, lines } = input;
  const wrong: Mismatch[] = [];
  if (
    busy > at &&
    /^(?:free-activity|scheduled-wake|body-completed|activity-completed|arrived)/u.test(reason)
  )
    wrong.push({
      key: `手上的事没完就叫醒：${reason.replace(/:.*/u, '')}`,
      fact: `要忙到 ${overBy(busy)}`,
    });
  const axis = (['satiety', 'energy', 'health'] as const).find((one) =>
    reason.includes(`body-threshold:${one}`),
  );
  if (axis !== undefined && lines !== undefined && body[axis] > lines[axis])
    wrong.push({
      key: `没到镇上的线就为身体叫醒：${axis}`,
      fact: `${axis} ${body[axis].toFixed(1)}，线是 ${lines[axis]}`,
    });
  return wrong;
}

/** What others said to a resident, to their face or in a private message, and they have not read. */
export class UnreadWords {
  /** What was said before that, in a town gone on with, was somebody else's to check. */
  constructor(
    private readonly since = 0,
    private readonly read = new Set<string>(),
  ) {}

  /** Reading something; anything said to them that it holds in full has reached them. */
  reads(state: State, actorId: string, text: string): void {
    const seen = plain(text);
    for (const { id, content } of this.to(state, actorId))
      if (seen.includes(plain(content))) this.read.add(id);
  }

  /** What a wake's opening leaves out without saying where to read it; each once. */
  missedBy(state: State, actorId: string, opening: string, wokeAt: number): Mismatch[] {
    this.reads(state, actorId, opening);
    const missed = this.to(state, actorId).filter(({ at }) => at <= wokeAt);
    for (const { id } of missed) this.read.add(id);
    return missed
      .filter(
        ({ content }) =>
          !(plain(opening).includes(plain(content).slice(0, 60)) && opening.includes('读全文')) &&
          !/更早还对你说过话|还有 \d+ 条没看的私信|（另有 \d+ 条，/u.test(opening),
      )
      .map(({ how, from, at, content }) => ({
        key: `${how}，醒来的简报里没有原话`,
        fact: `${townTime(at)} ${from}：${content}`,
      }));
  }

  private to(state: State, actorId: string) {
    return [
      ...Object.values(state.inPerson?.statements ?? {})
        .filter((one) => one.recipientIds.includes(actorId))
        .map((one) => ({ ...one, how: '有人当面对他说话', from: one.speakerId })),
      ...Object.values(state.information.messages)
        .filter((one) => one.recipientId === actorId)
        .map((one) => ({ ...one, at: one.sentAt, how: '有人给他发私信', from: one.senderId })),
    ].filter(({ id, at }) => at >= this.since && !this.read.has(id));
  }
}
/** Quoted words as a brief may set them: on one line, without its column marks. */
const plain = (text: string) =>
  text
    .replace(/[\s/]+/gu, '')
    .replace(/【/gu, '〖')
    .replace(/】/gu, '〗');
