/**
 * Which good a resident means by the name in a call. Every tool gets its goods from here, before it
 * runs: nothing further in reads a name again.
 *
 * A name is looked for where the act takes its goods from: the seller's hands for a sale, what is
 * on offer for a purchase. One good of that name there is the one; several are laid out to choose
 * from. An act that needs the goods now, with none there, is told so and asked nothing. A name
 * nothing answers to goes on as typed, and the tool says what it finds.
 */
import { enterpriseMayOperate } from '@aivilization/enterprise';
import { industryStateOf, isTownsOwnGood } from '@aivilization/world';
import { foodWithinReach, goodsOfTheHome, whereItWent } from '../household/homeTable';
import { labelOfGood } from '../industry/goodNames';
import { madeGoodFacts } from '../industry/ownRecipes';
import { goodByAnotherName } from './goodsCover';
import { liveOfferAvailable, type ToolContext } from './executors/shared';
import {
  aiErr,
  centsToYuan,
  dayLengthOfState,
  formatTownTime,
  placeNameOf,
  residentNameOf,
  resolveEnterprise,
  resolvePlace,
  resolveResident,
  type AiToolErr,
} from './selfHeal';
import type { ToolArgs, TownToolName } from './toolContract';

type Args = Readonly<Record<string, unknown>>;
/** What lies somewhere: a good and what is to be said of it there. */
type Shelf = ReadonlyMap<string, string>;
/** Where to look, the nearest first; whether part of a name will do; whether it is needed now. */
type Search = {
  readonly shelves: readonly Shelf[];
  readonly part?: true;
  readonly now?: true;
  /** Any of those called the same will do: the first. */
  readonly any?: true;
};

/** The arguments that name goods: alone, in a list, or as the `commodity` of each row of one. */
const GOODS_ARGUMENTS = [
  'commodity',
  'item',
  'item_or_offer_id',
  'collateral',
  'bundle_items',
  'materials',
  'skus',
  'remove_skus',
] as const;

const amount = (units: number) => `${Math.round(units * 100) / 100} 份`;
const stockOf = (where: string, inventory: Readonly<Record<string, number>>): Shelf =>
  new Map(
    Object.entries(inventory)
      .filter(([, units]) => units > 0)
      .map(([good, units]) => [good, `${where} ${amount(units)}`]),
  );

type Firm = ToolContext['state']['world']['enterprises'][string];
/** All a firm has: in its store, on its counter, and what it means to keep. */
function firmShelf({ state }: ToolContext, firm: Firm): Shelf {
  const offers = Object.values(state.world.residentCommerce?.offers ?? {}).filter(
    (one) => one.active && one.sellerAccount?.id === firm.enterpriseId,
  );
  return new Map([
    ...Object.keys(firm.operatingPolicy?.skus ?? {}).map((good) => [good, '店里定了要卖'] as const),
    ...offers.map((one) => [one.commodity, `「${firm.name}」在卖`] as const),
    ...stockOf(`「${firm.name}」有`, firm.inventory),
  ]);
}

/** What somebody can hand over: from the firm named, or their own hands and then their firms. */
function holdingsOf(context: ToolContext, personId: string, firmRef: unknown): readonly Shelf[] {
  const { world } = context.state;
  if (typeof firmRef === 'string') {
    const firm = resolveEnterprise(context.state, firmRef);
    return firm.ok ? [firmShelf(context, world.enterprises[firm.id]!)] : [];
  }
  return [
    stockOf(
      personId === context.actorId ? '你手里' : '对方手里',
      world.agents[personId]?.inventory ?? {},
    ),
    new Map(
      Object.values(world.enterprises)
        .filter((firm) => enterpriseMayOperate(firm, personId, 'trade'))
        .flatMap((firm) => [...firmShelf(context, firm)]),
    ),
  ];
}

/** What is on sale: where they ask, else where they stand and then anywhere. */
function onSale(context: ToolContext, placeRef: unknown): readonly Shelf[] {
  const { state } = context;
  const place = typeof placeRef === 'string' ? resolvePlace(state, placeRef) : undefined;
  const at = (here: string | null | undefined): Shelf =>
    new Map(
      Object.values(state.world.residentCommerce?.offers ?? {})
        .filter((one) => here === undefined || one.placeId === here)
        .filter((one) => liveOfferAvailable(state, one) > 0)
        .sort((a, b) => b.unitPrice - a.unitPrice || a.id.localeCompare(b.id, 'en'))
        .map((one) => [
          one.commodity,
          `${placeNameOf(state, one.placeId)} ${centsToYuan(one.unitPrice)} 元/份`,
        ]),
    );
  if (place !== undefined) return place.ok ? [at(place.id)] : [];
  return [at(state.world.agents[context.actorId]?.locationId), at(undefined)];
}

/** What somebody can eat or use where they are: the most of it first, whoever's it is. */
const withinReach = (context: ToolContext): Shelf =>
  new Map([
    ...[...foodWithinReach(context, context.actorId)]
      .sort((a, b) => b.quantity - a.quantity)
      .map(({ commodity, quantity }) => [commodity, `这里有 ${amount(quantity)}`] as const),
    ...stockOf('你手里', context.state.world.agents[context.actorId]?.inventory ?? {}),
  ]);
/** What the family has at the home somebody is in. */
const atHome = (context: ToolContext): Shelf =>
  new Map(
    goodsOfTheHome(context, context.actorId).map(({ commodity, quantity }) => [
      commodity,
      `家里有 ${amount(quantity)}`,
    ]),
  );

function whereToLook(context: ToolContext, name: TownToolName, args: Args): Search | undefined {
  const mine = (firmRef?: unknown): Search => ({
    shelves: holdingsOf(context, context.actorId, firmRef),
  });
  switch (name) {
    case 'eat_or_use':
      // Two dishes of one name are as good as each other to whoever is hungry.
      return { shelves: [withinReach(context)], part: true, now: true, any: true };
    case 'transfer_pay':
      return { shelves: mine().shelves.slice(0, 1), now: true };
    case 'manage_habit':
      return args['kind'] === 'buy'
        ? { shelves: onSale(context, undefined), part: true }
        : { shelves: mine().shelves.slice(0, 1) };
    case 'market_buy':
      return args['online'] === true
        ? undefined
        : { shelves: onSale(context, args['place_id']), part: true };
    case 'market_sell':
      return { ...mine(args['as_enterprise_id']), now: true };
    case 'port_trade':
      return args['action'] === 'export'
        ? { ...mine(args['as_enterprise_id']), now: true }
        : undefined;
    case 'cook_or_craft':
      return args['firm_id'] === undefined
        ? { shelves: [...mine().shelves.slice(0, 1), atHome(context)], now: true }
        : { ...mine(args['firm_id']), now: true };
    case 'set_shop_policy': {
      if (args['firm_id'] !== undefined) return mine(args['firm_id']);
      return { shelves: mine().shelves.slice(1) };
    }
    case 'propose_agreement': {
      const { template, to_person: to } = args as ToolArgs<'propose_agreement'>;
      // A loan is pledged for by whoever borrows; goods are handed over by whoever sells them.
      const theirs = template === 'lend' || template === 'buy';
      if (!theirs || to === undefined) return mine(args['as_enterprise_id']);
      const firm = resolveEnterprise(context.state, to);
      const other = resolveResident(context.state, to, { manifest: context.manifest });
      const ownerId = firm.ok ? context.state.world.enterprises[firm.id]?.ownerAgentId : undefined;
      return other.ok
        ? { shelves: holdingsOf(context, other.id, undefined) }
        : ownerId === undefined
          ? undefined
          : { shelves: holdingsOf(context, String(ownerId), to) };
    }
    default:
      return undefined;
  }
}

/** The good meant, or the goods it may be: none, when what is needed now is not there. */
function goodMeant(context: ToolContext, typed: string, { shelves, part, now, any }: Search) {
  const { world } = context.state;
  const { goods } = industryStateOf(world);
  if (goods[typed] !== undefined || shelves.some((shelf) => shelf.has(typed))) return typed;
  const called = (fits: (label: string) => boolean) => {
    for (const shelf of shelves) {
      const found = [...shelf].filter(([good]) => fits(labelOfGood(world, good)));
      if (found.length > 0) return found;
    }
    return [];
  };
  let found = called((label) => label === typed);
  if (found.length === 0 && !isTownsOwnGood(world, typed)) {
    if (part === true && world.residentCommerce?.offers[typed] === undefined)
      found = called((label) => label.includes(typed));
    // Nobody here has it, but the town knows what is called so.
    if (found.length === 0 && (part !== true || now === true)) {
      found = Object.keys(goods)
        .filter((good) => goods[good]!.label === typed)
        .map((good) => [good, '眼下手里没有']);
      if (now === true && found.length > 0) return [];
    }
  }
  const names = new Set(found.map(([good]) => labelOfGood(world, good)));
  return found.length === 0
    ? typed
    : found.length === 1 || (any === true && names.size === 1)
      ? found[0]![0]
      : found;
}

/** What became of it, where they had it until lately. */
export const goneText = (context: ToolContext, typed: string): string => {
  const { state, actorId, manifest } = context;
  const went = whereItWent(
    state,
    actorId,
    typed,
    (id) => residentNameOf(state, id, manifest),
    (at) => formatTownTime(at, context.policies.calendar?.dayLengthMs ?? dayLengthOfState(state)),
  );
  return went === undefined ? '' : `${went}。`;
};
const noneOfIt = (context: ToolContext, typed: string): AiToolErr =>
  aiErr(
    'none-in-hand',
    `「${typed}」你这里一份都没有；没有办。${goneText(context, typed)}`,
    `哪里有卖见 query_table(topic="market", filter="${typed}")；会做的可以用 cook_or_craft 做。`,
  );

const whichGood = (
  context: ToolContext,
  typed: string,
  found: readonly (readonly [string, string])[],
): AiToolErr =>
  aiErr(
    'which-good',
    `「${typed}」有 ${found.length} 种，不知道你说的是哪一种；没有办。`,
    '从下方 candidates 选一个，把 id 原样填进来重试。',
    {
      candidates: found.slice(0, 8).map(([good, where]) => {
        const { madeOf, satietyPerUnit } = madeGoodFacts(
          context.state.world,
          context.policies,
          good,
        );
        return {
          id: good,
          name: labelOfGood(context.state.world, good),
          kind: 'good',
          detail:
            madeOf === undefined ? where : `${where} · 用料 ${madeOf} · 每份饱腹 ${satietyPerUnit}`,
        };
      }),
    },
  );

/** The arguments of a call with every good in them the one it means. */
export function withGoodsMeant(
  context: ToolContext,
  name: TownToolName,
  args: Args,
): { readonly ok: true; readonly args: Args } | { readonly ok: false; readonly err: AiToolErr } {
  const given = GOODS_ARGUMENTS.filter((key) => args[key] !== undefined);
  const search = given.length === 0 ? undefined : whereToLook(context, name, args);
  if (search === undefined) return { ok: true, args };
  let err: AiToolErr | undefined;
  const meant = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(meant);
    if (typeof value === 'object' && value !== null && 'commodity' in value)
      return { ...value, commodity: meant(value.commodity) };
    if (typeof value !== 'string') return value;
    const found = goodMeant(context, value, search);
    if (typeof found === 'string') {
      // Material by a name no good has: what it is here, before anything is tried.
      const kind = name === 'cook_or_craft' ? goodByAnotherName(context, found) : undefined;
      if (kind !== undefined)
        err ??= aiErr('unknown-commodity', `${kind}。没有动手做。`, '换成类名再试。');
      return found;
    }
    err ??= found.length === 0 ? noneOfIt(context, value) : whichGood(context, value, found);
    return value;
  };
  const read = { ...args, ...Object.fromEntries(given.map((key) => [key, meant(args[key])])) };
  return err === undefined ? { ok: true, args: read } : { ok: false, err };
}
