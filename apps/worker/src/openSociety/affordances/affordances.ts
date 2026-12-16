/**
 * `affordance-menu-v1` (gen2): places, a resident's own situation and the city apps announce a few
 * action handles, each with its current price in 元; `do(handle)` carries out one.
 *
 * A handle names the action itself (the seller's counter for this good, eating this food here)
 * and does not change when its price, shelf or revision changes: what it does is the same. The
 * engine remembers the terms the resident last saw for a handle: a price no worse than those
 * terms runs; a higher price for a buyer, or a lower price for a seller, is refused with the new
 * price and current line (the same handle), and an explicit `maxPrice` is a ceiling for a buyer.
 * A quantity the current stock cannot cover is refused saying how much is available. Mechanical
 * revisions never reach the model. Menus are read models: they write no fact, are listed in
 * physical order (newest counter first, the same rule as what is seen nearby) and never ranked or
 * recommended. Providers are one per domain; a new kind of place or app adds a provider, not a
 * tool.
 */
import { createHash } from 'node:crypto';
import { isAgentOnOutwork, type WorldCommandPolicies } from '@aivilization/world';
import { ToolRefusal } from '../arguments';
import { digest } from '../jsonCommitments';
import { OPEN_SOCIETY_TOOLS_BY_NAME } from '../catalog';
import { capacityRefusal, legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { residentIdentity } from '../residentIdentity';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { readCents, readQuantity, yuanText } from '../units/humanUnits';

/** Terms the resident last saw on a menu line for one handle (kept by the runtime's menu view). */
export type SeenTerms = {
  readonly unitPriceCents?: number;
  readonly availableQuantity?: number;
};

/**
 * Who a price is good for: a buyer pays (a higher price is worse), a seller receives (a lower
 * price is worse), `none` is informational (moving to a counter, confirming a fixed order).
 */
export type PriceSide = 'pay' | 'receive' | 'none';

export type Affordance = {
  /** What the action is, stable across price changes. */
  readonly identity: unknown;
  /** The terms now; a change of these is a change of handle. */
  readonly snapshot: unknown;
  readonly label: string;
  /** The unit price now, cents, for a priced action. */
  readonly unitPriceCents?: number;
  /** Whether the resident pays (buyer) or receives (seller) the price; default `pay`. */
  readonly priceSide?: PriceSide;
  /** How many units the current stock/limit can actually supply for `quantity` now. */
  readonly availableQuantity?: number;
  /** What `do` also needs: a quantity (default 1) or an amount in 元. */
  readonly needs?: 'quantity' | 'amount';
  /**
   * What else the line asks for: `to`, the other person of an agreement it starts; `when`, a time
   * or hours ("第 3 天 18:00", "08:00-16:00"). Missing, `do` is refused with the line.
   */
  readonly asks?: readonly ('to' | 'when' | 'text')[];
  /** The capability call it makes, given `do`'s quantity or amount and a fresh record id. */
  readonly call: (input: {
    readonly quantity: number;
    readonly amountCents: number;
    readonly newId: string;
    readonly to?: string;
    readonly when?: string;
    /** The words the line asks for (a notice's text). */
    readonly text?: string;
  }) => { readonly name: string; readonly arguments: Readonly<Record<string, unknown>> };
};

export type AffordanceContext = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
};

/** One domain's offer of actions to a resident where they are, or in one app. */
export type AffordanceProvider = {
  readonly id: string;
  /** The place menu: what this domain lets the resident do here and now. */
  readonly here?: (context: AffordanceContext) => readonly Affordance[];
  /** The apps this provider serves, and their menus (remote actions only). */
  readonly apps?: Readonly<Record<string, (context: AffordanceContext) => readonly Affordance[]>>;
};

const short = (value: unknown, length: number) =>
  BigInt(`0x${createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 12)}`)
    .toString(36)
    .padStart(length, '0')
    .slice(-length);

/**
 * `h` + 4 characters of identity + 2 more of the same identity (a stable seven-character handle),
 * derived from the action, never from price, shelf or revision, so a handle stays put while only
 * its terms change.
 */
export function handleOf(affordance: Pick<Affordance, 'identity' | 'snapshot'>): string {
  return `h${short(affordance.identity, 4)}${short(affordance.identity, 2)}`;
}
const identityPart = (handle: string) => handle.slice(1, 5);

export const nameOf = (context: AffordanceContext, id: string) =>
  residentIdentity(context.state, context.manifest, id)?.displayName ?? id;

export type Menu = {
  readonly lines: readonly string[];
  readonly total: number;
};

/** The resident's menu here (or one app's), capped at `maxItems`, with the handles. */
export function menuOf(
  providers: readonly AffordanceProvider[],
  context: AffordanceContext,
  app?: string,
): readonly (Affordance & { readonly handle: string })[] {
  // outwork: while away from town on migrant work, no in-town place or town-app actions are
  // offered; only outwork actions (early return, plus v1 remittance in old towns) appear in 外地.
  const travelling = context.state.world.transitByAgent?.[context.actorId] !== undefined;
  const activeProviders = isAgentOnOutwork(context.state.world, context.actorId)
    ? app === '外地'
      ? providers.filter((provider) => provider.id === 'outwork')
      : []
    : // A resident on the road is not at the place they left: its counters and people are not
      // here now, and such handles would be refused as not-at-place. Apps remain reachable.
      app === undefined && travelling
      ? []
      : providers;
  const all = activeProviders.flatMap((provider) =>
    app === undefined ? (provider.here?.(context) ?? []) : (provider.apps?.[app]?.(context) ?? []),
  );
  // A line the world would refuse this resident for want of capacity (a minor's contracts, posts,
  // counters) is not offered: a menu lists what one can do (round 2: listed posts that were full
  // were asked after again and again).
  const appointed = context.manifest.townDefinition?.gen2?.governance !== undefined;
  return all
    .filter((affordance) => !(appointed && isBallotAffordance(context, affordance)))
    .filter((affordance) => offeredTo(context, affordance))
    .map((affordance) => ({ ...affordance, handle: handleOf(affordance) }));
}

/**
 * town-voice-v1: the town has one voice (an election each term, and a petition of households to
 * remove an official or take back a decision). Other ballot lines (a proposal to pay, an objection,
 * counting or carrying out by hand) are not offered: the lines that belong to the voice are
 * identified by their own identity, and counting and carrying out are done by the town itself.
 */
const BALLOT_CAPABILITIES: ReadonlySet<string> = new Set([
  'governance.propose',
  'governance.close',
  'governance.execute',
  'governance.object',
  'governance.withdraw',
]);
const VOICE_LINES: ReadonlySet<string> = new Set(['propose-remove', 'propose-overturn']);
function isBallotAffordance(context: AffordanceContext, affordance: Affordance): boolean {
  const kind: unknown = Array.isArray(affordance.identity) ? affordance.identity[0] : undefined;
  if (typeof kind === 'string' && VOICE_LINES.has(kind)) return false;
  try {
    return BALLOT_CAPABILITIES.has(
      affordance.call({
        quantity: 1,
        amountCents: 100,
        newId: 'ballot-probe',
        to: context.actorId,
        when: '第 2 天 12:00',
        text: 'probe',
      }).name,
    );
  } catch {
    return false;
  }
}

function offeredTo(context: AffordanceContext, affordance: Affordance): boolean {
  if (legalCapacityOf(context.state, context.actorId) === 'full') return true;
  let name: string;
  try {
    name = affordance.call({
      quantity: 1,
      amountCents: 100,
      newId: 'capacity-probe',
      to: context.actorId,
      when: '第 2 天 12:00',
      text: 'probe',
    }).name;
  } catch {
    return false;
  }
  const definition = OPEN_SOCIETY_TOOLS_BY_NAME.get(name);
  return (
    capacityRefusal(context.state, context.actorId, name, definition?.mutates ?? true) === undefined
  );
}

/**
 * The shortest argument sample and unit a menu line asks for, derived from the same `needs`/
 * `asks` metadata the executor checks: quantity in 份/小时/天/公斤, amounts in 元, people, times
 * and words. One line therefore shows how to call it without guessing field names or units.
 */
export function menuArgumentHint(item: Pick<Affordance, 'label' | 'needs' | 'asks'>): string {
  const parts: string[] = [];
  if (item.needs === 'quantity') {
    if (/百分数|百分比|税率|利率|%/u.test(item.label)) parts.push('quantity=8（百分数）');
    else {
      // A label can mention both travel hours and how many days to stay; the stay-days wording wins.
      const unit = /天数|按天|几天/u.test(item.label)
        ? '天'
        : /小时|钟头/u.test(item.label)
          ? '小时'
          : /公斤/u.test(item.label)
            ? '公斤'
            : /斤/u.test(item.label)
              ? '斤'
              : /平方米|㎡/u.test(item.label)
                ? '㎡'
                : '份';
      parts.push(`quantity=1 ${unit}`);
    }
  }
  if (item.needs === 'amount') parts.push('amount=10 元');
  for (const ask of item.asks ?? []) {
    if (ask === 'to')
      parts.push(/两人的 ID|用逗号隔开/u.test(item.label) ? 'to=ID1,ID2' : 'to=对方ID');
    else if (ask === 'when')
      parts.push(
        /排班|上班钟点|到点|干到|值班/u.test(item.label) ? 'when=08:00-16:00' : 'when=3 天后',
      );
    else if (ask === 'text') parts.push('text=一句话');
  }
  return parts.length === 0 ? '' : `（例 ${parts.join('；')}）`;
}

/** One complete menu line: its handle, label and automatic shortest argument example/unit. */
export function menuLineText(item: Affordance & { readonly handle: string }): string {
  return `[${item.handle}] ${item.label}${menuArgumentHint(item)}`;
}

export function menuLines(
  items: readonly (Affordance & { readonly handle: string })[],
  maxItems: number,
): Menu {
  const shown = items.slice(0, maxItems);
  const lines = shown.map((item) => menuLineText(item));
  if (items.length > maxItems)
    lines.push(
      `另有 ${items.length - maxItems} 项：look 带 more=true 看第一页，再按 nextCursor 翻页`,
    );
  return { lines, total: items.length };
}

/**
 * The call `do(handle)` makes, decided on the current state and the terms the resident last saw.
 * A buyer's price no higher than seen (or an explicit maxPrice covering it) and a seller's price
 * no lower than seen run; the opposite is refused with the new price and current line. A quantity
 * above what the stock covers is refused with the available amount. Mechanical revisions run.
 */
export function resolveHandle(input: {
  readonly items: readonly (Affordance & { readonly handle: string })[];
  readonly handle: string;
  readonly quantity?: unknown;
  readonly amount?: unknown;
  readonly maxPrice?: unknown;
  readonly to?: unknown;
  readonly when?: unknown;
  readonly text?: unknown;
  readonly requestId: string;
  readonly actorId: string;
  /**
   * Terms last shown to this resident, by handle. Supplied by the live runtime (which records
   * every menu view); undefined when a caller has no menu view to compare against.
   */
  readonly seenTerms?: ReadonlyMap<string, SeenTerms>;
}): {
  readonly call: { readonly name: string; readonly arguments: Readonly<Record<string, unknown>> };
  readonly label: string;
  readonly handle: string;
  readonly priceChanged?: { readonly fromCents?: number; readonly toCents: number };
} {
  const handle = input.handle.trim().replace(/^\[|\]$/gu, '');
  const maxCents = input.maxPrice === undefined ? undefined : readCents(input.maxPrice);
  if (input.maxPrice !== undefined && maxCents === undefined)
    throw new ToolRefusal('max-price-in-yuan', { example: '15 元' });
  let item = input.items.find((candidate) => candidate.handle === handle);
  let priceChanged: { fromCents?: number; toCents: number } | undefined;
  if (item === undefined) {
    const same = input.items.find(
      (candidate) => identityPart(candidate.handle) === identityPart(handle),
    );
    if (same === undefined)
      throw new ToolRefusal('handle-not-here', {
        note: '这件事现在不在你的菜单里了：可能卖空了、关门了、已经做完了、你换了地方，或你此刻正忙。请看下面此刻能做的事，直接换一个句柄，不必先 look。',
      });
    item = same;
  }
  if (item.unitPriceCents !== undefined) {
    const side = item.priceSide ?? 'pay';
    const line = menuLineText(item);
    if (side !== 'none') {
      const seenPrice =
        input.seenTerms?.get(item.handle)?.unitPriceCents ??
        input.seenTerms?.get(handle)?.unitPriceCents;
      if (side === 'pay' && maxCents !== undefined && item.unitPriceCents > maxCents)
        throw new ToolRefusal('price-above-your-limit', {
          handle: item.handle,
          now: line,
          maxPrice: yuanText(maxCents),
          currentPrice: yuanText(item.unitPriceCents),
          next: `现价 ${yuanText(item.unitPriceCents)} 高于你给的 maxPrice ${yuanText(maxCents)}；不接受就换别的，接受就把 maxPrice 提到不低于现价。`,
        });
      const ceilingCovers =
        side === 'pay' && maxCents !== undefined && item.unitPriceCents <= maxCents;
      if (input.seenTerms !== undefined && seenPrice === undefined && !ceilingCovers)
        throw new ToolRefusal('terms-not-seen', {
          handle: item.handle,
          now: line,
          currentPrice: yuanText(item.unitPriceCents),
          next: '你还没看过这一项现在的价格：先 look 看当前菜单（或看醒来菜单），再决定 do 不 do。',
        });
      if (seenPrice !== undefined) {
        if (side === 'pay' && item.unitPriceCents > seenPrice && !ceilingCovers)
          throw new ToolRefusal('terms-changed', {
            handle: item.handle,
            now: line,
            previousPrice: yuanText(seenPrice),
            currentPrice: yuanText(item.unitPriceCents),
            next: `价格涨了：你看菜单时每份 ${yuanText(seenPrice)}，现在每份 ${yuanText(item.unitPriceCents)}。按现价成交就给 maxPrice（如 "${yuanText(item.unitPriceCents)}"）再 do，或再 do 同一句柄看新价；不接受就换别的。`,
          });
        if (side === 'receive' && item.unitPriceCents < seenPrice)
          throw new ToolRefusal('terms-changed', {
            handle: item.handle,
            now: line,
            previousPrice: yuanText(seenPrice),
            currentPrice: yuanText(item.unitPriceCents),
            next: `收购/成交价降了：你看菜单时 ${yuanText(seenPrice)}，现在 ${yuanText(item.unitPriceCents)}。按现价成交就再 do 同一句柄（看到这句新价后）；不接受就换别的。`,
          });
      }
      if (seenPrice !== undefined && item.unitPriceCents !== seenPrice)
        priceChanged = { fromCents: seenPrice, toCents: item.unitPriceCents };
    }
  }
  const quantityInput =
    input.quantity === undefined && item.needs !== 'amount' ? input.amount : input.quantity;
  const quantity = quantityInput === undefined ? 1 : readQuantity(quantityInput);
  if (quantity === undefined)
    throw new ToolRefusal('quantity-unreadable', {
      got: input.quantity,
      line: `[${item.handle}] ${item.label}`,
      next: 'quantity 写正数（如 2 或 1.5），不是文字或时间；不写数量就是 1。',
    });
  // 金额写到别的字段是常见写法：带“元/块/¥”的数量或一段纯数字的文字，在本行要 amount 时也认；
  // 本行同时用 quantity 且它没有货币单位时不猜（那真是歧义），只把该填 amount 说清楚。
  const usesQuantity = /quantity\s*[=：]/u.test(item.label);
  const currencyIn = (value: unknown) =>
    typeof value === 'string' && /[¥￥]|元|块|yuan|CNY/iu.test(value)
      ? readCents(value)
      : undefined;
  const fallbackAmount =
    item.needs === 'amount'
      ? (currencyIn(input.quantity) ??
        currencyIn(input.text) ??
        (!usesQuantity ? readCents(input.quantity) : undefined) ??
        (item.asks?.includes('text') === true ? undefined : readCents(input.text)))
      : undefined;
  const amountCents =
    item.needs === 'amount' ? (readCents(input.amount) ?? fallbackAmount ?? 0) : 0;
  const to = typeof input.to === 'string' && input.to.trim() !== '' ? input.to.trim() : undefined;
  const when =
    typeof input.when === 'string' && input.when.trim() !== '' ? input.when.trim() : undefined;
  const text =
    typeof input.text === 'string' && input.text.trim() !== '' ? input.text.trim() : undefined;
  // All missing arguments at once, each with the same shortest sample and unit the menu line
  // carries; a single missing amount keeps its stable `amount-in-yuan-required` refusal.
  const missing: string[] = [];
  const examples: Record<string, string> = {};
  if (item.needs === 'amount' && amountCents === 0) {
    missing.push('amount');
    examples.amount = '500 元';
  }
  const asks: readonly ('to' | 'when' | 'text')[] = item.asks ?? [];
  for (const field of asks) {
    const value = field === 'to' ? to : field === 'when' ? when : text;
    if (value !== undefined) continue;
    missing.push(field);
    examples[field] =
      field === 'to'
        ? '对方ID'
        : field === 'when'
          ? /排班|上班钟点|到点|干到|值班/u.test(item.label)
            ? '08:00-16:00'
            : '3 天后'
          : '一句话';
  }
  if (missing.length > 0) {
    const line = menuLineText(item);
    const next = `这一行还缺：${missing.join('、')}；按示例一次补齐再 do：${missing
      .map((field) => `${field}="${examples[field]}"`)
      .join('，')}`;
    if (missing.length === 1 && missing[0] === 'amount')
      throw new ToolRefusal('amount-in-yuan-required', {
        example: examples.amount,
        line,
        got: { amount: input.amount, quantity: input.quantity, text: input.text },
        missing,
        examples,
        next: `${next}（quantity 是数量，不是钱）。`,
      });
    if (missing.length === 1) {
      const field = missing[0]!;
      throw new ToolRefusal(`${field}-required`, {
        line,
        missing,
        examples,
        next,
      });
    }
    throw new ToolRefusal('missing-arguments', { line, missing, examples, next });
  }
  if (item.availableQuantity !== undefined && quantity > item.availableQuantity + 1e-9)
    throw new ToolRefusal('quantity-not-enough', {
      handle: item.handle,
      now: menuLineText(item),
      requested: quantity,
      available: item.availableQuantity,
      next: `你要 ${quantity} 份，现在只够 ${item.availableQuantity} 份；把 quantity 改成 ${item.availableQuantity} 或更少，或换别的。`,
    });
  return {
    call: item.call({
      quantity,
      amountCents,
      ...(to === undefined ? {} : { to }),
      ...(when === undefined ? {} : { when }),
      ...(text === undefined ? {} : { text }),
      // A record the call creates gets a mechanical id derived from this request.
      newId: `do-${digest([input.actorId, input.requestId]).slice(0, 16)}`,
    }),
    label: item.label,
    handle: item.handle,
    ...(priceChanged === undefined ? {} : { priceChanged }),
  };
}
