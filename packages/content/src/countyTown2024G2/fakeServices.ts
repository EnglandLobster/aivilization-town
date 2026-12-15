/**
 * S5: the generation-2 town removes the fake service commodities ("修理服务", "住宿", "理发",
 * "职教课时", "球馆时段"). A service is a `ServiceOrder` effect now, not a good produced and consumed
 * on the spot. Generation-1 definitions keep their catalogs untouched; only `county-g2` is stripped
 * here, at definition construction and opening construction.
 */
import type { TownDefinition } from '@aivilization/world';
import type { CountyV2Opening } from '../countyTown2024V2';
import { countyV2InventoryValue } from '../countyTown2024V2';

export const G2_FAKE_SERVICE_GOODS = [
  '修理服务',
  '住宿',
  '理发',
  '职教课时',
  '球馆时段',
  '店铺租金',
] as const;
const REMOVED = new Set<string>(G2_FAKE_SERVICE_GOODS);

export const isG2FakeServiceGood = (name: string): boolean => REMOVED.has(name);

export function withoutFakeServiceInventory(
  inventory: Readonly<Record<string, number>>,
): Readonly<Record<string, number>> {
  return Object.fromEntries(Object.entries(inventory).filter(([name]) => !REMOVED.has(name)));
}

/** Strip the removed goods from an opening transcript (enterprise and resident inventories). */
export function withoutFakeServiceOpening(opening: CountyV2Opening): CountyV2Opening {
  const enterprises = opening.enterprises.map((enterprise) => ({
    ...enterprise,
    inventory: withoutFakeServiceInventory(enterprise.inventory),
  }));
  const residents = opening.residents.map((resident) => ({
    ...resident,
    inventory: withoutFakeServiceInventory(resident.inventory),
  }));
  const enterpriseAccount = opening.openingBalanceSheet.accounts.find(
    (account) => account.sector === 'enterprise',
  );
  const openingBalanceSheet =
    enterpriseAccount === undefined
      ? opening.openingBalanceSheet
      : {
          ...opening.openingBalanceSheet,
          accounts: opening.openingBalanceSheet.accounts.map((account) =>
            account.sector === 'enterprise'
              ? {
                  ...account,
                  inventoryValue: enterprises.reduce(
                    (sum, enterprise) =>
                      sum +
                      countyV2InventoryValue(enterprise.inventory, opening.referencePriceOverrides),
                    0,
                  ),
                }
              : account,
          ),
        };
  const foundingFacts = opening.foundingFacts.map((fact) => {
    if (fact.kind !== 'enterprise-founded') return fact;
    const enterprise = enterprises.find((entry) => entry.id === fact.subject);
    return enterprise === undefined
      ? fact
      : {
          ...fact,
          detail: {
            ...fact.detail,
            inventoryValue: countyV2InventoryValue(
              enterprise.inventory,
              opening.referencePriceOverrides,
            ),
          },
        };
  });
  return { ...opening, enterprises, residents, openingBalanceSheet, foundingFacts };
}

/** Remove the fake service goods and every definition reference to them from a g2 definition. */
export function withoutFakeServiceGoods(definition: TownDefinition): TownDefinition {
  const economy = definition.economy;
  const goods = economy.goods.goods.filter((good) => !isG2FakeServiceGood(good.name));
  const recipes = economy.goods.recipes.filter((recipe) => !isG2FakeServiceGood(recipe.output));
  const w1 =
    definition.w1 === undefined
      ? undefined
      : {
          ...definition.w1,
          production: {
            ...definition.w1.production,
            recipes: definition.w1.production.recipes.filter(
              (recipe) => !Object.keys(recipe.outputs).some(isG2FakeServiceGood),
            ),
          },
          port: {
            ...definition.w1.port,
            goods: definition.w1.port.goods.filter((good) => !isG2FakeServiceGood(good.commodity)),
          },
        };
  const w2 =
    definition.w2 === undefined
      ? undefined
      : {
          ...definition.w2,
          attributeSpace: {
            ...definition.w2.attributeSpace,
            points: definition.w2.attributeSpace.points.filter(
              (point) => !isG2FakeServiceGood(point.commodity),
            ),
          },
          combinationLaws: definition.w2.combinationLaws.filter(
            (law) => !isG2FakeServiceGood(law.outputCommodity),
          ),
        };
  const w2b =
    definition.w2b === undefined
      ? undefined
      : {
          ...definition.w2b,
          ...(definition.w2b.loss === undefined
            ? {}
            : {
                loss: {
                  ...definition.w2b.loss,
                  replacementPriceByCommodity: Object.fromEntries(
                    Object.entries(definition.w2b.loss.replacementPriceByCommodity).filter(
                      ([commodity]) => !isG2FakeServiceGood(commodity),
                    ),
                  ),
                },
              }),
        };
  const gen2 =
    definition.gen2 === undefined
      ? undefined
      : {
          ...definition.gen2,
          ...(definition.gen2.needs === undefined
            ? {}
            : {
                needs: {
                  ...definition.gen2.needs,
                  categories: definition.gen2.needs.categories.filter(
                    (category) => category.id !== 'haircut',
                  ),
                },
              }),
          ...(definition.gen2.passersBy === undefined
            ? {}
            : {
                passersBy: {
                  ...definition.gen2.passersBy,
                  meals: definition.gen2.passersBy.meals
                    .map((meal) => ({
                      ...meal,
                      menu: meal.menu.filter((item) => !isG2FakeServiceGood(item.commodity)),
                    }))
                    .filter((meal) => meal.menu.length > 0),
                },
              }),
        };
  const industry =
    definition.industry === undefined
      ? undefined
      : {
          ...definition.industry,
          useSpace: {
            ...definition.industry.useSpace,
            points: definition.industry.useSpace.points.filter(
              (point) => !isG2FakeServiceGood(point.definitionId),
            ),
          },
        };
  const founding = {
    ...definition.founding,
    endowment:
      definition.founding.endowment.marketReservesByGood === undefined
        ? definition.founding.endowment
        : {
            ...definition.founding.endowment,
            marketReservesByGood: Object.fromEntries(
              Object.entries(definition.founding.endowment.marketReservesByGood).filter(
                ([commodity]) => !isG2FakeServiceGood(commodity),
              ),
            ),
          },
    population:
      definition.founding.population.kind !== 'explicit'
        ? definition.founding.population
        : {
            ...definition.founding.population,
            residents: definition.founding.population.residents.map((resident) => ({
              ...resident,
              inventory: withoutFakeServiceInventory(resident.inventory),
            })),
          },
  };
  return {
    ...definition,
    economy: { ...economy, goods: { ...economy.goods, goods, recipes } },
    materials: {
      ...definition.materials,
      ...(definition.materials.goodIds === undefined
        ? {}
        : {
            goodIds: Object.fromEntries(
              Object.entries(definition.materials.goodIds).filter(
                ([good]) => !isG2FakeServiceGood(good),
              ),
            ),
          }),
    },
    ...(w1 === undefined ? {} : { w1 }),
    ...(w2 === undefined ? {} : { w2 }),
    ...(w2b === undefined ? {} : { w2b }),
    ...(gen2 === undefined ? {} : { gen2 }),
    ...(industry === undefined ? {} : { industry }),
    founding,
  };
}
