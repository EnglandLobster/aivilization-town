/**
 * What the shops and works of a town are called when it opens. A name goes by whoever keeps the
 * shop, by the street or the water it stands on, or by two lucky words, and says the trade; it is
 * the one name of the firm, of its place and of the sign over the door. `taken` are names some
 * other town of the county has already. Utilities bear the town's name. What residents found later
 * they name themselves.
 */
import { shuffled } from './households';

type Random = { nextFloat(): number };
type Manner = 'surname' | 'given' | 'words' | 'street' | 'land';
type Trade = { readonly words: readonly string[]; readonly manners: readonly Manner[] };

const SHOP: readonly Manner[] = ['surname', 'surname', 'given', 'words', 'words', 'street'];
const HOUSE: readonly Manner[] = ['words', 'words', 'street', 'land', 'surname'];
const WORKS: readonly Manner[] = ['words', 'land', 'given'];
const trade = (words: string, manners: readonly Manner[]): Trade => ({
  words: words.split(' '),
  manners,
});
const TRADES: Readonly<Record<string, Trade>> = {
  'farm-coop': trade('种植合作社 农庄', ['land', 'words']),
  mill: trade('磨坊 粮坊', SHOP),
  'noodle-shop': trade('面馆 面庄', SHOP),
  restaurant: trade('饭馆 小馆 菜馆', HOUSE),
  grocery: trade('小卖部 杂货铺', SHOP),
  supermarket: trade('超市 百货店', ['words', 'street']),
  brickworks: trade('砖瓦窑 砖厂', WORKS),
  'cement-works': trade('水泥厂', WORKS),
  'sand-pit': trade('砂石场', WORKS),
  'timber-yard': trade('原木场 木材行', WORKS),
  sawmill: trade('锯木厂', WORKS),
  carpentry: trade('木器铺 家具坊', SHOP),
  'shoe-works': trade('鞋坊', SHOP),
  tofu: trade('豆腐坊 豆腐铺', SHOP),
  slaughter: trade('肉坊 屠宰坊', SHOP),
  'oil-press': trade('油坊', SHOP),
  transport: trade('车队 运输行', ['words', 'surname', 'land']),
  textile: trade('纺织厂 织布厂', WORKS),
  garment: trade('制衣坊 成衣坊', SHOP),
  hardware: trade('五金铺 铁匠铺', SHOP),
  'repair-shop': trade('修理铺 维修店', SHOP),
  teahouse: trade('茶馆 茶社', HOUSE),
  tavern: trade('酒馆 小酒铺', HOUSE),
  inn: trade('旅馆 客栈', HOUSE),
  gym: trade('球馆', ['street', 'words']),
  barber: trade('理发店 剃头铺', SHOP),
  vocational: trade('手艺学堂 技工学堂', ['words', 'land']),
  'timber-farm': trade('小林场', ['given', 'surname', 'land']),
  'retail-appliance': trade('家电行 电器行', SHOP),
};
const WORDS = {
  first: [...'德福永聚同兴万广裕和泰祥瑞恒隆丰'],
  second: [...'顺源盛昌茂升达润益发生来安康合成'],
};

export type NamedFirm = {
  readonly id: string;
  readonly ownerName: string;
  /** The street its place is on. */
  readonly street: string;
  /** How the trade is said here, where not as elsewhere. */
  readonly word?: string;
};

export function shopNames(
  firms: readonly NamedFirm[],
  land: { readonly name: string; readonly water: string },
  taken: readonly string[],
  rng: Random,
): ReadonlyMap<string, string> {
  const used = new Set(taken);
  const words = WORDS.first.flatMap((a) => WORDS.second.map((b) => a + b));
  const names = new Map<string, string>();
  for (const { id, ownerName, street, word } of firms) {
    const known = TRADES[id];
    if (known === undefined) throw new Error(`shop-names-unknown-trade:${id}`);
    const says = word === undefined ? shuffled(known.words, rng) : [word];
    const called = (manner: Manner, what: string): string => {
      switch (manner) {
        case 'surname':
          return rng.nextFloat() < 0.6
            ? `${ownerName.slice(0, 1)}记${what}`
            : `老${ownerName.slice(0, 1)}${what}`;
        case 'given':
          return `${ownerName.slice(1)}${what}`;
        case 'street':
          return `${street}${what}`;
        case 'land':
          return `${rng.nextFloat() < 0.6 ? land.water : land.name}${what}`;
        case 'words':
          return `${words[Math.floor(rng.nextFloat() * words.length)]!}${what}`;
      }
    };
    const manners = shuffled(known.manners, rng);
    let name: string | undefined;
    for (let i = 0; i < manners.length + 40 && (name === undefined || used.has(name)); i += 1)
      name = called(manners[i] ?? 'words', says[i % says.length]!);
    if (name === undefined || used.has(name)) throw new Error(`shop-names-exhausted:${id}`);
    used.add(name);
    names.set(id, name);
  }
  return names;
}
