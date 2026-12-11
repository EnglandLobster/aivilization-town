/**
 * `metro-town-2024-v4` scale table (W4 Wave 0, RFC W4 §9 规模表).
 *
 * Each (N, seed) pair is one immutable definition; the canonical slice is N = 500 with the default
 * seed. Data only: what the opening generator lays out at each size. N = 500 is the only size a
 * `pnpm check` test founds-checks; 1,000 runs in `verify:metro`; 3,000 and 10,000 only in the
 * benchmark.
 */
import { deepFreeze } from '../deepFreeze';

export const METRO_V4_SUPPORTED_SIZES = [500, 1_000, 3_000, 10_000] as const;
export type MetroV4Size = (typeof METRO_V4_SUPPORTED_SIZES)[number];

export type MetroV4ScaleRow = {
  readonly n: MetroV4Size;
  readonly places: number;
  readonly enterprises: number;
  readonly multiBranchEnterprises: number;
  readonly commercialBanks: number;
  readonly clinics: number;
  readonly hospitals: number;
  readonly primarySchools: number;
  readonly middleSchools: number;
  readonly vocationalColleges: number;
  readonly researchInstitutes: number;
  /** How far a size enters the gates (RFC W4 §9, §11 C5). */
  readonly gate: 'founding-check' | 'verify-metro' | 'benchmark-only';
};

export const METRO_V4_SCALE_TABLE: readonly MetroV4ScaleRow[] = deepFreeze([
  {
    n: 500,
    places: 90,
    enterprises: 80,
    multiBranchEnterprises: 3,
    commercialBanks: 2,
    clinics: 3,
    hospitals: 1,
    primarySchools: 2,
    middleSchools: 1,
    vocationalColleges: 1,
    researchInstitutes: 1,
    gate: 'founding-check',
  },
  {
    n: 1_000,
    places: 150,
    enterprises: 160,
    multiBranchEnterprises: 6,
    commercialBanks: 2,
    clinics: 5,
    hospitals: 1,
    primarySchools: 3,
    middleSchools: 2,
    vocationalColleges: 1,
    researchInstitutes: 1,
    gate: 'verify-metro',
  },
  {
    n: 3_000,
    places: 360,
    enterprises: 480,
    multiBranchEnterprises: 15,
    commercialBanks: 3,
    clinics: 12,
    hospitals: 2,
    primarySchools: 8,
    middleSchools: 4,
    vocationalColleges: 1,
    researchInstitutes: 1,
    gate: 'benchmark-only',
  },
  {
    n: 10_000,
    places: 1_000,
    enterprises: 1_600,
    multiBranchEnterprises: 40,
    commercialBanks: 4,
    clinics: 36,
    hospitals: 5,
    primarySchools: 24,
    middleSchools: 12,
    vocationalColleges: 2,
    researchInstitutes: 2,
    gate: 'benchmark-only',
  },
] satisfies readonly MetroV4ScaleRow[]);

export function isMetroV4Size(n: number): n is MetroV4Size {
  return (METRO_V4_SUPPORTED_SIZES as readonly number[]).includes(n);
}

/** The row for one size; an unsupported size is refused by name. */
export function metroV4ScaleRow(n: number): MetroV4ScaleRow {
  const row = METRO_V4_SCALE_TABLE.find((candidate) => candidate.n === n);
  if (row === undefined) throw new Error(`metro-v4-unsupported-size:${n}`);
  return row;
}
