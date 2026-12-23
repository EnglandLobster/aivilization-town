/**
 * The W1 contract part of a town definition (Wave 0): every new clause a later W1 track needs,
 * composed from the context that owns it. It is one optional key beside the existing parts, so a
 * pre-W1 definition carries nothing here and its digest is unchanged (AGENTS.md §6).
 *
 * This file is composition plus cross-part validation only. The mechanism behind each clause is
 * code plus a policy version; the values here are definition.
 */
import {
  assertDefinitionTransferSchedule,
  assertOutsidePortTerms,
  assertSectorTaxSchedule,
  type DefinitionTransferSchedule,
  type OutsidePortTerms,
  type SectorTaxSchedule,
} from '@aivilization/economy';
import { assertDiningServiceCatalog, type DiningServiceCatalog } from '@aivilization/commerce';
import {
  assertProcessRecipeCatalog,
  type ProcessRecipeCatalog,
  type ProcessRecipe,
} from '@aivilization/materials';
import {
  assertLandParcel,
  assertLeaseTerms,
  assertPremisesCapacityTermsV2,
  type LandParcel,
  type LeaseTerms,
  type ShopfrontTerms,
  type PremisesCapacityTermsV2,
} from '@aivilization/premises';
import type { TownDefinition } from './townDefinition';

/** A lease and the parcel it holds, as founding data. */
export type LandTenureTerms = {
  readonly version: 'land-tenure-v1';
  readonly parcels: readonly LandParcel[];
  readonly leases: readonly LeaseTerms[];
  /** The town's shops to let. A workplace that is neither here nor a resident's is public. */
  readonly shopfronts?: readonly ShopfrontTerms[];
};

/** One sector's opening assets and liabilities; magnitudes, never a signed balance. */
export type OpeningBalanceAccount = {
  readonly sector: 'household' | 'enterprise' | 'treasury' | 'bank' | 'outside';
  readonly cash: number;
  readonly deposits: number;
  readonly loansReceivable: number;
  readonly loansPayable: number;
  readonly inventoryValue: number;
  readonly fixedCapitalValue: number;
};

/** The county slice's opening balance sheet: the shape a calibration reports against. */
export type OpeningBalanceSheet = {
  readonly version: 'opening-balance-sheet-v1';
  readonly currency: string;
  readonly accounts: readonly OpeningBalanceAccount[];
};

/**
 * A definition may declare that `init` must refuse it unless `definition-audit-v2` reports zero
 * errors. Absent means the audit only reports, so v0 and every old profile are never blocked.
 */
export type DefinitionAuditGate = {
  readonly version: 'definition-audit-v2';
  readonly requireZeroErrors: true;
};

/** Every W1 clause a definition may carry. */
export type W1Terms = {
  readonly production: ProcessRecipeCatalog;
  readonly capacity: PremisesCapacityTermsV2;
  readonly land: LandTenureTerms;
  readonly port: OutsidePortTerms;
  readonly transfers: DefinitionTransferSchedule;
  readonly sectorTax: SectorTaxSchedule;
  /** The meals the town serves and the experience attributes each one carries (Track B). */
  readonly dining?: DiningServiceCatalog;
  readonly openingBalanceSheet: OpeningBalanceSheet;
  readonly auditGate?: DefinitionAuditGate;
};

const W1_KEYS = [
  'production',
  'capacity',
  'land',
  'port',
  'transfers',
  'sectorTax',
  'dining',
  'openingBalanceSheet',
  'auditGate',
] as const satisfies readonly (keyof W1Terms)[];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const nonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

/** Throws `invalid-opening-balance-sheet:<detail>`. */
export function assertOpeningBalanceSheet(sheet: OpeningBalanceSheet): void {
  if (!isRecord(sheet)) throw new Error('invalid-opening-balance-sheet:shape');
  if (sheet.version !== 'opening-balance-sheet-v1')
    throw new Error(`invalid-opening-balance-sheet:version:${String(sheet.version)}`);
  if (!isName(sheet.currency)) throw new Error('invalid-opening-balance-sheet:currency');
  if (!isArrayOf<OpeningBalanceAccount>(sheet.accounts) || sheet.accounts.length === 0)
    throw new Error('invalid-opening-balance-sheet:accounts');
  const sectors = new Set<string>();
  for (const account of sheet.accounts) {
    if (!isRecord(account)) throw new Error('invalid-opening-balance-sheet:account');
    const sector: unknown = account.sector;
    if (
      typeof sector !== 'string' ||
      !['household', 'enterprise', 'treasury', 'bank', 'outside'].includes(sector)
    )
      throw new Error(`invalid-opening-balance-sheet:sector:${String(sector)}`);
    if (sectors.has(sector))
      throw new Error(`invalid-opening-balance-sheet:duplicate-sector:${sector}`);
    sectors.add(sector);
    for (const field of [
      'cash',
      'deposits',
      'loansReceivable',
      'loansPayable',
      'inventoryValue',
      'fixedCapitalValue',
    ] as const)
      if (!nonNegative(account[field]))
        throw new Error(`invalid-opening-balance-sheet:${field}:${String(account.sector)}`);
  }
}

/** Throws `invalid-w1-terms:<detail>`. */
export function assertW1Terms(terms: W1Terms): void {
  if (!isRecord(terms)) throw new Error('invalid-w1-terms:shape');
  for (const key of Object.keys(terms))
    if (!(W1_KEYS as readonly string[]).includes(key))
      throw new Error(`invalid-w1-terms:unknown:${key}`);
  const part = (name: string, assert: () => void) => {
    try {
      assert();
    } catch (error) {
      throw new Error(
        `invalid-w1-terms:${name}:${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };

  part('production', () => assertProcessRecipeCatalog(terms.production));
  part('capacity', () => assertPremisesCapacityTermsV2(terms.capacity));

  part('land', () => {
    if (!isRecord(terms.land) || terms.land.version !== 'land-tenure-v1')
      throw new Error('version');
    if (!isArrayOf<LandParcel>(terms.land.parcels) || !isArrayOf<LeaseTerms>(terms.land.leases))
      throw new Error('arrays');
    const parcelIds = new Set(terms.land.parcels.map((parcel) => parcel.parcelId));
    for (const parcel of terms.land.parcels) assertLandParcel(parcel);
    for (const lease of terms.land.leases) {
      assertLeaseTerms(lease);
      if (!parcelIds.has(lease.parcelId)) throw new Error(`unknown-parcel:${lease.parcelId}`);
    }
    const places = new Set<string>();
    for (const { placeId, parcelId, rentPerPeriod } of terms.land.shopfronts ?? []) {
      if (!parcelIds.has(parcelId)) throw new Error(`shopfront-unknown-parcel:${parcelId}`);
      if (places.has(placeId)) throw new Error(`shopfront-twice:${placeId}`);
      places.add(placeId);
      if (!Number.isSafeInteger(rentPerPeriod) || rentPerPeriod <= 0)
        throw new Error(`shopfront-rent:${placeId}`);
    }
  });

  part('port', () => assertOutsidePortTerms(terms.port));
  part('transfers', () => assertDefinitionTransferSchedule(terms.transfers));
  part('sectorTax', () => assertSectorTaxSchedule(terms.sectorTax));
  if (terms.dining !== undefined)
    part('dining', () => {
      assertDiningServiceCatalog(terms.dining!);
      const processIds = new Set(terms.production.recipes.map((recipe) => recipe.id));
      for (const meal of terms.dining!.meals) {
        if (!processIds.has(meal.processId)) throw new Error(`unknown-process:${meal.processId}`);
      }
    });
  part('openingBalanceSheet', () => assertOpeningBalanceSheet(terms.openingBalanceSheet));
  if (terms.auditGate !== undefined)
    part('auditGate', () => {
      const gate = terms.auditGate;
      if (!isRecord(gate) || gate.version !== 'definition-audit-v2') throw new Error('version');
      if (gate.requireZeroErrors !== true) throw new Error('require-zero-errors');
    });
}

/** True when the definition asks `init` to refuse a non-zero-error audit. */
export function definitionDeclaresAuditGate(terms: W1Terms | undefined): boolean {
  return terms?.auditGate !== undefined;
}

/** Every good the W1 clauses name (for the town definition's cross-part check). */
export function w1NamedGoods(terms: W1Terms): string[] {
  return [
    ...new Set([
      ...terms.production.recipes.flatMap((recipe: ProcessRecipe) => [
        ...Object.keys(recipe.inputs),
        ...Object.keys(recipe.outputs),
        ...Object.keys(recipe.byproducts),
        ...recipe.tools.map((tool) => tool.commodity),
      ]),
      ...terms.port.goods.map((good) => good.commodity),
      ...(terms.dining?.meals.map((meal) => meal.outputCommodity) ?? []),
    ]),
  ];
}

/**
 * The time-slot lane count a W1 definition gives one process station. A station names either a
 * facility kind directly, or a place whose type is a facility kind (`spatial.places[].type`); the
 * relation is the definition's own data, so no facility or place is named in code. `undefined`
 * means the definition gives the station no time-slot bound.
 */
export function w1StationSlotsOf(
  definition: Pick<TownDefinition, 'w1' | 'spatial'>,
): (stationId: string) => number | undefined {
  const facilities = definition.w1?.capacity.facilities ?? [];
  const placeType = new Map<string, string>(
    definition.spatial.layout === 'explicit-areas'
      ? definition.spatial.places.map((place) => [place.locationId, place.type])
      : [],
  );
  return (stationId) => {
    const kind = facilities.some((facility) => facility.kind === stationId)
      ? stationId
      : placeType.get(stationId);
    const facility =
      kind === undefined ? undefined : facilities.find((entry) => entry.kind === kind);
    return facility?.capacity.semantics === 'time-slot' ? facility.capacity.slots : undefined;
  };
}
