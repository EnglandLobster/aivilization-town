/**
 * What a town is, as data: one content-addressed definition the same mechanism code runs a
 * 120-person village or a city from.
 *
 * THE RULE. If a village and a city would want different values, it is definition (names, units,
 * prices, wages, rates, recipes, calibrations, founding terms). If it says how a mechanism works,
 * it is code plus a policy version (rest, study and labor sessions, AMM, escrow, the court
 * procedure). A definition term may name the policy version it parameterizes, never replace it.
 *
 * SHAPE. One part per bounded context, keyed by the context's name. Each part's type and validator
 * live in that context's package; this file composes them and checks what crosses parts:
 * - `economy` (`@aivilization/economy`): goods and recipes, production efficiency, outside trade
 *   and outside market reserves.
 * - `enterprise` (`@aivilization/enterprise`): the terms firms are founded and run under.
 * - `credit` (`@aivilization/credit`): the town bank.
 * - `society` (`@aivilization/society`): occupations, physiology, survival, healthcare, education,
 *   wages, job applications, tax, lifestyle, housing and the public budget.
 * Later parts (founding terms, the spatial template, institutions) are added as further keys
 * beside these, never by reshaping them.
 *
 * Domain code never reads a definition: the application layer (policy assembly) turns its parts
 * into the policies and catalogs decisions take as arguments. Event appliers never need it.
 */
import { canonicalJsonDigest } from '@aivilization/sim-core';
import { assertCreditTerms, type CreditTerms } from '@aivilization/credit';
import { assertEconomyTerms, type EconomyTerms } from '@aivilization/economy';
import { assertEnterpriseTerms, type EnterpriseTerms } from '@aivilization/enterprise';
import { assertSocietyTerms, type SocietyTerms } from '@aivilization/society';

export const TOWN_DEFINITION_VERSION = 'town-definition-v1';

export type TownDefinition = {
  readonly version: typeof TOWN_DEFINITION_VERSION;
  /** A stable name for this definition; any change to its content is a new id. */
  readonly id: string;
  readonly economy: EconomyTerms;
  readonly enterprise: EnterpriseTerms;
  readonly credit: CreditTerms;
  readonly society: SocietyTerms;
};

/** sha256 of the definition's canonical JSON: what a town records and verifies on open. */
export function townDefinitionDigest(definition: TownDefinition): string {
  return canonicalJsonDigest(definition);
}

/** `<id>@<digest>`, the form a town's provenance records. */
export function townDefinitionReference(definition: TownDefinition): string {
  return `${definition.id}@${townDefinitionDigest(definition)}`;
}

/**
 * Validates every part with its own context's validator, then what crosses parts: every good the
 * society terms name exists in the economy's goods, and every occupation the recruitment terms
 * name exists in the occupations. Throws `invalid-town-definition:<part>:<detail>`.
 */
export function assertTownDefinition(definition: TownDefinition): void {
  const fail = (detail: string): never => {
    throw new Error(`invalid-town-definition:${detail}`);
  };
  if (typeof definition !== 'object' || definition === null) fail('shape');
  if (definition.version !== TOWN_DEFINITION_VERSION) fail(`version:${String(definition.version)}`);
  if (typeof definition.id !== 'string' || definition.id.trim() === '') fail('id');
  const part = (name: string, assert: () => void) => {
    try {
      assert();
    } catch (error) {
      fail(`${name}:${error instanceof Error ? error.message : String(error)}`);
    }
  };
  part('economy', () => assertEconomyTerms(definition.economy));
  part('enterprise', () => assertEnterpriseTerms(definition.enterprise));
  part('credit', () => assertCreditTerms(definition.credit));
  part('society', () => assertSocietyTerms(definition.society));

  const goods = new Set(definition.economy.goods.goods.map((good) => good.name));
  const society = definition.society;
  const namedGoods: [string, Iterable<string>][] = [
    [
      'job-ladder-prerequisite',
      (society.occupations.jobLadder ?? []).flatMap((rung) =>
        rung.prerequisiteCommodity === null ? [] : [rung.prerequisiteCommodity],
      ),
    ],
    [
      'safety-net-basket',
      Object.keys(society.survival.physiologicalSafetyNet.essentialInventoryTargets),
    ],
    [
      'education-investment-inventory',
      Object.keys(society.education.investment.inventoryCostsPerHour),
    ],
  ];
  for (const [where, names] of namedGoods)
    for (const name of names) if (!goods.has(name)) fail(`unknown-good:${where}:${name}`);

  const occupations = new Set(society.occupations.occupations.map((occupation) => occupation.name));
  for (const name of Object.keys(
    society.jobApplication.recruitmentCycle.occupationCapacityOverrides,
  ))
    if (!occupations.has(name)) fail(`unknown-occupation:recruitment-capacity:${name}`);
}
