/**
 * The county slice's opening generator: N=60/90/120 adults, their households, the private firms
 * already trading, their employees, leases, inventories, standing crops and each resident's
 * `founding-draft` routine. The same seed and N give byte-identical data.
 *
 * This is the *opening* of a town, not a run: enterprises here are data a future founding handler
 * materialises through the ordinary enterprise events; the calibration script reads the same data.
 */
import { createSeededRandom } from '@aivilization/sim-core';
import type { OpeningBalanceAccount, OpeningBalanceSheet } from '@aivilization/world';
import { deepFreeze } from '../deepFreeze';
import { COUNTY_REFERENCE_PRICES } from './catalog';
import { COUNTY_OCCUPATIONS, COUNTY_SUPERIOR_GRANT, countyRemittanceRule } from './society';
import type { CountyLandParcel, CountyLeaseTerms } from './types';

const DAY_MS = 86_400_000;
const YEAR_MS = 365 * DAY_MS;
const source = 'county-town-2024-v1 opening generator';

export const COUNTY_DEFINITION_ID = 'county-town-2024-v1';
export const COUNTY_DEFAULT_SEED = 'county-town-2024-v1';
export const COUNTY_SUPPORTED_SIZES = [60, 90, 120] as const;
export type CountySize = (typeof COUNTY_SUPPORTED_SIZES)[number];

export type CountyRelationship =
  | { readonly kind: 'partnership'; readonly a: string; readonly b: string }
  | { readonly kind: 'kin'; readonly from: string; readonly to: string; readonly relation: string };

export type CountyHousehold = {
  readonly householdId: string;
  readonly displayName: string;
  readonly residenceLocationId: string;
  readonly memberIds: readonly string[];
  readonly relationships: readonly CountyRelationship[];
  /** A migrant member working outside sends this much home each month. */
  readonly monthlyRemittance: number;
};

export type CountyResident = {
  readonly id: string;
  readonly displayName: string;
  readonly householdId: string;
  readonly age: number;
  readonly background: string;
  readonly locationId: string;
  readonly residenceLocationId: string;
  readonly educationScore: number;
  readonly balance: number;
  readonly residentialTier: number;
  readonly job: string | null;
  readonly employerId: string | null;
  readonly employerKind: 'private' | 'public' | 'none';
  readonly inventory: Readonly<Record<string, number>>;
};

export type CountyEnterprise = {
  readonly id: string;
  readonly name: string;
  readonly industryTag: string;
  readonly placeId: string;
  readonly ownerId: string;
  readonly employeeIds: readonly string[];
  readonly inventory: Readonly<Record<string, number>>;
  readonly cash: number;
  readonly fixedCapitalValue: number;
  readonly monthlyRent: number;
  readonly note: string;
};

export type CountyPublicEmployer = {
  readonly id: string;
  readonly name: string;
  readonly industryTag: string;
  readonly placeId: string;
  readonly employeeIds: readonly string[];
  readonly budgetAccount: string;
};

export type CountyStandingCrop = {
  readonly parcelId: string;
  readonly crop: string;
  readonly areaSqm: number;
  readonly plantedOnDay: number;
  readonly expectedHarvestDay: number;
  readonly expectedQuantity: number;
};

export type CountyRoutineDraft = {
  readonly id: string;
  readonly residentId: string;
  readonly kind: 'sleep' | 'eat' | 'commute-work';
  readonly spec: Readonly<Record<string, unknown>>;
  readonly revision: number;
  readonly status: 'draft';
  readonly origin: 'founding-draft';
};

export type CountyFoundingFact = {
  readonly id: string;
  readonly kind: string;
  readonly at: number;
  readonly subject: string;
  readonly detail: Readonly<Record<string, unknown>>;
};

export type CountyOpening = {
  readonly n: number;
  readonly seed: string;
  readonly households: readonly CountyHousehold[];
  readonly residents: readonly CountyResident[];
  readonly enterprises: readonly CountyEnterprise[];
  readonly publicEmployers: readonly CountyPublicEmployer[];
  readonly parcels: readonly CountyLandParcel[];
  readonly leases: readonly CountyLeaseTerms[];
  readonly standingCrops: readonly CountyStandingCrop[];
  readonly routineDrafts: readonly CountyRoutineDraft[];
  readonly foundingFacts: readonly CountyFoundingFact[];
  readonly openingBalanceSheet: OpeningBalanceSheet;
};

const SURNAMES = [
  '王',
  '李',
  '张',
  '刘',
  '陈',
  '杨',
  '赵',
  '黄',
  '周',
  '吴',
  '徐',
  '孙',
  '胡',
  '朱',
  '高',
  '林',
  '何',
  '郭',
  '马',
  '罗',
];
const GIVEN_NAMES = [
  '建国',
  '秀兰',
  '桂英',
  '志强',
  '海燕',
  '小军',
  '玉梅',
  '国庆',
  '春霞',
  '德福',
  '秀英',
  '文华',
  '丽娟',
  '永强',
  '淑珍',
  '明辉',
  '红梅',
  '大勇',
  '雪梅',
  '志刚',
  '月兰',
  '金宝',
  '慧芳',
  '振华',
];

type EnterpriseTemplate = {
  readonly id: string;
  readonly name: string;
  readonly industryTag: string;
  readonly placeId: string;
  readonly ownerJob: string;
  readonly workerJob: string;
  readonly share: number;
  readonly cash: number;
  readonly fixedCapitalValue: number;
  readonly monthlyRent: number;
  readonly inventory: Readonly<Record<string, number>>;
  readonly note: string;
};

const ENTERPRISE_TEMPLATES: readonly EnterpriseTemplate[] = [
  {
    id: 'farm',
    name: '丰收种植合作社',
    industryTag: 'agriculture',
    placeId: 'farm-fields',
    ownerJob: '农民',
    workerJob: '农民',
    share: 20,
    cash: 12_000_000,
    fixedCapitalValue: 15_000_000,
    monthlyRent: 300_000,
    inventory: {
      稻谷: 8_000,
      小麦: 6_000,
      蔬菜: 1_200,
      大豆: 800,
      生猪: 50,
      鸡蛋: 300,
      种子: 200,
      化肥: 1,
      饲料: 1_000,
      柴油: 200,
    },
    note: 'a village cooperative with fields, a pig shed and a henhouse',
  },
  {
    id: 'mill',
    name: '老周磨坊',
    industryTag: 'food-processing',
    placeId: 'county-mill',
    ownerJob: '磨坊工',
    workerJob: '磨坊工',
    share: 6,
    cash: 4_000_000,
    fixedCapitalValue: 8_000_000,
    monthlyRent: 150_000,
    inventory: { 稻谷: 3_000, 小麦: 2_000, 大米: 1_200, 面粉: 800, 挂面: 300, 饲料: 200, 工具: 10 },
    note: 'a rice and flour mill with a noodle line',
  },
  {
    id: 'noodle-shop',
    name: '陈记面馆',
    industryTag: 'catering',
    placeId: 'county-noodle-shop',
    ownerJob: '面馆厨师',
    workerJob: '面馆厨师',
    share: 4,
    cash: 2_500_000,
    fixedCapitalValue: 4_000_000,
    monthlyRent: 120_000,
    inventory: { 面粉: 500, 挂面: 150, 猪肉: 50, 蔬菜: 100, 食用油: 30, 工具: 5 },
    note: 'a noodle shop on the county street, open for lunch and dinner',
  },
  {
    id: 'grocery',
    name: '镇口小卖部',
    industryTag: 'retail',
    placeId: 'county-grocery',
    ownerJob: '店主',
    workerJob: '店主',
    share: 5,
    cash: 3_000_000,
    fixedCapitalValue: 3_000_000,
    monthlyRent: 100_000,
    inventory: {
      大米: 800,
      面粉: 300,
      挂面: 300,
      食用油: 150,
      豆腐: 50,
      猪肉: 100,
      鸡蛋: 150,
      蔬菜: 300,
      日用品: 500,
      药品: 50,
      熟食: 50,
      家具: 5,
      修缮耗材: 20,
      柴油: 100,
    },
    note: 'the corner shop: food, daily goods and small hardware',
  },
  {
    id: 'brickworks',
    name: '南窑砖瓦作坊',
    industryTag: 'building-materials',
    placeId: 'county-brickworks',
    ownerJob: '砖瓦工',
    workerJob: '砖瓦工',
    share: 10,
    cash: 3_500_000,
    fixedCapitalValue: 6_000_000,
    monthlyRent: 150_000,
    inventory: { 黏土: 1_500, 砂石: 300, 柴油: 300, 砖: 300, 工具: 10 },
    note: 'a clay pit and a kiln behind the village',
  },
  {
    id: 'repair-team',
    name: '老李修缮队',
    industryTag: 'carpentry',
    placeId: 'county-repair-team',
    ownerJob: '修缮工',
    workerJob: '修缮工',
    share: 5,
    cash: 2_000_000,
    fixedCapitalValue: 2_500_000,
    monthlyRent: 80_000,
    inventory: { 修缮耗材: 200, 板材: 50, 砖: 100, 水泥: 20, 工具: 20 },
    note: 'a repair crew that fixes roofs, walls and farm tools',
  },
  {
    id: 'tofu',
    name: '豆香豆腐坊',
    industryTag: 'food-processing',
    placeId: 'county-tofu',
    ownerJob: '豆腐工',
    workerJob: '豆腐工',
    share: 1,
    cash: 1_000_000,
    fixedCapitalValue: 1_500_000,
    monthlyRent: 60_000,
    inventory: { 大豆: 600, 豆腐: 100, 工具: 5 },
    note: 'a small tofu workshop that starts before dawn',
  },
  {
    id: 'slaughter',
    name: '镇生猪屠宰点',
    industryTag: 'food-processing',
    placeId: 'county-slaughter',
    ownerJob: '屠宰工',
    workerJob: '屠宰工',
    share: 4,
    cash: 1_200_000,
    fixedCapitalValue: 2_000_000,
    monthlyRent: 80_000,
    inventory: { 生猪: 30, 猪肉: 300, 工具: 10 },
    note: 'the county slaughter point, inspected twice a month',
  },
  {
    id: 'oil-press',
    name: '老油坊',
    industryTag: 'food-processing',
    placeId: 'county-oil-press',
    ownerJob: '榨油工',
    workerJob: '榨油工',
    share: 1,
    cash: 800_000,
    fixedCapitalValue: 1_800_000,
    monthlyRent: 50_000,
    inventory: { 大豆: 1_200, 食用油: 200, 工具: 5 },
    note: 'a soybean oil press with a small feed byproduct',
  },
  {
    id: 'carpentry',
    name: '张木匠家具铺',
    industryTag: 'carpentry',
    placeId: 'county-carpentry',
    ownerJob: '木工',
    workerJob: '木工',
    share: 8,
    cash: 1_800_000,
    fixedCapitalValue: 3_000_000,
    monthlyRent: 70_000,
    inventory: { 板材: 200, 家具: 30, 修缮耗材: 50, 工具: 15 },
    note: 'a carpenter shop that makes tables, wardrobes and roof beams',
  },
  {
    id: 'restaurant',
    name: '镇食堂',
    industryTag: 'catering',
    placeId: 'county-restaurant',
    ownerJob: '面馆厨师',
    workerJob: '面馆厨师',
    share: 4,
    cash: 2_500_000,
    fixedCapitalValue: 4_500_000,
    monthlyRent: 120_000,
    inventory: {
      大米: 200,
      猪肉: 100,
      蔬菜: 200,
      食用油: 50,
      豆腐: 50,
      鸡蛋: 50,
      挂面: 50,
      工具: 10,
    },
    note: 'the county canteen: bowls of noodles at noon, table meals for events',
  },
  {
    id: 'transport',
    name: '镇运输队',
    industryTag: 'logistics',
    placeId: 'county-transport',
    ownerJob: '司机',
    workerJob: '司机',
    share: 5,
    cash: 3_000_000,
    fixedCapitalValue: 5_000_000,
    monthlyRent: 80_000,
    inventory: { 柴油: 500, 工具: 10 },
    note: 'three tractors and a light truck that haul grain, bricks and parcels',
  },
];

const PUBLIC_TEMPLATES = [
  {
    id: 'school',
    name: '镇中心小学',
    industryTag: 'education',
    placeId: 'county-school',
    job: '教师',
    count: (n: number) => Math.max(1, Math.round(n * 0.033)),
    budgetAccount: 'education',
  },
  {
    id: 'clinic',
    name: '镇卫生院',
    industryTag: 'health',
    placeId: 'county-clinic',
    job: '医生',
    count: (n: number) => Math.max(1, Math.round(n * 0.0125)),
    budgetAccount: 'healthcare',
  },
  {
    id: 'clinic-nurses',
    name: '镇卫生院护理组',
    industryTag: 'health',
    placeId: 'county-clinic',
    job: '护士',
    count: (n: number) => Math.max(1, Math.round(n * 0.0125)),
    budgetAccount: 'healthcare',
  },
  {
    id: 'government',
    name: '镇人民政府',
    industryTag: 'public-service',
    placeId: 'county-office',
    job: '公务员',
    count: (n: number) => Math.max(1, Math.round(n * 0.04)),
    budgetAccount: 'administration',
  },
  {
    id: 'sanitation',
    name: '镇环卫队',
    industryTag: 'public-service',
    placeId: 'county-gate',
    job: '环卫工',
    count: (n: number) => Math.max(1, Math.round(n * 0.0125)),
    budgetAccount: 'administration',
  },
  {
    id: 'public-transport',
    name: '镇公交班线',
    industryTag: 'public-service',
    placeId: 'county-gate',
    job: '司机',
    count: (n: number) => Math.max(1, Math.round(n * 0.008)),
    budgetAccount: 'infrastructure',
  },
] as const;

const RESIDENCE_LOCATIONS = [
  'county-home-1',
  'county-home-2',
  'county-home-3',
  'county-home-4',
  'county-home-5',
  'county-home-6',
];

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

function assertSize(n: number): asserts n is CountySize {
  if (!(COUNTY_SUPPORTED_SIZES as readonly number[]).includes(n))
    throw new Error(`unsupported-county-size:${String(n)}`);
}

type PlannedJob = {
  readonly residentId: string;
  readonly job: string;
  readonly employerId: string;
  readonly employerKind: 'private' | 'public';
};

function distribute(count: number, weights: readonly number[]): number[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const exact = weights.map((weight) => (count * weight) / total);
  const floors = exact.map((value) => Math.floor(value));
  let remaining = count - floors.reduce((sum, value) => sum + value, 0);
  const order = exact
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((left, right) => right.fraction - left.fraction || left.index - right.index);
  for (const entry of order) {
    if (remaining <= 0) break;
    floors[entry.index] = floors[entry.index]! + 1;
    remaining -= 1;
  }
  return floors;
}

function inventoryValue(inventory: Readonly<Record<string, number>>): number {
  let total = 0;
  for (const [good, quantity] of Object.entries(inventory)) {
    const price = COUNTY_REFERENCE_PRICES[good];
    if (price === undefined) throw new Error(`unknown-county-good:${good}`);
    total += quantity * price;
  }
  return Math.round(total);
}

/**
 * The county's opening for N adults and a seed. Callers should treat the result as immutable; the
 * returned value is deeply frozen.
 */
export function countyTown2024Opening(
  n: CountySize,
  seed: string = COUNTY_DEFAULT_SEED,
): CountyOpening {
  assertSize(n);
  if (typeof seed !== 'string' || seed.trim() === '') throw new Error('county-seed-required');
  const rng = createSeededRandom(`${COUNTY_DEFINITION_ID}:${seed}:${n}`);

  // Households: about 2.7 adults each, at least two members where the count allows it.
  const householdCount = Math.max(2, Math.round(n / 2.7));
  const householdSizes = distribute(
    n,
    Array.from({ length: householdCount }, () => 1),
  );
  const householdIds = Array.from(
    { length: householdCount },
    (_, index) => `ct24-h${pad(index + 1, 3)}`,
  );
  const householdMembers: string[][] = householdIds.map(() => []);
  const residentHousehold: string[] = [];
  let residentIndex = 0;
  for (let household = 0; household < householdCount; household += 1)
    for (let member = 0; member < householdSizes[household]!; member += 1) {
      residentHousehold[residentIndex] = householdIds[household]!;
      householdMembers[household]!.push(`ct24-r${pad(residentIndex + 1, 3)}`);
      residentIndex += 1;
    }

  // Work first: public posts, one owner per firm, the rest private employees, then retirees.
  const publicCounts = PUBLIC_TEMPLATES.map((template) => template.count(n));
  const publicTotal = publicCounts.reduce((sum, count) => sum + count, 0);
  const retireeCount = Math.max(4, Math.round(n * 0.18));
  const employeeTotal = n - publicTotal - ENTERPRISE_TEMPLATES.length - retireeCount;
  if (employeeTotal < 0) throw new Error('county-opening-too-few-residents');
  const employeeCounts = distribute(
    employeeTotal,
    ENTERPRISE_TEMPLATES.map((template) => template.share),
  );

  const jobs: PlannedJob[] = [];
  const residentIds = Array.from({ length: n }, (_, index) => `ct24-r${pad(index + 1, 3)}`);
  let cursor = 0;
  // One owner per enterprise.
  for (const template of ENTERPRISE_TEMPLATES) {
    jobs[cursor] = {
      residentId: residentIds[cursor]!,
      job: template.ownerJob,
      employerId: template.id,
      employerKind: 'private',
    };
    cursor += 1;
  }
  // Public employees.
  for (let index = 0; index < PUBLIC_TEMPLATES.length; index += 1) {
    const template = PUBLIC_TEMPLATES[index]!;
    for (let member = 0; member < publicCounts[index]!; member += 1) {
      jobs[cursor] = {
        residentId: residentIds[cursor]!,
        job: template.job,
        employerId: template.id,
        employerKind: 'public',
      };
      cursor += 1;
    }
  }
  // Private employees.
  for (let index = 0; index < ENTERPRISE_TEMPLATES.length; index += 1) {
    const template = ENTERPRISE_TEMPLATES[index]!;
    for (let member = 0; member < employeeCounts[index]!; member += 1) {
      jobs[cursor] = {
        residentId: residentIds[cursor]!,
        job: template.workerJob,
        employerId: template.id,
        employerKind: 'private',
      };
      cursor += 1;
    }
  }
  const byResident = new Map(jobs.map((job) => [job.residentId, job]));

  const employerWorkplace = new Map<string, string>();
  for (const template of ENTERPRISE_TEMPLATES) employerWorkplace.set(template.id, template.placeId);
  for (const template of PUBLIC_TEMPLATES) employerWorkplace.set(template.id, template.placeId);

  const residents: CountyResident[] = [];
  const households: CountyHousehold[] = [];
  const routineDrafts: CountyRoutineDraft[] = [];
  const foundingFacts: CountyFoundingFact[] = [];

  for (let index = 0; index < n; index += 1) {
    const id = residentIds[index]!;
    const householdId = residentHousehold[index]!;
    const home = RESIDENCE_LOCATIONS[index % RESIDENCE_LOCATIONS.length]!;
    const job = byResident.get(id);
    const occupation =
      job === undefined
        ? undefined
        : COUNTY_OCCUPATIONS.occupations.find((candidate) => candidate.name === job.job);
    const educationScore =
      job === undefined
        ? 5 + Math.floor(rng.nextFloat() * 20)
        : occupation === undefined
          ? 20
          : Math.max(0, Math.round((occupation.educationFloor ?? 0) + 10 + rng.nextFloat() * 30));
    const age = 22 + Math.floor(rng.nextFloat() * 40);
    const given =
      GIVEN_NAMES[
        (index * 7 + Math.floor(rng.nextFloat() * GIVEN_NAMES.length)) % GIVEN_NAMES.length
      ]!;
    const surname =
      SURNAMES[(index * 3 + Math.floor(rng.nextFloat() * SURNAMES.length)) % SURNAMES.length]!;
    const displayName = `${surname}${given}`;
    const balance = 2_800_000 + Math.floor(rng.nextFloat() * 3_400_000);
    const workplace = job === undefined ? home : (employerWorkplace.get(job.employerId) ?? home);
    const inventory = {
      大米: 8,
      面粉: 1.5,
      蔬菜: 4,
      猪肉: 0.8,
      鸡蛋: 0.8,
      食用油: 0.8,
      豆腐: 1,
      日用品: 1.5,
      药品: 0.5,
    };
    residents.push({
      id,
      displayName,
      householdId,
      age,
      background: `${age}岁，住在${home}，${job === undefined ? '在镇上打零工或料理家务' : `在${job.employerId}做${job.job}`}。`,
      locationId: workplace,
      residenceLocationId: home,
      educationScore,
      balance,
      residentialTier: 1,
      job: job?.job ?? null,
      employerId: job?.employerId ?? null,
      employerKind: job?.employerKind ?? 'none',
      inventory,
    });

    const sleepId = `routine-${id}-sleep`;
    routineDrafts.push({
      id: sleepId,
      residentId: id,
      kind: 'sleep',
      spec: {
        kind: 'sleep',
        trigger: { at: '22:30' },
        until: '06:30',
        where: 'residence',
        travel: { mode: 'walk' },
      },
      revision: 1,
      status: 'draft',
      origin: 'founding-draft',
    });
    routineDrafts.push({
      id: `routine-${id}-eat`,
      residentId: id,
      kind: 'eat',
      spec: {
        kind: 'eat',
        whenSatietyBelow: 35,
        foods: [
          { commodity: '大米', from: 'inventory' },
          { commodity: '蔬菜', from: 'inventory' },
          { commodity: '猪肉', from: 'inventory' },
        ],
        quantityPerMeal: 1,
      },
      revision: 1,
      status: 'draft',
      origin: 'founding-draft',
    });
    if (job !== undefined)
      routineDrafts.push({
        id: `routine-${id}-work`,
        residentId: id,
        kind: 'commute-work',
        spec: {
          kind: 'commute-work',
          leaveAt: '07:30',
          workUntil: '17:30',
          occupationName: job.job,
          enterpriseId: job.employerKind === 'private' ? job.employerId : undefined,
          placeId: workplace,
          travel: { mode: 'walk' },
          returnHome: true,
        },
        revision: 1,
        status: 'draft',
        origin: 'founding-draft',
      });

    foundingFacts.push({
      id: `fact-resident-${id}`,
      kind: 'resident-founded',
      at: 0,
      subject: id,
      detail: { displayName, householdId, job: job?.job ?? null, balance },
    });
  }

  for (let householdIndex = 0; householdIndex < householdCount; householdIndex += 1) {
    const memberIds = householdMembers[householdIndex]!;
    const relationships: CountyRelationship[] = [];
    if (memberIds.length >= 2)
      relationships.push({ kind: 'partnership', a: memberIds[0]!, b: memberIds[1]! });
    for (const member of memberIds.slice(2))
      relationships.push({
        kind: 'kin',
        from: memberIds[0]!,
        to: member,
        relation: 'child-or-sibling',
      });
    households.push({
      householdId: householdIds[householdIndex]!,
      displayName: `${householdIds[householdIndex]!}户`,
      residenceLocationId: RESIDENCE_LOCATIONS[householdIndex % RESIDENCE_LOCATIONS.length]!,
      memberIds,
      relationships,
      monthlyRemittance: 800,
    });
    foundingFacts.push({
      id: `fact-household-${householdIds[householdIndex]!}`,
      kind: 'household-registered',
      at: 0,
      subject: householdIds[householdIndex]!,
      detail: { memberIds, relationships },
    });
  }

  const enterprises: CountyEnterprise[] = ENTERPRISE_TEMPLATES.map((template, index) => {
    const ownerId = residentIds[index]!;
    const employeeIds = jobs
      .filter((job) => job.employerId === template.id && job.employerKind === 'private')
      .map((job) => job.residentId)
      .filter((residentId) => residentId !== ownerId);
    const enterprise: CountyEnterprise = {
      id: template.id,
      name: template.name,
      industryTag: template.industryTag,
      placeId: template.placeId,
      ownerId,
      employeeIds,
      inventory: template.inventory,
      cash: template.cash,
      fixedCapitalValue: template.fixedCapitalValue,
      monthlyRent: template.monthlyRent,
      note: template.note,
    };
    foundingFacts.push({
      id: `fact-enterprise-${template.id}`,
      kind: 'enterprise-founded',
      at: 0,
      subject: template.id,
      detail: {
        name: template.name,
        ownerId,
        employeeIds,
        industryTag: template.industryTag,
        placeId: template.placeId,
      },
    });
    for (const employeeId of [ownerId, ...employeeIds])
      foundingFacts.push({
        id: `fact-employment-${template.id}-${employeeId}`,
        kind: 'employment-started',
        at: 0,
        subject: employeeId,
        detail: { employerId: template.id, owner: employeeId === ownerId },
      });
    return enterprise;
  });

  const publicEmployers: CountyPublicEmployer[] = PUBLIC_TEMPLATES.map((template) => {
    const employeeIds = jobs
      .filter((job) => job.employerId === template.id && job.employerKind === 'public')
      .map((job) => job.residentId);
    foundingFacts.push({
      id: `fact-public-${template.id}`,
      kind: 'public-employment-founded',
      at: 0,
      subject: template.id,
      detail: { name: template.name, employeeIds, budgetAccount: template.budgetAccount },
    });
    return {
      id: template.id,
      name: template.name,
      industryTag: template.industryTag,
      placeId: template.placeId,
      employeeIds,
      budgetAccount: template.budgetAccount,
    };
  });

  const parcels: CountyLandParcel[] = [];
  const leases: CountyLeaseTerms[] = [];
  const leaseTerm = 10 * YEAR_MS;
  for (const enterprise of enterprises) {
    const parcelId = `parcel-e-${enterprise.id}`;
    parcels.push({
      version: 'land-tenure-v1',
      parcelId,
      owner: 'public',
      areaSqm: 2_000,
      use: 'production',
    });
    leases.push({
      version: 'land-tenure-v1',
      leaseId: `lease-e-${enterprise.id}`,
      parcelId,
      lessorId: 'public',
      lesseeId: enterprise.id,
      use: 'production',
      from: 0,
      to: leaseTerm,
      rentPerPeriod: enterprise.monthlyRent,
      due: {
        version: 'due-schedule-v1',
        cadence: 'monthly',
        firstDueAt: 30 * DAY_MS,
        graceMs: 3 * DAY_MS,
      },
      transferable: true,
      subleaseAllowed: true,
    });
    foundingFacts.push({
      id: `fact-lease-${enterprise.id}`,
      kind: 'lease-signed',
      at: 0,
      subject: enterprise.id,
      detail: { parcelId, rentPerPeriod: enterprise.monthlyRent },
    });
  }
  for (const household of households) {
    const parcelId = `parcel-h-${household.householdId}`;
    parcels.push({
      version: 'land-tenure-v1',
      parcelId,
      owner: 'public',
      areaSqm: 100,
      use: 'residence',
    });
    leases.push({
      version: 'land-tenure-v1',
      leaseId: `lease-h-${household.householdId}`,
      parcelId,
      lessorId: 'public',
      lesseeId: household.householdId,
      use: 'residence',
      from: 0,
      to: leaseTerm,
      rentPerPeriod: 120_000,
      due: {
        version: 'due-schedule-v1',
        cadence: 'monthly',
        firstDueAt: 30 * DAY_MS,
        graceMs: 3 * DAY_MS,
      },
      transferable: true,
      subleaseAllowed: false,
    });
  }

  const standingCrops: CountyStandingCrop[] = [
    {
      parcelId: 'parcel-e-farm',
      crop: '小麦',
      areaSqm: 24_000,
      plantedOnDay: 0,
      expectedHarvestDay: 210,
      expectedQuantity: 12_000,
    },
    {
      parcelId: 'parcel-e-farm',
      crop: '蔬菜',
      areaSqm: 8_000,
      plantedOnDay: 0,
      expectedHarvestDay: 35,
      expectedQuantity: 6_000,
    },
    {
      parcelId: 'parcel-e-farm',
      crop: '油菜',
      areaSqm: 6_000,
      plantedOnDay: 0,
      expectedHarvestDay: 190,
      expectedQuantity: 1_800,
    },
  ];
  for (const crop of standingCrops)
    foundingFacts.push({
      id: `fact-crop-${crop.crop}`,
      kind: 'standing-crop-planted',
      at: 0,
      subject: crop.parcelId,
      detail: {
        crop: crop.crop,
        areaSqm: crop.areaSqm,
        expectedHarvestDay: crop.expectedHarvestDay,
      },
    });

  for (const draft of routineDrafts)
    foundingFacts.push({
      id: `fact-routine-${draft.id}`,
      kind: 'routine-drafted',
      at: 0,
      subject: draft.residentId,
      detail: { routineId: draft.id, kind: draft.kind, origin: draft.origin },
    });

  const householdMoney = residents.reduce((sum, resident) => sum + resident.balance, 0);
  const householdCash = Math.round(householdMoney * 0.35);
  const householdDeposits = householdMoney - householdCash;
  const enterpriseCash = enterprises.reduce((sum, enterprise) => sum + enterprise.cash, 0);
  const enterpriseInventory = enterprises.reduce(
    (sum, enterprise) => sum + inventoryValue(enterprise.inventory),
    0,
  );
  const enterpriseFixed = enterprises.reduce(
    (sum, enterprise) => sum + enterprise.fixedCapitalValue,
    0,
  );
  const treasuryCash = Math.round(n * 350_000);
  const treasuryDeposits = Math.round(n * 120_000);
  const bankCash = Math.round(n * 150_000);
  const bankLoans = Math.round(n * 1_200_000);

  const accounts: OpeningBalanceAccount[] = [
    {
      sector: 'household',
      cash: householdCash,
      deposits: householdDeposits,
      loansReceivable: 0,
      loansPayable: 0,
      inventoryValue: residents.reduce(
        (sum, resident) =>
          sum +
          Object.entries(resident.inventory).reduce(
            (inner, [good, quantity]) => inner + quantity * (COUNTY_REFERENCE_PRICES[good] ?? 0),
            0,
          ),
        0,
      ),
      fixedCapitalValue: 0,
    },
    {
      sector: 'enterprise',
      cash: enterpriseCash,
      deposits: Math.round(n * 80_000),
      loansReceivable: 0,
      loansPayable: bankLoans,
      inventoryValue: enterpriseInventory,
      fixedCapitalValue: enterpriseFixed,
    },
    {
      sector: 'treasury',
      cash: treasuryCash,
      deposits: treasuryDeposits,
      loansReceivable: 0,
      loansPayable: 0,
      inventoryValue: 0,
      fixedCapitalValue: 0,
    },
    {
      sector: 'bank',
      cash: bankCash,
      deposits: 0,
      loansReceivable: bankLoans,
      loansPayable: 0,
      inventoryValue: 0,
      fixedCapitalValue: 10_000_000,
    },
  ];

  return deepFreeze({
    n,
    seed,
    households,
    residents,
    enterprises,
    publicEmployers,
    parcels,
    leases,
    standingCrops,
    routineDrafts,
    foundingFacts,
    openingBalanceSheet: {
      version: 'opening-balance-sheet-v1',
      currency: 'CNY',
      accounts,
    },
  });
}

/** The transfer rules for an opening: the superior grant plus one remittance per household. */
export function countyTown2024Transfers(opening: CountyOpening) {
  return {
    version: 'definition-transfers-v1' as const,
    currency: 'CNY',
    rules: [
      COUNTY_SUPERIOR_GRANT,
      ...opening.households.map((household) =>
        countyRemittanceRule(household.householdId, household.memberIds[0]!),
      ),
    ],
  };
}

/** The founding skill facts: the occupation's industry tag at the tier the job implies. */
export function countyTown2024SkillFacts(opening: CountyOpening) {
  const tagByJob: Readonly<Record<string, string>> = {
    农民: 'agriculture',
    磨坊工: 'food-processing',
    面馆厨师: 'catering',
    店主: 'retail',
    砖瓦工: 'building-materials',
    修缮工: 'carpentry',
    豆腐工: 'food-processing',
    屠宰工: 'food-processing',
    榨油工: 'food-processing',
    木工: 'carpentry',
    教师: 'education',
    医生: 'health',
    护士: 'health',
    公务员: 'public-service',
    环卫工: 'public-service',
    司机: 'logistics',
    私营业主: 'retail',
  };
  const tierByJob: Readonly<Record<string, 'general' | 'skilled' | 'professional'>> = {
    农民: 'general',
    砖瓦工: 'general',
    环卫工: 'general',
    磨坊工: 'skilled',
    店主: 'skilled',
    修缮工: 'skilled',
    豆腐工: 'skilled',
    榨油工: 'skilled',
    木工: 'skilled',
    护士: 'skilled',
    司机: 'skilled',
    私营业主: 'skilled',
    面馆厨师: 'professional',
    屠宰工: 'professional',
    教师: 'professional',
    医生: 'professional',
    公务员: 'professional',
  };
  return opening.residents
    .filter((resident) => resident.job !== null)
    .map((resident) => ({
      version: 'skill-tiers-v1' as const,
      residentId: resident.id,
      industryTag: tagByJob[resident.job!] ?? 'public-service',
      tier: tierByJob[resident.job!] ?? 'general',
      origin: 'founding' as const,
      earnedAt: 0,
    }));
}

export { source as COUNTY_OPENING_SOURCE };
