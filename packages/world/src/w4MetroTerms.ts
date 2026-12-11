/**
 * W4 block Ⅱ's definition clauses: `w4.metro` (W4 Wave 0, RFC W4 §3 and §6 S2).
 *
 * Tax collection, tiered public services, multi-branch enterprises and district administration.
 * Every sub-clause is optional. Block Ⅱ owns this file after Wave 0 and only appends optional
 * fields.
 */
import {
  assertDistrictAdministrationTerms,
  assertTaxCollectionTerms,
  type DistrictAdministrationTerms,
  type TaxCollectionTerms,
} from '@aivilization/governance';
import {
  assertTieredPublicServicesTerms,
  tieredPublicServicesGoods,
  type TieredPublicServicesTerms,
} from '@aivilization/society';
import {
  assertMultiBranchEnterpriseTerms,
  type MultiBranchEnterpriseTerms,
} from '@aivilization/enterprise';

export type W4MetroTerms = {
  readonly tax?: TaxCollectionTerms;
  readonly publicServices?: TieredPublicServicesTerms;
  readonly branches?: MultiBranchEnterpriseTerms;
  readonly districtAdmin?: DistrictAdministrationTerms;
  /**
   * Block Ⅱ (append-only): the metro's opening private and public-facility operators, materialised
   * at founding as ordinary enterprises (their cash enters the money supply as founding endowment).
   * Data only; it enables no key.
   */
  readonly openingSector?: MetroOpeningSectorTerms;
};

export const METRO_OPENING_SECTOR_VERSION = 'metro-opening-sector-v1' as const;

/** One opening enterprise: owner, the occupation it runs on, its premises, cash, stock and staff. */
export type MetroOpeningEnterprise = {
  readonly enterpriseId: string;
  readonly name: string;
  readonly ownerId: string;
  readonly occupationName: string;
  readonly placeId: string;
  readonly balance: number;
  readonly inventory: Readonly<Record<string, number>>;
  /** Residents who work there from the opening (their job is the occupation). */
  readonly employeeIds: readonly string[];
};

export type MetroOpeningSectorTerms = {
  readonly version: typeof METRO_OPENING_SECTOR_VERSION;
  readonly enterprises: readonly MetroOpeningEnterprise[];
};

export const W4_METRO_KEYS = [
  'tax',
  'publicServices',
  'branches',
  'districtAdmin',
  'openingSector',
] as const satisfies readonly (keyof W4MetroTerms)[];

/** Throws `<detail>` on a malformed opening sector. */
export function assertMetroOpeningSectorTerms(terms: MetroOpeningSectorTerms): void {
  if (!isRecord(terms) || terms.version !== METRO_OPENING_SECTOR_VERSION)
    throw new Error('version');
  if (!Array.isArray(terms.enterprises)) throw new Error('enterprises');
  const ids = new Set<string>();
  const employed = new Set<string>();
  const name = (value: unknown): value is string =>
    typeof value === 'string' && value.trim() === value && value.length > 0;
  for (const enterprise of terms.enterprises) {
    if (!isRecord(enterprise) || !name(enterprise.enterpriseId) || ids.has(enterprise.enterpriseId))
      throw new Error('enterprise');
    ids.add(enterprise.enterpriseId);
    const at = `:${enterprise.enterpriseId}`;
    if (
      !name(enterprise.name) ||
      !name(enterprise.ownerId) ||
      !name(enterprise.occupationName) ||
      !name(enterprise.placeId)
    )
      throw new Error(`identity${at}`);
    if (
      !(
        typeof enterprise.balance === 'number' &&
        Number.isFinite(enterprise.balance) &&
        enterprise.balance >= 0
      )
    )
      throw new Error(`balance${at}`);
    if (
      !isRecord(enterprise.inventory) ||
      !Object.entries(enterprise.inventory).every(
        ([good, quantity]) =>
          name(good) && typeof quantity === 'number' && Number.isFinite(quantity) && quantity >= 0,
      )
    )
      throw new Error(`inventory${at}`);
    if (!Array.isArray(enterprise.employeeIds) || !enterprise.employeeIds.every(name))
      throw new Error(`employees${at}`);
    // One opening job per resident: the opening never double-books a person.
    for (const employee of enterprise.employeeIds) {
      if (employed.has(employee)) throw new Error(`employed-twice:${employee}`);
      employed.add(employee);
    }
  }
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Throws `<sub-clause>:<detail>`; the caller prefixes `invalid-w4-terms:metro:`. */
export function assertW4MetroTerms(terms: W4MetroTerms): void {
  if (!isRecord(terms)) throw new Error('shape');
  for (const key of Object.keys(terms))
    if (!(W4_METRO_KEYS as readonly string[]).includes(key)) throw new Error(`unknown:${key}`);
  const part = (name: string, assert: () => void) => {
    try {
      assert();
    } catch (error) {
      throw new Error(`${name}:${error instanceof Error ? error.message : String(error)}`);
    }
  };
  if (terms.tax !== undefined) part('tax', () => assertTaxCollectionTerms(terms.tax!));
  if (terms.publicServices !== undefined)
    part('publicServices', () => assertTieredPublicServicesTerms(terms.publicServices!));
  if (terms.branches !== undefined)
    part('branches', () => assertMultiBranchEnterpriseTerms(terms.branches!));
  if (terms.districtAdmin !== undefined)
    part('districtAdmin', () => assertDistrictAdministrationTerms(terms.districtAdmin!));
  if (terms.openingSector !== undefined)
    part('openingSector', () => assertMetroOpeningSectorTerms(terms.openingSector!));
}

/** Goods the metro clauses name: the consumables of every service tier and the opening stock. */
export function w4MetroNamedGoods(terms: W4MetroTerms): string[] {
  return [
    ...new Set([
      ...(terms.publicServices === undefined
        ? []
        : tieredPublicServicesGoods(terms.publicServices)),
      ...(terms.openingSector?.enterprises ?? []).flatMap((enterprise) =>
        Object.keys(enterprise.inventory),
      ),
    ]),
  ];
}
