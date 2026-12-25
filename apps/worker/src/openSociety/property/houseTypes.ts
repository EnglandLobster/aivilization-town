/** The town's catalogue of house types, and which of them somebody means or a lot has room for. */
import {
  houseFits,
  houseUse,
  type HouseType,
  type LandUseClass,
  type LotSize,
} from '@aivilization/premises';
import { refusal } from '@aivilization/sim-core';
import type { TownDefinition } from '@aivilization/world';

export const houseTypesOf = (definition: TownDefinition | undefined): readonly HouseType[] =>
  definition?.w3?.houseTypes ?? [];

/** The type somebody names by its ID, or by its name where only one is called so. */
export function houseTypeNamed(definition: TownDefinition | undefined, asked: string) {
  const all = houseTypesOf(definition);
  const exact = all.find(({ houseTypeId }) => houseTypeId === asked);
  if (exact !== undefined) return { ok: true, type: exact } as const;
  const like = all.filter(
    ({ houseTypeId, name }) => name === asked || (asked !== '' && houseTypeId.startsWith(asked)),
  );
  return like.length === 1
    ? ({ ok: true, type: like[0]! } as const)
    : ({
        ok: false,
        reason: refusal('house-type:unknown', {
          asked,
          like: like.map(({ houseTypeId }) => houseTypeId),
        }),
      } as const);
}

/** The types a lot has room for, by name, the smallest first: what to pick instead. */
export const fittingTypes = (
  definition: TownDefinition | undefined,
  lot: LotSize,
  use: LandUseClass,
): readonly HouseType[] =>
  houseTypesOf(definition)
    .filter((type) => houseUse(type) === use && houseFits(type, lot))
    .sort((a, b) => a.areaSqm - b.areaSqm);
