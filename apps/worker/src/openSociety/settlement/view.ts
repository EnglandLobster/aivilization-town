import { portQuote } from '@aivilization/economy';
import {
  buildersNeeds,
  settlementOf,
  type SettlementFigures,
  type WorldProjection,
} from '@aivilization/world';
import { outsidePortOf } from '../outside';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';

const DAY_MS = 86_400_000;

/** What ordinary households of the town bought of residents on the day before, in cents. */
export function boughtYesterday(world: WorldProjection): number {
  const day = Math.floor(world.clock.now / DAY_MS) - 1;
  const trade = settlementOf(world)?.trade.find((one) => one.day === day);
  return (trade?.households ?? 0) + (trade?.builders ?? 0);
}

/** Materials the building sites look for here, and up to what price: what the port asks for them. */
export function sitesLookFor(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
): readonly {
  readonly commodity: string;
  readonly quantity: number;
  readonly upToCents: number;
}[] {
  const port = outsidePortOf(state, manifest);
  if (port === undefined) return [];
  return Object.entries(buildersNeeds(state.world))
    .flatMap(([commodity, quantity]) => {
      const quote = portQuote(port, commodity, 'import', state.world.clock.now);
      return quote === undefined
        ? []
        : [{ commodity, quantity: Math.ceil(quantity), upToCents: Math.floor(quote.unitPrice) }];
    })
    .sort((a, b) => b.quantity * b.upToCents - a.quantity * a.upToCents);
}

/** The town's ordinary people as anybody can count them from the street. */
export function ordinaryPeople(world: WorldProjection) {
  const town = settlementOf(world)?.town;
  if (town === undefined) return undefined;
  const houses = Object.values(town.houses);
  const last = town.days.at(-1);
  return {
    households: houses.reduce((sum, house) => sum + house.households, 0),
    houses: houses.length,
    shops: houses.filter(({ use, state }) => use === 'shop' && state === 'open').length,
    building: houses.filter(({ state }) => state === 'site').length,
    ...(last === undefined ? {} : { lately: dayText(last) }),
  };
}

/** A day of theirs in a few words. */
export function dayText(day: SettlementFigures): string {
  const parts = [
    day.came > 0 ? `搬来 ${day.came} 户` : '',
    day.left > 0 ? `搬走 ${day.left} 户` : '',
    day.started.length > 0 ? `新开工 ${day.started.length} 栋` : '',
    day.finished.length > 0 ? `盖好 ${day.finished.length} 栋` : '',
    day.renewed.length > 0 ? `翻新 ${day.renewed.length} 栋` : '',
    day.gone.length > 0 ? `拆掉 ${day.gone.length} 栋` : '',
    day.road === undefined ? '' : `${day.road}往外修了一段`,
  ].filter((part) => part !== '');
  return parts.length === 0 ? '没有变化' : parts.join('，');
}
