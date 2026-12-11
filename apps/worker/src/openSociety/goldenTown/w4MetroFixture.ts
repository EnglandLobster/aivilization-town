/**
 * The W4 golden-town v5 fixture (W4 Wave 0, RFC W4 §9 金样城 v5): 30 people in five districts.
 *
 * It is a scripted fixture, never a live town and never a claim about scale. The generator is pure
 * and clock-free: the same JSON comes out on every run, and `w4MetroFixture.test.ts` opens the
 * committed snapshot in `specs/data/w4-metro/` once and compares it with the generator. Golden town
 * v4 is not edited: this document records its digest, keeps its 24 people (its three districts
 * mapped onto the metro's old core, west and east), appends three CBD and three south residents and
 * lays out the W4 institutions every block's beats use: the public town bank, commercial banks A
 * and B (one officer each), one enterprise with three branches (old core, west, CBD), a clinic
 * (west) and a hospital (south), a primary school, a middle school and a vocational college, the
 * CBD and west district offices, and a constitution carrying the `property-holding` tax base.
 *
 * The beats are not in the snapshot: each block writes its own in `w4{Banking,Metro,Brain}Beats.ts`,
 * so no two blocks ever edit one file.
 */
import { canonicalJsonDigest } from '@aivilization/sim-core';
import { METRO_V4_DISTRICTS, type MetroV4DistrictId } from '@aivilization/content/metro2024V4';
import { W4_FEATURE_KEYS, type W4FeatureKey } from '../featureRegistry';
import type { W2aPerson } from './w2aCountyFixture';
import { w3CountyFixture, type W3DistrictId } from './w3CountyFixture';

export const W4_METRO_FIXTURE_VERSION = 'w4-metro-fixture-v1' as const;

export type W4DistrictAssignment = {
  readonly districtId: MetroV4DistrictId;
  readonly name: string;
  readonly function: (typeof METRO_V4_DISTRICTS)[number]['function'];
  readonly memberIds: readonly string[];
};

export type W4FixturePlace = {
  readonly placeId: string;
  readonly districtId: MetroV4DistrictId;
  readonly use: string;
};

export type W4MetroFixture = {
  readonly version: typeof W4_METRO_FIXTURE_VERSION;
  readonly evidence: 'scripted-fixture';
  readonly seed: string;
  readonly definitionId: 'metro-town-2024-v4';
  readonly base: {
    readonly fixtureVersion: 'w3-county-fixture-v1';
    readonly digest: string;
    readonly people: number;
  };
  readonly people: readonly W2aPerson[];
  readonly districts: readonly W4DistrictAssignment[];
  readonly places: readonly W4FixturePlace[];
  readonly institutions: {
    readonly publicTownBank: { readonly placeId: string };
    readonly commercialBanks: readonly {
      readonly bankId: string;
      readonly name: string;
      readonly headOfficePlaceId: string;
      readonly branchPlaceIds: readonly string[];
      readonly officerId: string;
    }[];
    readonly multiBranchEnterprise: {
      readonly enterpriseId: string;
      readonly branches: readonly { readonly branchId: string; readonly placeId: string }[];
    };
    readonly care: readonly { readonly tier: 'clinic' | 'hospital'; readonly placeId: string }[];
    readonly schooling: readonly {
      readonly tier: 'primary' | 'middle' | 'vocational';
      readonly placeId: string;
    }[];
    readonly districtOffices: readonly {
      readonly officeId: string;
      readonly componentId: string;
      readonly districtId: MetroV4DistrictId;
      readonly holderId: string;
    }[];
    readonly constitutionTaxBases: readonly string[];
  };
  readonly clauses: readonly { readonly key: W4FeatureKey; readonly present: true }[];
  readonly beatFiles: readonly string[];
  readonly nameTables: {
    readonly goods: readonly string[];
    readonly occupations: readonly string[];
    readonly places: readonly string[];
  };
};

/** Golden town v4's three districts become the metro's old core, west and east. */
const V4_DISTRICT_MAP: Readonly<Record<W3DistrictId, MetroV4DistrictId>> = {
  'district-old-town-center': 'district-old-core',
  'district-west-residential': 'district-west-residential',
  'district-east-industrial-logistics': 'district-east-industrial-logistics',
};

/** The six people the metro adds: three in the CBD, three in the south new town. */
const ADDED: readonly (W2aPerson & { readonly districtId: MetroV4DistrictId })[] = [
  {
    id: 'r-qian-hangyuan',
    displayName: '钱行员',
    householdId: 'hh-qian-cbd',
    ageDays: 14_600,
    lifeStage: 'adult',
    brain: 'full',
    retired: false,
    role: '银行职员',
    employerId: 'e-bank-a',
    placeId: 'cbd-bank-a-head',
    districtId: 'district-cbd',
  },
  {
    id: 'r-he-xindai',
    displayName: '何信贷',
    householdId: 'hh-he-cbd',
    ageDays: 12_775,
    lifeStage: 'adult',
    brain: 'full',
    retired: false,
    role: '银行职员',
    employerId: 'e-bank-b',
    placeId: 'cbd-bank-b-head',
    districtId: 'district-cbd',
  },
  {
    id: 'r-ma-dian',
    displayName: '马店长',
    householdId: 'hh-ma-cbd',
    ageDays: 13_870,
    lifeStage: 'adult',
    brain: 'full',
    retired: false,
    role: '分店经理',
    employerId: 'e-noodle',
    placeId: 'cbd-noodle-branch',
    districtId: 'district-cbd',
  },
  {
    id: 'r-xu-yisheng',
    displayName: '许医生',
    householdId: 'hh-xu-south',
    ageDays: 15_330,
    lifeStage: 'adult',
    brain: 'full',
    retired: false,
    role: '医生',
    employerId: 'e-hospital',
    placeId: 'south-hospital',
    districtId: 'district-south-science-education',
  },
  {
    id: 'r-lu-jiaoshi',
    displayName: '陆教师',
    householdId: 'hh-lu-south',
    ageDays: 16_060,
    lifeStage: 'adult',
    brain: 'full',
    retired: false,
    role: '职教教师',
    employerId: 'e-vocational',
    placeId: 'south-vocational',
    districtId: 'district-south-science-education',
  },
  {
    id: 'r-tang-xuesheng',
    displayName: '唐学生',
    householdId: 'hh-lu-south',
    ageDays: 6_205,
    lifeStage: 'adolescent',
    brain: 'full',
    retired: false,
    role: '学生',
    placeId: 'south-vocational',
    districtId: 'district-south-science-education',
  },
];

/** The places the W4 institutions stand on (the v4 places keep their ids). */
const PLACES: readonly W4FixturePlace[] = [
  { placeId: 'old-core-town-bank', districtId: 'district-old-core', use: 'public-town-bank' },
  { placeId: 'noodle-shop', districtId: 'district-old-core', use: 'enterprise-branch' },
  { placeId: 'school', districtId: 'district-old-core', use: 'primary-school' },
  { placeId: 'cbd-bank-a-head', districtId: 'district-cbd', use: 'commercial-bank-head-office' },
  { placeId: 'cbd-bank-b-head', districtId: 'district-cbd', use: 'commercial-bank-head-office' },
  { placeId: 'cbd-noodle-branch', districtId: 'district-cbd', use: 'enterprise-branch' },
  { placeId: 'cbd-district-office', districtId: 'district-cbd', use: 'district-office' },
  {
    placeId: 'west-bank-a-branch',
    districtId: 'district-west-residential',
    use: 'commercial-bank-branch',
  },
  {
    placeId: 'west-noodle-branch',
    districtId: 'district-west-residential',
    use: 'enterprise-branch',
  },
  { placeId: 'west-clinic', districtId: 'district-west-residential', use: 'clinic' },
  { placeId: 'west-middle-school', districtId: 'district-west-residential', use: 'middle-school' },
  {
    placeId: 'west-district-office',
    districtId: 'district-west-residential',
    use: 'district-office',
  },
  { placeId: 'south-hospital', districtId: 'district-south-science-education', use: 'hospital' },
  {
    placeId: 'south-vocational',
    districtId: 'district-south-science-education',
    use: 'vocational-college',
  },
];

/** Deterministic golden-town v5. The v4 people are copied as data; no clock, no randomness. */
export function w4MetroFixture(): W4MetroFixture {
  const base = w3CountyFixture();
  const people: W2aPerson[] = [
    ...base.people,
    ...ADDED.map(({ districtId: _districtId, ...person }) => {
      void _districtId;
      return person;
    }),
  ];
  const districts = METRO_V4_DISTRICTS.map((district) => ({
    districtId: district.districtId,
    name: district.name,
    function: district.function,
    memberIds: [
      ...base.districts
        .filter((assignment) => V4_DISTRICT_MAP[assignment.districtId] === district.districtId)
        .flatMap((assignment) => assignment.memberIds),
      ...ADDED.filter((person) => person.districtId === district.districtId).map(
        (person) => person.id,
      ),
    ],
  }));
  const addedOccupations = ADDED.map((person) => person.role).filter(
    (role) => role !== '学生' && !base.nameTables.occupations.includes(role),
  );
  return {
    version: W4_METRO_FIXTURE_VERSION,
    evidence: 'scripted-fixture',
    seed: 'metro-2024-v4-seed-1',
    definitionId: 'metro-town-2024-v4',
    base: {
      fixtureVersion: base.version,
      digest: canonicalJsonDigest(base),
      people: base.people.length,
    },
    people,
    districts,
    places: PLACES,
    institutions: {
      publicTownBank: { placeId: 'old-core-town-bank' },
      commercialBanks: [
        {
          bankId: 'bank-a',
          name: '商业银行甲',
          headOfficePlaceId: 'cbd-bank-a-head',
          branchPlaceIds: ['west-bank-a-branch'],
          officerId: 'r-qian-hangyuan',
        },
        {
          bankId: 'bank-b',
          name: '商业银行乙',
          headOfficePlaceId: 'cbd-bank-b-head',
          branchPlaceIds: [],
          officerId: 'r-he-xindai',
        },
      ],
      multiBranchEnterprise: {
        enterpriseId: 'e-noodle',
        branches: [
          { branchId: 'branch-old-core', placeId: 'noodle-shop' },
          { branchId: 'branch-west', placeId: 'west-noodle-branch' },
          { branchId: 'branch-cbd', placeId: 'cbd-noodle-branch' },
        ],
      },
      care: [
        { tier: 'clinic', placeId: 'west-clinic' },
        { tier: 'hospital', placeId: 'south-hospital' },
      ],
      schooling: [
        { tier: 'primary', placeId: 'school' },
        { tier: 'middle', placeId: 'west-middle-school' },
        { tier: 'vocational', placeId: 'south-vocational' },
      ],
      districtOffices: [
        {
          officeId: 'office-district-cbd',
          componentId: 'institution-district-cbd',
          districtId: 'district-cbd',
          holderId: 'r-ma-dian',
        },
        {
          officeId: 'office-district-west',
          componentId: 'institution-district-west',
          districtId: 'district-west-residential',
          holderId: 'r-zhao-gongzhi',
        },
      ],
      constitutionTaxBases: ['wages', 'sector-sales', 'land-rent', 'property-holding'],
    },
    clauses: W4_FEATURE_KEYS.map((key) => ({ key, present: true })),
    beatFiles: ['w4BankingBeats.ts', 'w4MetroBeats.ts', 'w4BrainBeats.ts'],
    nameTables: {
      goods: base.nameTables.goods,
      occupations: [...base.nameTables.occupations, ...new Set(addedOccupations)],
      places: [
        ...base.nameTables.places,
        ...PLACES.map((place) => place.placeId).filter(
          (id) => !base.nameTables.places.includes(id),
        ),
      ],
    },
  };
}

/** The W4 name tables the content-name scan must cover. */
export const W4_DEFINITION_NAME_TABLES = w4MetroFixture().nameTables;
