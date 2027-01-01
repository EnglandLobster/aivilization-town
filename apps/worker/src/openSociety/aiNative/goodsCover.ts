/**
 * Things asked for by a name no good has. The town trades in kinds (`gen2.goodsCover` says what each
 * stands for): whoever asks for salt is told the kind it is of and where that is to be had, here,
 * next door and at the port, before they set out for it. A name none of them mentions is answered
 * with all the kinds: the asker knows best what their thing is like.
 */
import {
  countersNextDoor,
  civTownText,
  goodExists,
  industryStateOf,
  goodsOnSaleHere,
} from '@aivilization/world';
import type { QueryContext } from './queryContext';
import { centsToYuan, placeNameOf, residentNameOf } from './selfHeal';
import { outsideAskCents } from './sourcing';

/** Where a kind is to be had now, and for how much. */
function whereItIs(c: QueryContext, good: string): string {
  const { world } = c.state;
  const [counter] = Object.values(world.residentCommerce?.offers ?? {})
    .filter((one) => one.active && one.counter === true && one.commodity === good)
    .filter((one) => goodsOnSaleHere(world, one) >= 1)
    .sort((a, b) => a.unitPrice - b.unitPrice);
  const definition = c.manifest.townDefinition;
  const [next] =
    definition === undefined
      ? []
      : countersNextDoor({ projection: world, definition }, { commodity: good });
  const port = outsideAskCents(c, good);
  return [
    counter === undefined
      ? '本镇柜台上没有'
      : `本镇 ${placeNameOf(c.state, counter.placeId)} ${centsToYuan(counter.unitPrice)} 元`,
    ...(next === undefined
      ? []
      : [
          `邻镇 ${civTownText(world, next.town)} 运到这里 ${centsToYuan(next.quote(1).totalCents)} 元`,
        ]),
    port === undefined ? '口岸不卖' : `口岸 ${centsToYuan(port)} 元`,
  ].join('，');
}

/** What a word is that names somebody, a shop or a place, and where its goods are listed. */
function whatElse({ state, manifest }: QueryContext, ref: string): string | undefined {
  const { agents, enterprises, locations } = state.world;
  const listed = (placeId: string | undefined) =>
    `在卖什么见 query_table(topic="market"${placeId === undefined ? '' : `, place_id="${placeId}"`})`;
  const firm = enterprises[ref] ?? Object.values(enterprises).find(({ name }) => name === ref);
  if (firm !== undefined) return `是一家店（${firm.name}；${listed(firm.placeId)}）`;
  const place = locations[ref] ?? Object.values(locations).find(({ name }) => name === ref);
  if (place !== undefined) return `是一处地方（${place.name}；${listed(place.locationId)}）`;
  return agents[ref] === undefined
    ? undefined
    : `是一个人（${residentNameOf(state, ref, manifest)}；${listed(undefined)}）`;
}

/** Undefined for a name of a good, of the town's or somebody's own. */
export function goodByAnotherName(c: QueryContext, typed: string): string | undefined {
  const { world } = c.state;
  const covers = Object.entries(c.manifest.townDefinition?.gen2?.goodsCover ?? {});
  const name = typed.trim();
  if (
    name === '' ||
    covers.length === 0 ||
    goodExists(world, name) ||
    c.policies.firmRecipes?.some(({ outputs }) => outputs[name] !== undefined) === true ||
    Object.entries(industryStateOf(world).goods).some(
      ([good, { label }]) => good === name || label.includes(name),
    ) ||
    covers.some(([good]) => good.includes(name))
  )
    return undefined;
  const whose = whatElse(c, name);
  if (whose !== undefined) return `「${name}」${whose}，不是货`;
  const things = (said: string) => said.replace(/^[^：]*：/u, '').split('、');
  const of = covers.filter(([, said]) =>
    things(said).some((thing) => thing === name || name.endsWith(thing) || thing.includes(name)),
  );
  const exact = of.filter(([, said]) => things(said).includes(name));
  const kinds = exact.length > 0 ? exact : of;
  return kinds.length > 0
    ? `镇上的货按类算，没有单卖的「${name}」。${kinds
        .slice(0, 3)
        .map(([good, said]) => `它算在「${good}」里（${said}）：${whereItIs(c, good)}`)
        .join('。')}。买、卖、当料用都写类名「${kinds[0]![0]}」`
    : `镇上的货按类算，没有单卖的「${name}」。各类管的东西——${covers
        .map(([good, said]) => `${good}：${said}`)
        .join(
          '；',
        )}。像哪一类就按哪一类的名字买、卖、当料用；哪一类都不像，就是本镇、邻镇、口岸都没有`;
}
