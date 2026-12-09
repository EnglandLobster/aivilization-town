/**
 * The W2a contract part of a town definition (Wave 0). One optional `w2` key beside the existing
 * parts, so v0 and `county-town-2024-v1` bytes never change (AGENTS.md §6). Every clause is
 * composed from the context that owns it; this file validates what crosses those parts.
 *
 * This is composition only. Each value is definition data; the mechanism behind it is code plus a
 * policy version, supplied by a later track.
 */
import {
  assertHedonicPricing,
  attributeSpaceNamedGoods,
  assertAttributeSpaceTerms,
  type AttributeSpaceTerms,
  type HedonicPricing,
} from '@aivilization/economy';
import { assertSectorTaxScheduleV2, type SectorTaxScheduleV2 } from '@aivilization/economy';
import {
  assertCharterKernel,
  assertDirectiveScope,
  type CharterKernel,
  type DirectiveScope,
} from '@aivilization/authority';
import {
  assertCombinationLaw,
  assertWasteStockTerms,
  type CombinationLaw,
  type WasteStockTerms,
} from '@aivilization/materials';
import {
  assertBuiltStockTerms,
  assertEnvironmentFieldTerms,
  assertUtilityNetworkTerms,
  type BuiltStockTerms,
  type EnvironmentFieldTerms,
  type UtilityNetworkTerms,
} from '@aivilization/premises';
import {
  assertInterruptFilterPreferences,
  type InterruptFilterPreferences,
} from '@aivilization/society';
import {
  assertLifeCourseTerms,
  assertSkillTiersV2Terms,
  assertVisitorIdentity,
  type LifeCourseTerms,
  type SkillTiersV2Terms,
  type VisitorIdentity,
} from '@aivilization/society';
import { assertPartnershipTerms, type PartnershipTerms } from '@aivilization/enterprise';
import { assertLowCashReminderPolicy, type LowCashReminderPolicy } from '@aivilization/enterprise';
import { assertGuaranteeTerms, type GuaranteeTerms } from '@aivilization/credit';
import {
  assertPresenceServiceCatalogV2,
  type PresenceServiceCatalogV2,
} from '@aivilization/commerce';

/** Every W2a clause a definition may carry. */
export type W2Terms = {
  readonly attributeSpace: AttributeSpaceTerms;
  readonly hedonicPricing: HedonicPricing;
  readonly combinationLaws: readonly CombinationLaw[];
  readonly charter: CharterKernel;
  readonly directiveScope: DirectiveScope;
  readonly builtStock: BuiltStockTerms;
  readonly lifeCourse: LifeCourseTerms;
  readonly skillTiers: SkillTiersV2Terms;
  readonly partnership: PartnershipTerms;
  readonly guarantee: GuaranteeTerms;
  readonly presenceService: PresenceServiceCatalogV2;
  readonly visitors: readonly VisitorIdentity[];
  readonly utilityNetwork: UtilityNetworkTerms;
  readonly environmentField: EnvironmentFieldTerms;
  readonly wasteStock: WasteStockTerms;
  readonly sectorTax: SectorTaxScheduleV2;
  readonly interruptFilter: InterruptFilterPreferences;
  readonly lowCashReminder: LowCashReminderPolicy;
};

const W2_KEYS = [
  'attributeSpace',
  'hedonicPricing',
  'combinationLaws',
  'charter',
  'directiveScope',
  'builtStock',
  'lifeCourse',
  'skillTiers',
  'partnership',
  'guarantee',
  'presenceService',
  'visitors',
  'utilityNetwork',
  'environmentField',
  'wasteStock',
  'sectorTax',
  'interruptFilter',
  'lowCashReminder',
] as const satisfies readonly (keyof W2Terms)[];

const isRecord = <T>(value: T): value is T =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** Throws `invalid-w2-terms:<detail>`. */
export function assertW2Terms(terms: W2Terms): void {
  if (!isRecord(terms)) throw new Error('invalid-w2-terms:shape');
  for (const key of Object.keys(terms))
    if (!(W2_KEYS as readonly string[]).includes(key))
      throw new Error(`invalid-w2-terms:unknown:${key}`);
  const part = (name: string, assert: () => void) => {
    try {
      assert();
    } catch (error) {
      throw new Error(
        `invalid-w2-terms:${name}:${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };

  part('attributeSpace', () => assertAttributeSpaceTerms(terms.attributeSpace));
  part('hedonicPricing', () => {
    assertHedonicPricing(terms.hedonicPricing);
    const dimensionIds = new Set(terms.attributeSpace.dimensions.map((dimension) => dimension.id));
    for (const term of terms.hedonicPricing.terms)
      if (!dimensionIds.has(term.dimensionId))
        throw new Error(`unknown-dimension:${term.dimensionId}`);
  });
  part('combinationLaws', () => {
    if (!isArrayOf(terms.combinationLaws) || terms.combinationLaws.length === 0)
      throw new Error('laws');
    const lawIds = new Set<string>();
    const points = new Set(terms.attributeSpace.points.map((point) => point.commodity));
    for (const law of terms.combinationLaws) {
      assertCombinationLaw(law);
      if (lawIds.has(law.lawId)) throw new Error(`duplicate:${law.lawId}`);
      lawIds.add(law.lawId);
      if (!points.has(law.outputCommodity))
        throw new Error(`unknown-output-point:${law.outputCommodity}`);
    }
  });
  part('charter', () => assertCharterKernel(terms.charter));
  part('directiveScope', () => assertDirectiveScope(terms.directiveScope));
  part('builtStock', () => assertBuiltStockTerms(terms.builtStock));
  part('lifeCourse', () => assertLifeCourseTerms(terms.lifeCourse));
  part('skillTiers', () => assertSkillTiersV2Terms(terms.skillTiers));
  part('partnership', () => assertPartnershipTerms(terms.partnership));
  part('guarantee', () => assertGuaranteeTerms(terms.guarantee));
  part('presenceService', () => assertPresenceServiceCatalogV2(terms.presenceService));
  part('visitors', () => {
    if (!isArrayOf(terms.visitors)) throw new Error('visitors');
    const ids = new Set<string>();
    for (const visitor of terms.visitors) {
      assertVisitorIdentity(visitor);
      if (ids.has(visitor.visitorId)) throw new Error(`duplicate:${visitor.visitorId}`);
      ids.add(visitor.visitorId);
    }
  });
  part('utilityNetwork', () => assertUtilityNetworkTerms(terms.utilityNetwork));
  part('environmentField', () => assertEnvironmentFieldTerms(terms.environmentField));
  part('wasteStock', () => assertWasteStockTerms(terms.wasteStock));
  part('sectorTax', () => assertSectorTaxScheduleV2(terms.sectorTax));
  part('interruptFilter', () => assertInterruptFilterPreferences(terms.interruptFilter));
  part('lowCashReminder', () => assertLowCashReminderPolicy(terms.lowCashReminder));
}

/** Every good name the W2a clauses introduce (for the definition's cross-part check). */
export function w2NamedGoods(terms: W2Terms): string[] {
  return [
    ...new Set([
      ...attributeSpaceNamedGoods(terms.attributeSpace),
      ...terms.combinationLaws.flatMap((law) => [law.outputCommodity]),
      ...terms.builtStock.specs.flatMap((spec) => Object.keys(spec.materialCosts)),
      ...terms.utilityNetwork.carriers.map((carrier) => carrier.commodity),
      ...terms.wasteStock.stocks.map((stock) => stock.commodity),
    ]),
  ];
}

/** Every industry tag the W2a clauses introduce. */
export function w2IndustryTags(terms: W2Terms): string[] {
  return [
    ...new Set([
      ...terms.sectorTax.items.map((item) => item.industryTag),
      ...terms.directiveScope.industryTags,
      ...terms.skillTiers.apprenticeships.map((apprenticeship) => apprenticeship.industryTag),
    ]),
  ];
}

/** True when a W2a name is a non-empty, trimmed label; used by the golden fixture checks. */
export function isW2Name(value: unknown): value is string {
  return isName(value);
}
