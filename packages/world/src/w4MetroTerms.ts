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
};

export const W4_METRO_KEYS = [
  'tax',
  'publicServices',
  'branches',
  'districtAdmin',
] as const satisfies readonly (keyof W4MetroTerms)[];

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
}

/** Goods the metro clauses name: the consumables of every service tier. */
export function w4MetroNamedGoods(terms: W4MetroTerms): string[] {
  return terms.publicServices === undefined
    ? []
    : [...tieredPublicServicesGoods(terms.publicServices)];
}
