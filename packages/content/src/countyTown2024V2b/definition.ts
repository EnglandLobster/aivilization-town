/**
 * `county-town-2024-v2b`: the county-v2 town with every W2b clause mounted (W2b closing).
 *
 * It is `county-town-2024-v2` for the same size and seed (same opening, firms, contracts, leases,
 * W1/W2a clauses, the deep outside-market pools and public posts of the W2a soak fixes) plus:
 * - the world-side W2b clauses (statistics, hazard, loss, insurance, adjudication, research,
 *   mastery, transfer, regenerating stock with its natural-stock binding, metered access);
 * - the information-side and read-side clauses as data (`w2b.information`), including the
 *   contact book with the ~8% newcomer cohort marked and the opening relations everyone else has;
 * - the commercial-freedom clause (custom venues, bundles with prepaid use-cards);
 * - one public woodlot parcel for the regenerating stock and one scrap good for loss facts.
 *
 * `contactBook: false` is the paired control arm of the W2b single-factor experiment: the same town
 * without `contact-book-v1` and `introductions-v1` (introductions only add book entries), so the
 * two arms differ in nothing else. Data only.
 */
import type { CommodityConfig } from '@aivilization/economy';
import type { TownDefinition, W2bTerms } from '@aivilization/world';
import { deepFreeze } from '../deepFreeze';
import {
  COUNTY_V2_DEFAULT_SEED,
  countyTownV2DefinitionOf,
  countyTownV2Opening,
  type CountyV2Size,
  type CountyV2Opening,
} from '../countyTown2024V2';
import { ESCROW_ADJUDICATOR_CLAUSE } from './clauses/adjudication';
import { ATTESTATIONS_CLAUSE } from './clauses/attestations';
import { CONDITION_SOURCES_CLAUSE } from './clauses/conditionSources';
import { CONTACT_BOOK_CLAUSE } from './clauses/contactBook';
import { CRAFT_MASTERY_CLAUSE } from './clauses/craftMastery';
import { ENCOUNTER_RECALL_CLAUSE } from './clauses/encounterRecall';
import { INTRODUCTIONS_CLAUSE } from './clauses/introductions';
import { INVENTION_REGISTRY_CLAUSE } from './clauses/inventionRegistry';
import { KNOWLEDGE_TRANSFER_CLAUSE } from './clauses/knowledgeTransfer';
import { METERED_ACCESS_CLAUSE } from './clauses/meteredAccess';
import { PLACE_NOTICES_CLAUSE } from './clauses/placeNotices';
import { RESEARCH_TRIALS_CLAUSE } from './clauses/researchTrials';
import { SOCIETY_REPORT_CLAUSE } from './clauses/societyReport';
import { SCOPED_VISIBILITY_CLAUSE } from './clauses/visibility';
import { COUNTY_V2B_W2B } from './w2b';

export const COUNTY_V2B_DEFINITION_ID = 'county-town-2024-v2b';

/** The public woodlot the regenerating stock is bound to (an added parcel, owned by the public). */
export const COUNTY_V2B_WOODLOT_PARCEL = 'parcel-commons-woodlot';

/** The scrap a fire leaves besides ash; not traded by the outside market. */
export const COUNTY_V2B_SCRAP_GOOD: CommodityConfig = {
  name: '废料',
  unit: '公斤',
  tier: 'SpecialReward',
  minResidentialTier: null,
  role: 'waste',
  source: 'county-town-2024-v2b loss facts (fire scrap)',
  priceCategory: 'non-food',
  marketed: false,
};

/** Custom venues: one seat per 2.5 m², at most 40 seats, a stay of at most four hours. */
export const COUNTY_V2B_CUSTOM_VENUE_TERMS = deepFreeze({
  version: 'custom-venue-v1' as const,
  areaPerSeat: 2.5,
  maximumSeats: 40,
  maximumStayMs: 4 * 3_600_000,
  recoveryRatePerHour: 0.6,
  maximumRecovery: 12,
  comfortWeight: 1,
  conditionWeight: 1,
});

/** Bundles: up to eight goods, cards of up to 30 uses valid for at most 180 days. */
export const COUNTY_V2B_BUNDLE_TERMS = deepFreeze({
  version: 'bundles-v1' as const,
  maxItems: 8,
  maxCardUses: 30,
  maxCardValidityMs: 180 * 86_400_000,
});

export type CountyV2bOptions = {
  /** Off: the control arm without the contact book and introductions. Default on. */
  readonly contactBook?: boolean;
};

/** A small deterministic string hash (FNV-1a, 32 bit) for the cohort draw. */
function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * The newcomer cohort: exactly round(households × bps / 10000) households, chosen by a seeded hash
 * of the household id, never by any trait of the people in it.
 */
export function countyV2bNewcomerHouseholds(
  households: readonly { readonly householdId: string }[],
  seed: string,
  bps: number = CONTACT_BOOK_CLAUSE.newcomerCohortBps,
): readonly string[] {
  const count = Math.round((households.length * bps) / 10_000);
  return [...households]
    .map((household) => ({
      id: household.householdId,
      rank: fnv1a(`${seed}:newcomer:${household.householdId}`),
    }))
    .sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id, 'en'))
    .slice(0, count)
    .map((entry) => entry.id)
    .sort((a, b) => a.localeCompare(b, 'en'));
}

/** The W2b part for one opening; the contact clauses only in the treatment arm. */
function w2bPart(
  opening: CountyV2Opening,
  seed: string,
  contactBook: boolean,
  definitionGoods: ReadonlySet<string>,
): W2bTerms {
  const newcomerHouseholds = countyV2bNewcomerHouseholds(opening.households, seed);
  const newcomers = new Set(
    opening.households
      .filter((household) => newcomerHouseholds.includes(household.householdId))
      .flatMap((household) => household.memberIds),
  );
  // Opening relations: people who already work for the same employer, unless either is a newcomer
  // (a newcomer's book holds only their own household).
  const byEmployer = new Map<string, string[]>();
  for (const contract of opening.employmentContracts) {
    const members = byEmployer.get(contract.employerId) ?? [];
    if (!members.includes(contract.employeeId)) members.push(contract.employeeId);
    byEmployer.set(contract.employerId, members);
  }
  const openingRelations: {
    readonly a: string;
    readonly b: string;
    readonly employerId: string;
  }[] = [];
  for (const [employerId, members] of [...byEmployer].sort(([a], [b]) =>
    a.localeCompare(b, 'en'),
  )) {
    const settled = members.filter((id) => !newcomers.has(id)).sort((a, b) => a.localeCompare(b));
    for (let i = 0; i < settled.length; i += 1)
      for (let j = i + 1; j < settled.length; j += 1)
        openingRelations.push({ a: settled[i]!, b: settled[j]!, employerId });
  }
  const information: NonNullable<W2bTerms['information']> = {
    'society-report-v1': SOCIETY_REPORT_CLAUSE,
    'attestations-v1': ATTESTATIONS_CLAUSE,
    'condition-sources-v2': CONDITION_SOURCES_CLAUSE,
    'scoped-visibility-v1': SCOPED_VISIBILITY_CLAUSE,
    'invention-registry-v1': INVENTION_REGISTRY_CLAUSE,
    ...(contactBook
      ? {
          'contact-book-v1': {
            ...CONTACT_BOOK_CLAUSE,
            newcomerHouseholdIds: newcomerHouseholds,
            newcomerResidentIds: [...newcomers].sort((a, b) => a.localeCompare(b, 'en')),
            openingRelations,
          },
          'introductions-v1': INTRODUCTIONS_CLAUSE,
        }
      : {}),
    'place-notices-v1': PLACE_NOTICES_CLAUSE,
    'encounter-recall-v1': ENCOUNTER_RECALL_CLAUSE,
  };
  const loss = COUNTY_V2B_W2B.loss!;
  return {
    ...COUNTY_V2B_W2B,
    // Only the replacement prices of goods this town has.
    loss: {
      ...loss,
      replacementPriceByCommodity: Object.fromEntries(
        Object.entries(loss.replacementPriceByCommodity).filter(([good]) =>
          definitionGoods.has(good),
        ),
      ),
    },
    adjudication: ESCROW_ADJUDICATOR_CLAUSE,
    researchTrials: RESEARCH_TRIALS_CLAUSE,
    craftMastery: CRAFT_MASTERY_CLAUSE,
    knowledgeTransfer: KNOWLEDGE_TRANSFER_CLAUSE,
    regeneratingStock: {
      version: 'regenerating-stock-v1',
      laws: [
        {
          version: 'regenerating-stock-v1',
          lawId: 'woodlot-standard',
          carryingCapacity: 400,
          criticalStock: 80,
          segments: [
            { fromStock: 80, dailyRecovery: 12 },
            { fromStock: 240, dailyRecovery: 6 },
            { fromStock: 340, dailyRecovery: 2 },
          ],
          maxDailyEffortYield: 8,
        },
      ],
    },
    naturalStock: {
      version: 'regenerating-stock-v1',
      bindings: [
        {
          version: 'regenerating-stock-v1',
          parcelId: COUNTY_V2B_WOODLOT_PARCEL,
          commodity: '原木',
          lawId: 'woodlot-standard',
          openingStock: 360,
        },
      ],
    },
    meteredAccess: METERED_ACCESS_CLAUSE,
    information,
    commerce: { customVenue: COUNTY_V2B_CUSTOM_VENUE_TERMS, bundles: COUNTY_V2B_BUNDLE_TERMS },
  };
}

/** The full v2b definition for one opening. */
export function countyTownV2bDefinitionFor(
  n: CountyV2Size,
  seed: string = COUNTY_V2_DEFAULT_SEED,
  options: CountyV2bOptions = {},
): TownDefinition {
  const contactBook = options.contactBook !== false;
  const isBase = n === 150 && seed === COUNTY_V2_DEFAULT_SEED;
  const id = `${COUNTY_V2B_DEFINITION_ID}${isBase ? '' : `:n${n}:${seed}`}${contactBook ? '' : ':no-contact-book'}`;
  return countyTownV2bDefinitionOf(countyTownV2Opening(n, seed), seed, id, contactBook);
}

/** The v2b definition on any opening transcript (see `countyTownV2DefinitionOf`). */
export function countyTownV2bDefinitionOf(
  opening: CountyV2Opening,
  seed: string,
  id: string,
  contactBook = true,
): TownDefinition {
  const base = countyTownV2DefinitionOf(opening, id);
  const goods = [...base.economy.goods.goods, COUNTY_V2B_SCRAP_GOOD];
  const w1 = base.w1!;
  return deepFreeze({
    ...base,
    id,
    economy: { ...base.economy, goods: { ...base.economy.goods, goods } },
    materials: {
      ...base.materials,
      goodIds: { ...base.materials.goodIds, [COUNTY_V2B_SCRAP_GOOD.name]: 'county-v2b-scrap' },
    },
    w1: {
      ...w1,
      land: {
        ...w1.land,
        parcels: [
          ...w1.land.parcels,
          {
            version: 'land-tenure-v1',
            parcelId: COUNTY_V2B_WOODLOT_PARCEL,
            owner: 'public',
            areaSqm: 20_000,
            use: 'commons',
          },
        ],
      },
    },
    w2b: w2bPart(opening, seed, contactBook, new Set(goods.map((good) => good.name))),
  });
}

/** The canonical slice: N=150, default seed, contact book on. */
export const COUNTY_TOWN_2024_V2B_DEFINITION: TownDefinition = countyTownV2bDefinitionFor(
  150,
  COUNTY_V2_DEFAULT_SEED,
);
