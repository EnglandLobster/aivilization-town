/**
 * What people call the goods made in town. A made good is held under its label and a mark of what
 * it really is (`蔬菜粥#0a8a1ab8`), so stock alone says what everybody has; people say 蔬菜粥. This is
 * the one place where the mark is taken off for them. `aiNative/goodsMeant.ts` reads it back.
 */
import { enterpriseMayOperate } from '@aivilization/enterprise';
import {
  industryStateOf,
  isTownsOwnGood,
  type MadeGood,
  type WorldProjection,
} from '@aivilization/world';

type MadeGoods = Readonly<Record<string, MadeGood>>;

export const labelOfGood = (world: WorldProjection, good: string): string =>
  industryStateOf(world).goods[good]?.label ?? good;

const patterns = new WeakMap<MadeGoods, RegExp>();
/** Finds every made good named in a text, the longest name first. */
function namesIn(goods: MadeGoods): RegExp {
  const known = patterns.get(goods);
  if (known !== undefined) return known;
  const names = Object.keys(goods)
    .sort((a, b) => b.length - a.length || a.localeCompare(b, 'en'))
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'));
  const pattern = new RegExp(names.join('|'), 'gu');
  patterns.set(goods, pattern);
  return pattern;
}

function eachText(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === 'string') return value.includes('#') ? change(value) : value;
  if (Array.isArray(value)) return value.map((one) => eachText(one, change));
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, one]) => [
      key.includes('#') ? change(key) : key,
      eachText(one, change),
    ]),
  );
}

/**
 * What is told to a resident, with made goods called what people call them. The mark stays where the
 * name alone would not say which: two goods of one name are told of, or held by the reader, or the
 * town has a good of its own by that name.
 */
export function inPeoplesWords<T>(world: WorldProjection, readerId: string, told: T): T {
  const { goods } = industryStateOf(world);
  if (Object.keys(goods).length === 0) return told;
  const pattern = namesIn(goods);
  const byLabel = new Map<string, Set<string>>();
  const note = (good: string) => {
    const label = goods[good]?.label;
    if (label === undefined) return;
    byLabel.set(label, (byLabel.get(label) ?? new Set()).add(good));
  };
  eachText(told, (text) => {
    for (const [good] of text.matchAll(pattern)) note(good);
    return text;
  });
  if (byLabel.size === 0) return told;
  const mine = [
    world.agents[readerId],
    ...Object.values(world.enterprises).filter((firm) =>
      enterpriseMayOperate(firm, readerId, 'trade'),
    ),
  ];
  for (const holder of mine)
    for (const [good, quantity] of Object.entries(holder?.inventory ?? {}))
      if (quantity > 0) note(good);
  const plain = (good: string): string => {
    const { label } = goods[good]!;
    return byLabel.get(label)!.size > 1 || isTownsOwnGood(world, label) ? good : label;
  };
  return eachText(told, (text) => text.replace(pattern, plain)) as T;
}
