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
 * - `spatial` (`./townSpatial`, world): the places, as a replicated district template or an
 *   explicit tree of areas with typed places and links.
 * - `founding` (`./townFounding`, world): what each settlement brings to the town's accounts and
 *   who the town starts with (a population generator's parameters, or explicit residents).
 * - `materials` (`@aivilization/materials`): how goods recipes become processing recipes and
 *   finite raw sources.
 * - `premises` (`@aivilization/premises`): the construction calibration and the founding rules for
 *   open land and seeded service stations.
 * - `institutions` (`./townInstitutions`, world, entries owned by governance and society): the
 *   founding terms of the public institutions a town may found (offices, court, transit, parcel
 *   network, public services, public employment). Each entry is optional; without it a town of
 *   this definition cannot found that institution.
 * - `features` (`./townFeatures`, world, entries owned by world, economy and society): the
 *   calibration of each opt-in experimental feature, keyed by its registry key. Each entry is
 *   optional; without it a town of this definition cannot enable that feature.
 * - `scale` (`./townScale`, world, entries owned by governance, society and materials): optional;
 *   the policy bounds that depend on the size of the town's money and population (a court's
 *   largest ordered payment, office salaries, fares, public wages and care fees, material caps).
 *   An absent entry keeps the v1 bounds in code; a present one runs the scaled policy version.
 * Later parts are added as further keys beside these, never by reshaping them.
 *
 * Domain code never reads a definition: the application layer (policy assembly) turns its parts
 * into the policies and catalogs decisions take as arguments. Event appliers never need it.
 */
import { canonicalJsonDigest } from '@aivilization/sim-core';
import { assertCreditTerms, type CreditTerms } from '@aivilization/credit';
import {
  assertEconomyTerms,
  MONEY_UNIT,
  type EconomyTerms,
  type MoneyUnit,
} from '@aivilization/economy';
import { assertEnterpriseTerms, type EnterpriseTerms } from '@aivilization/enterprise';
import {
  assertPublicServiceProvisionForTown,
  assertSocietyTerms,
  type SocietyTerms,
} from '@aivilization/society';
import { assertMaterialsTerms, type MaterialsTerms } from '@aivilization/materials';
import {
  assertPremisesTerms,
  premisesMaterialGoods,
  type PremisesTerms,
} from '@aivilization/premises';
import {
  assertFoundingTerms,
  endowmentAreas,
  endowmentGoods,
  type FoundingTerms,
} from './townFounding';
import { populationReferences } from './townPopulation';
import { assertSpatialTerms, type SpatialTerms } from './townSpatial';
import { assertInstitutionTerms, type InstitutionTerms } from './townInstitutions';
import { assertFeatureTerms, type FeatureTerms } from './townFeatures';
import { assertScaleTerms, type ScaleTerms } from './townScale';
import { assertW1Terms, w1NamedGoods, type W1Terms } from './w1Terms';
import { assertW2Terms, w2IndustryTags, w2NamedGoods, type W2Terms } from './w2Terms';
import { assertW2bTerms, w2bIndustryTags, w2bNamedGoods, type W2bTerms } from './w2bTerms';
import { assertW3Terms, w3IndustryTags, w3NamedGoods, type W3Terms } from './w3Terms';
import { assertIndustryTerms, industryNamedGoods, type IndustryTerms } from './industryTerms';
import { assertW4Terms, w4CrossPartFailures, w4NamedGoods, type W4Terms } from './w4Terms';
import { assertCivTownTerms, civCrossPartFailures, type CivTownTerms } from './civTerms';
import {
  assertGen2Terms,
  gen2ResidentReferences,
  passersByGoods,
  type Gen2Terms,
} from './gen2Terms';
import { assertMarketCalendarTerms, marketCalendarGoods } from './marketCalendar';

export const TOWN_DEFINITION_VERSION = 'town-definition-v1';

export type TownDefinition = {
  readonly version: typeof TOWN_DEFINITION_VERSION;
  /** A stable name for this definition; any change to its content is a new id. */
  readonly id: string;
  /**
   * `money-cents-v1`: every amount of money the definition carries (prices, wages, fees, budgets,
   * reserves, balances, thresholds) is in whole or fractional cents (分), and so is every amount the
   * town records. Yuan appear only where a person reads them (`human-units-v1`, the observatory).
   */
  readonly money: MoneyUnit;
  readonly economy: EconomyTerms;
  readonly enterprise: EnterpriseTerms;
  readonly credit: CreditTerms;
  readonly society: SocietyTerms;
  readonly spatial: SpatialTerms;
  readonly founding: FoundingTerms;
  readonly materials: MaterialsTerms;
  readonly premises: PremisesTerms;
  readonly institutions: InstitutionTerms;
  readonly features: FeatureTerms;
  /** Absent in every definition written before it (v0 included): every bound as in code. */
  readonly scale?: ScaleTerms;
  /**
   * The W1 clauses (Wave 0): process v2, capacity v2, land tenure, skill tiers, standing orders,
   * secured credit, the port v3, definition transfers, sector tax and the opening balance sheet.
   * Optional and absent from every pre-W1 definition; a town that carries it records the version
   * of each mechanism in its manifest.
   */
  readonly w1?: W1Terms;
  /**
   * The W2a clauses (Wave 0): the attribute space and hedonic pricing, the combination laws, the
   * charter kernel, built stock, life course, five skill tiers, partnership,
   * guarantee, presence services, visitors, utility network, environment fields, sector tax v2,
   * the interrupt filter and the low-cash reminder. Optional and absent from every earlier
   * definition; a town that carries it records each mechanism's version in its manifest.
   */
  readonly w2?: W2Terms;
  /**
   * The W2b clauses (Wave 0): statistics, hazard and loss, external insurance, private
   * adjudication, condition sources v2, research, mastery, transfer, regenerating stock and metered
   * access. Optional and absent from every earlier definition; each sub-clause is optional too.
   * `w2` is untouched. Information-side contracts stay in their own package and the worker folds
   * their facts (RFC W2b §4 D1–D2).
   */
  readonly w2b?: W2bTerms;
  /**
   * The W3 clauses (Wave 0): custody, insolvency, assignable claims, the constitution and
   * higher law, bounded public debt, the ledger, composite artifacts, patents, formats, permits,
   * land grants, property, functional districts, transit, diffusion, carriage, who
   * moves here and subscriptions. Optional and absent from every earlier definition;
   * each sub-clause is optional too, and `w2`/`w2b` are untouched.
   */
  readonly w3?: W3Terms;
  /**
   * Industry: the frozen seed use-space, optional S1 conversion policy, seed transformation
   * methods and transformation policy. Optional and absent from every earlier definition; a
   * definition carrying it enables the industry keys.
   */
  readonly industry?: IndustryTerms;
  /**
   * The W4 clauses (Wave 0): `banking` (the outside regulator, commercial banks, the liquidity
   * window, deposit insurance, resolution, pledge enforcement, insolvency v2), `metro` (tax
   * collection, tiered public services, branches, district administration) and `brain` (brain
   * tiers, the scale engine). Optional and absent from every earlier definition; each block and
   * each sub-clause is optional too, and `w1`…`w3` are untouched.
   */
  readonly w4?: W4Terms;
  /**
   * The W5 clauses (Wave 0): `trade` (federation membership, the trunk lines touching this town,
   * inter-town trade) and `migration` (inter-town migration, the town gazette). Optional and absent
   * from every earlier definition; each block and clause is optional too.
   */
  readonly civ?: CivTownTerms;
  /**
   * The generation-2 clauses (`gen2Terms.ts`, owner decision 2026-12-12): agreements, affordance
   * menus, habits, human units, the scheduler's terms and the experiment substrate's opening,
   * circumstances, loan dues, stakes and mood. Optional and absent from every generation-1
   * definition, which serializes byte for byte as before.
   */
  readonly gen2?: Gen2Terms;
  /**
   * The name residents read money in (`元`), shown beside amounts converted from cents. Absent (v0
   * and every definition before it): money is shown without a unit, as before. Goods name their own
   * units (`economy.goods`).
   */
  readonly currencyUnit?: string;
};

const PLACE_ROLES = new Set([
  'residence',
  'education',
  'healthcare',
  'food',
  'market',
  'production',
  'social',
]);

/** A unit name residents read: a short, non-blank single line. */
export function displayUnit(unit: unknown): unit is string {
  return (
    typeof unit === 'string' &&
    unit.trim() === unit &&
    unit.length > 0 &&
    unit.length <= 16 &&
    !/[\n\r]/.test(unit)
  );
}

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
  if (definition.money !== MONEY_UNIT) fail(`money:${String(definition.money)}`);
  if (definition.currencyUnit !== undefined && !displayUnit(definition.currencyUnit))
    fail('currency-unit');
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
  part('spatial', () => assertSpatialTerms(definition.spatial));
  part('founding', () => assertFoundingTerms(definition.founding));
  part('materials', () =>
    assertMaterialsTerms(definition.materials, definition.economy.goods.recipes),
  );
  part('premises', () => assertPremisesTerms(definition.premises));
  if (definition.scale !== undefined) {
    const scale = definition.scale;
    part('scale', () => assertScaleTerms(scale));
  }
  part('institutions', () => assertInstitutionTerms(definition.institutions, definition.scale));
  part('features', () => assertFeatureTerms(definition.features));
  if (definition.w1 !== undefined) {
    const w1 = definition.w1;
    part('w1', () => assertW1Terms(w1));
  }
  if (definition.w2 !== undefined) {
    const w2 = definition.w2;
    part('w2', () => assertW2Terms(w2));
  }
  if (definition.industry !== undefined) {
    const industry = definition.industry;
    part('industry', () => assertIndustryTerms(industry));
  }
  if (definition.w2b !== undefined) {
    const w2b = definition.w2b;
    part('w2b', () => assertW2bTerms(w2b));
  }
  if (definition.w3 !== undefined) {
    const w3 = definition.w3;
    part('w3', () => assertW3Terms(w3));
    // Any governance-side W3 mechanism must carry the external higher law the town cannot amend.
    if (
      w3.higherLaw === undefined &&
      (w3.constitution !== undefined ||
        w3.publicDebt !== undefined ||
        w3.insolvency !== undefined ||
        w3.claims !== undefined ||
        w3.custody !== undefined)
    )
      fail('w3:higher-law-required');
  }
  if (definition.w4 !== undefined) {
    const w4 = definition.w4;
    part('w4', () => assertW4Terms(w4));
    const crossPart = w4CrossPartFailures(w4, definition.w3);
    if (crossPart.length > 0) fail(`w4:${crossPart[0]!}`);
  }
  if (definition.civ !== undefined) {
    const civ = definition.civ;
    part('civ', () => assertCivTownTerms(civ));
    const crossPart = civCrossPartFailures(civ);
    if (crossPart.length > 0) fail(`civ:${crossPart[0]!}`);
  }
  if (definition.gen2 !== undefined) {
    const gen2 = definition.gen2;
    part('gen2', () => assertGen2Terms(gen2));
    if (gen2.units !== undefined && definition.currencyUnit === undefined)
      fail('gen2:units-needs-currency-unit');
    if (gen2.outwork !== undefined && definition.spatial.layout === 'explicit-areas') {
      const locIds = new Set(definition.spatial.places.map((p) => p.locationId));
      if (!locIds.has(gen2.outwork.gatewayLocationId))
        fail(`gen2:outwork-unknown-gateway:${gen2.outwork.gatewayLocationId}`);
    }
    if (gen2.onlineTrade !== undefined) {
      if (definition.w1?.port === undefined) fail('gen2:online-trade-requires-port');
      if (definition.spatial.layout === 'explicit-areas') {
        const locIds = new Set(definition.spatial.places.map((p) => p.locationId));
        if (!locIds.has(gen2.onlineTrade.countyPickupLocationId))
          fail(`gen2:online-trade-unknown-pickup:${gen2.onlineTrade.countyPickupLocationId}`);
      }
    }
    if (gen2.marketCalendar !== undefined) {
      if (gen2.townRules === undefined) fail('gen2:market-calendar-needs-town-rules');
      const goods = new Set(definition.economy.goods.goods.map((good) => good.name));
      part('gen2', () => assertMarketCalendarTerms(gen2.marketCalendar!, goods));
      const requiredRules = [
        'market.days',
        'market.stallFee',
        'market.places',
        'market.usualDayCrowd',
        'market.crowdMultiplierBps',
      ];
      const townRules = gen2.townRules;
      if (townRules !== undefined)
        for (const key of requiredRules)
          if (!townRules.rules.some((rule) => rule.key === key))
            fail(`gen2:market-calendar-missing-rule:${key}`);
    }
  }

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
    ['premises-materials', premisesMaterialGoods(definition.premises)],
    ['market-reserves', endowmentGoods(definition.founding)],
    ['market-calendar', marketCalendarGoods(definition.gen2?.marketCalendar)],
    ['population', populationReferences(definition.founding.population).goods],
    [
      'construction-materials',
      Object.keys(definition.features.townConstruction?.inventoryCosts ?? {}),
    ],
    [
      'renewable-resources',
      (definition.features.townCarryingCapacity?.resources ?? []).map((r) => r.commodityName),
    ],
    ['w1', definition.w1 === undefined ? [] : w1NamedGoods(definition.w1)],
    ['w2', definition.w2 === undefined ? [] : w2NamedGoods(definition.w2)],
    ['w2b', definition.w2b === undefined ? [] : w2bNamedGoods(definition.w2b)],
    ['w3', definition.w3 === undefined ? [] : w3NamedGoods(definition.w3)],
    ['w4', definition.w4 === undefined ? [] : w4NamedGoods(definition.w4)],
    ['gen2', passersByGoods(definition.gen2)],
    ['industry', definition.industry === undefined ? [] : industryNamedGoods(definition.industry)],
  ];
  for (const [where, names] of namedGoods)
    for (const name of names) if (!goods.has(name)) fail(`unknown-good:${where}:${name}`);

  const useSpace = definition.industry?.useSpace;
  const useSpaceDimensions = new Set(useSpace?.dimensions.map((dim) => dim.id) ?? []);
  if (useSpace !== undefined) {
    const points = new Set(useSpace.points.map((point) => point.definitionId));
    for (const good of goods)
      if (!points.has(good)) fail(`industry:use-space-missing-good:${good}`);
    const checkRequirements = (where: string, requirements: readonly unknown[]) => {
      for (const raw of requirements) {
        if (typeof raw !== 'object' || raw === null) continue;
        const requirement = raw as {
          readonly preferredDefinitionId?: unknown;
          readonly constraints?: readonly { readonly dimensionId?: unknown }[];
        };
        if (
          typeof requirement.preferredDefinitionId === 'string' &&
          !goods.has(requirement.preferredDefinitionId)
        )
          fail(`unknown-good:${where}:${requirement.preferredDefinitionId}`);
        for (const constraint of requirement.constraints ?? [])
          if (
            typeof constraint.dimensionId !== 'string' ||
            !useSpaceDimensions.has(constraint.dimensionId)
          )
            fail(`industry:use-space-unknown-dimension:${where}:${String(constraint.dimensionId)}`);
      }
    };
    if (definition.gen2?.needs !== undefined) {
      for (const category of definition.gen2.needs.categories)
        checkRequirements(`gen2:needs:${category.id}`, [category.requirement]);
    }
    if (definition.w1 !== undefined)
      for (const recipe of definition.w1.production.recipes)
        checkRequirements(
          `w1:recipe:${recipe.id}`,
          (recipe.inputRequirements ?? []).map((entry) => entry.requirement),
        );
    if (definition.w2 !== undefined)
      for (const spec of definition.w2.builtStock.specs)
        checkRequirements(`w2:built-stock:${spec.specId}`, spec.materialRequirements ?? []);
  } else if (definition.gen2?.needs !== undefined) {
    fail('gen2:needs-requires-use-space');
  }

  if (definition.w1 !== undefined) {
    // The port ships only what the outside market trades: a good marked not marketed (a meal made
    // to order, a service consumed on the spot) has no port price either.
    const unmarketed = new Set(
      definition.economy.goods.goods.filter((good) => good.marketed === false).map((g) => g.name),
    );
    for (const good of definition.w1.port.goods)
      if (unmarketed.has(good.commodity)) fail(`port-good-not-marketed:${good.commodity}`);
    const tags = new Set(definition.w1.sectorTax.items.map((item) => item.industryTag));
    for (const recipe of definition.w1.production.recipes)
      if (!tags.has(recipe.industryTag))
        fail(`unknown-industry-tag:production:${recipe.industryTag}`);
  }
  if (definition.w2 !== undefined) {
    const tags = new Set([
      ...(definition.w1?.sectorTax.items.map((item) => item.industryTag) ?? []),
      ...w2IndustryTags(definition.w2),
    ]);
    for (const tag of w2IndustryTags(definition.w2))
      if (!tags.has(tag)) fail(`unknown-industry-tag:w2:${tag}`);
  }
  if (definition.w2b !== undefined) {
    const tags = new Set([
      ...(definition.w1?.sectorTax.items.map((item) => item.industryTag) ?? []),
      ...(definition.w2 === undefined ? [] : w2IndustryTags(definition.w2)),
    ]);
    for (const tag of w2bIndustryTags(definition.w2b))
      if (!tags.has(tag)) fail(`unknown-industry-tag:w2b:${tag}`);
  }
  if (definition.w3 !== undefined) {
    const tags = new Set([
      ...(definition.w1?.sectorTax.items.map((item) => item.industryTag) ?? []),
      ...(definition.w2 === undefined ? [] : w2IndustryTags(definition.w2)),
    ]);
    for (const tag of w3IndustryTags(definition.w3))
      if (!tags.has(tag)) fail(`unknown-industry-tag:w3:${tag}`);
  }

  if (definition.institutions.publicServiceProvision !== undefined)
    part('institutions:publicServiceProvision', () =>
      assertPublicServiceProvisionForTown(
        definition.institutions.publicServiceProvision!,
        society.occupations,
      ),
    );
  const occupations = new Set(society.occupations.occupations.map((occupation) => occupation.name));
  for (const name of Object.keys(
    society.jobApplication.recruitmentCycle.occupationCapacityOverrides,
  ))
    if (!occupations.has(name)) fail(`unknown-occupation:recruitment-capacity:${name}`);
  for (const name of populationReferences(definition.founding.population).occupations)
    if (!occupations.has(name)) fail(`unknown-occupation:population:${name}`);

  const premises = definition.premises;
  for (const kind of [...premises.sites.placeKinds, ...premises.facilities.map((f) => f.placeKind)])
    if (!PLACE_ROLES.has(kind)) fail(`unknown-place-role:premises:${kind}`);
  const spatial = definition.spatial;
  const settlementAreas = new Set(
    spatial.layout === 'explicit-areas'
      ? spatial.areas.filter((a) => a.gatewayLocationId !== undefined).map((a) => a.areaId)
      : [],
  );
  for (const area of endowmentAreas(definition.founding))
    if (!settlementAreas.has(area)) fail(`unknown-settlement-area:endowment:${area}`);
  const population = definition.founding.population;
  if (population.kind === 'explicit') {
    if (spatial.layout !== 'explicit-areas') fail('explicit-population-requires-explicit-layout');
    const places = new Set(
      spatial.layout === 'explicit-areas' ? spatial.places.map((p) => p.locationId) : [],
    );
    for (const r of population.residents)
      for (const at of [r.locationId, r.residenceLocationId])
        if (at !== null && !places.has(at)) fail(`unknown-place:population:${r.id}:${at}`);
  }
  // Every resident the opening circumstances name is founded with the town.
  if (definition.gen2 !== undefined && population.kind === 'explicit') {
    const founded = new Set(population.residents.map((resident) => resident.id));
    for (const id of gen2ResidentReferences(definition.gen2))
      if (!founded.has(id)) fail(`unknown-resident:gen2:${id}`);
    // A place or post people are after is one the town has: a shop to let nobody trades from, a
    // public post with a seat.
    const shops = new Set(definition.w1?.land.shopfronts?.map((shop) => shop.placeId));
    const posts = definition.institutions.publicEmployment?.posts ?? [];
    for (const { id, kind, placeId, post } of definition.gen2.circumstances?.competitions ?? []) {
      if (kind === 'same-place' && !shops.has(placeId!)) fail(`no-shop-to-let:${id}:${placeId}`);
      if (
        kind === 'same-post' &&
        !posts.some((one) => one.occupation === post && one.placeIds.includes(placeId!))
      )
        fail(`no-such-post:${id}:${post}`);
    }
  }
  // A remittance must land in an account the founding creates. Founding does not create household
  // common accounts, so the rule names the resident it reaches; with an explicit population that
  // resident must be founded. Otherwise the first period boundary would credit no account.
  if (definition.w1 !== undefined) {
    const founded =
      population.kind === 'explicit'
        ? new Set(population.residents.map((resident) => resident.id))
        : undefined;
    for (const rule of definition.w1.transfers.rules) {
      if (rule.kind !== 'remittance') continue;
      if (rule.recipientResidentId === undefined)
        fail(`transfer-recipient-not-founded:${rule.ruleId}`);
      else if (founded !== undefined && !founded.has(rule.recipientResidentId))
        fail(`unknown-resident:transfer:${rule.ruleId}:${rule.recipientResidentId}`);
    }
  }
}
