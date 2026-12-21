/**
 * The three 100-person generation-2 openings. The structure of each town's firms and public
 * posts is data (`blueprints.ts`); the households and their ages are drawn deterministically from
 * the county age structure, with ids/names/cash/homes seeded so that id order carries no
 * endowment. Homes are two households to each existing residence (8 residences, 14 beds each =
 * 112 beds for 100 people), leaving a spare bed or two per home as in the other g2 bands.
 *
 * No cross-town contract, price or preference is written here. Every resident id is namespaced
 * with the town's prefix before the definition is built, so actor ids are unique across the
 * civilization.
 */
import { createSeededRandom } from '@aivilization/sim-core';
import type { OpeningBalanceSheet } from '@aivilization/world';
import { deepFreeze } from '../deepFreeze';
import {
  COUNTY_V2_ENTERPRISE_TEMPLATES,
  COUNTY_V2_PUBLIC_TEMPLATES,
  COUNTY_V2_RESIDENCE_LOCATIONS,
  countyV2BlockOf,
  countyV2InventoryValue,
  countyV2OccupationWage,
  type CountyV2EmploymentContract,
  type CountyV2Enterprise,
  type CountyV2EnterpriseTemplate,
  type CountyV2FoundingFact,
  type CountyV2Household,
  type CountyV2LandParcel,
  type CountyV2LeaseTerms,
  type CountyV2Opening,
  type CountyV2PublicEmployer,
  type CountyV2Relationship,
  type CountyV2Resident,
  type CountyV2UtilityConnection,
} from '../countyTown2024G2/base';
import { withG2EbikeOpening } from '../countyTown2024G2/ebike';
import { withoutFakeServiceOpening } from '../countyTown2024G2/fakeServices';
import { withStreetRentDefaults } from '../countyTown2024G2/map';
import { applyG2OpeningTierCash } from '../countyTown2024G2/opening';
import { withG2StateOwnedOpening } from '../countyTown2024G2/stateOwned';
import { withG2ValueLevelOpening } from '../countyTown2024G2/valueLevel';
import { civG2BlueprintFor, type FirmBlueprint } from './blueprints';
import {
  CIV_G2_TOWN_SIZE,
  CIV_G2_TOWNS,
  CIV_G2_TOWN_IDS,
  CIV_G2_X10_TOWNS,
  CIV_G2_X10_TOWN_IDS,
  civG2Prefix,
  namespacedId,
  type CivG2CoreTownId,
  type CivG2TownId,
} from './namespace';
import { CIVILIZATION_2024_G2_ID, CIVILIZATION_2024_G2_X10_ID } from './namespace';

const DAY_MS = 86_400_000;
const YEAR_MS = 365 * DAY_MS;
const RETIREMENT_AGE_DAYS = 60 * 365;
const BRAIN_THRESHOLD_DAYS = 6 * 365;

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
  '梁',
  '宋',
  '郑',
  '谢',
  '韩',
  '唐',
  '冯',
  '于',
  '董',
  '萧',
];
const MALE_NAMES = [
  '建国',
  '志强',
  '国庆',
  '德福',
  '永强',
  '明辉',
  '大勇',
  '志刚',
  '振华',
  '海涛',
  '卫东',
  '建军',
  '春生',
  '保平',
  '新民',
  '俊杰',
  '浩然',
  '子轩',
  '宇航',
  '博文',
  '金宝',
  '树林',
  '长江',
  '红兵',
  '立新',
];
const FEMALE_NAMES = [
  '秀兰',
  '桂英',
  '海燕',
  '玉梅',
  '春霞',
  '秀英',
  '丽娟',
  '淑珍',
  '红梅',
  '雪梅',
  '月兰',
  '慧芳',
  '美玲',
  '晓燕',
  '翠花',
  '凤琴',
  '欣怡',
  '雨涵',
  '梓萱',
  '思琪',
  '佳慧',
  '素芬',
  '巧云',
  '爱华',
  '冬梅',
];

const pad = (value: number, width: number) => String(value).padStart(width, '0');

function shuffled<T>(items: readonly T[], rng: { nextFloat(): number }): T[] {
  const out = [...items];
  for (let index = out.length - 1; index > 0; index -= 1) {
    const other = Math.floor(rng.nextFloat() * (index + 1));
    [out[index], out[other]] = [out[other]!, out[index]!];
  }
  return out;
}

function lifeStageOf(ageDays: number): CountyV2Resident['lifeStage'] {
  if (ageDays < 3 * 365) return 'infant';
  if (ageDays < 12 * 365) return 'child';
  if (ageDays < 18 * 365) return 'adolescent';
  if (ageDays < RETIREMENT_AGE_DAYS) return 'adult';
  return 'elder';
}

function templateOf(id: string): CountyV2EnterpriseTemplate | undefined {
  return COUNTY_V2_ENTERPRISE_TEMPLATES.find((entry) => entry.id === id);
}

function publicTemplateOf(id: string) {
  const found = COUNTY_V2_PUBLIC_TEMPLATES.find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`civ-g2-unknown-public-employer:${id}`);
  return found;
}

const scaleInventory = (
  inventory: Readonly<Record<string, number>>,
  share: number,
): Readonly<Record<string, number>> =>
  Object.fromEntries(
    Object.entries(inventory)
      .map(([good, quantity]) => [good, Math.max(1, Math.round(quantity * share))] as const)
      .filter(([, quantity]) => quantity > 0),
  );

type PersonDraft = {
  readonly id: string;
  readonly householdId: string;
  readonly roleInHousehold: string;
  readonly householdIndex: number;
  readonly displayName: string;
  readonly ageDays: number;
  readonly gender: 'female' | 'male';
};

type WorkAssignment = {
  readonly employerId: string;
  readonly employerKind: 'private' | 'public';
  readonly occupationName: string;
  readonly workplaceId: string;
  readonly dailyWage: number;
  readonly industryTag: string;
  readonly shift: 'day' | 'evening' | 'split' | 'night';
  readonly contractId: string;
  readonly termMs: number;
};

function householdShape(index: number): {
  readonly size: number;
  readonly adults: number;
  readonly children: number;
  readonly elders: number;
} {
  // 16 households: h0-h3 have 7 members (4 adults, 2 children, 1 elder);
  // h4 has 6 (3 adults, 2 children, 1 elder); h5-h7 have 6 (3 adults, 1 child, 2 elders);
  // h8-h15 have 6 (4 adults, 1 child, 1 elder). Totals: adults 60, children 21, elders 19.
  if (index < 4) return { size: 7, adults: 4, children: 2, elders: 1 };
  if (index === 4) return { size: 6, adults: 3, children: 2, elders: 1 };
  if (index <= 7) return { size: 6, adults: 3, children: 1, elders: 2 };
  return { size: 6, adults: 4, children: 1, elders: 1 };
}

function generatePeople(townId: CivG2TownId, seed: string): readonly PersonDraft[] {
  const prefix = civG2Prefix(townId);
  const rng = createSeededRandom(`${CIVILIZATION_2024_G2_ID}:${townId}:${seed}:people`);
  const surnames = shuffled(SURNAMES, rng);
  const pools = { male: shuffled(MALE_NAMES, rng), female: shuffled(FEMALE_NAMES, rng) };
  // A town of 100 outnumbers each 25-name pool. Once a pool runs dry it is reshuffled from its own
  // stream (the names drawn before, and every other draw, stay as they were), skipping any given
  // name that would repeat a full name already in town.
  const refill = createSeededRandom(`${CIVILIZATION_2024_G2_ID}:${townId}:${seed}:given-names`);
  const taken = new Set<string>();
  const givenName = (gender: 'female' | 'male', surname: string) => {
    const pool = pools[gender];
    let index = pool.findIndex((given) => !taken.has(surname + given));
    if (index < 0) {
      pool.push(...shuffled(gender === 'male' ? MALE_NAMES : FEMALE_NAMES, refill));
      index = pool.findIndex((given) => !taken.has(surname + given));
    }
    if (index < 0) throw new Error(`civ-g2-given-names-exhausted:${surname}`);
    const [given] = pool.splice(index, 1);
    taken.add(surname + given!);
    return given!;
  };
  const people: PersonDraft[] = [];
  let serial = 0;
  for (let household = 0; household < 16; household += 1) {
    const shape = householdShape(household);
    const householdId = `h${pad(household + 1, 3)}`;
    const surname = surnames[household % surnames.length]!;
    const drawPerson = (
      role: string,
      gender: 'female' | 'male',
      ageDays: number,
      ownSurname = surname,
    ): PersonDraft => {
      serial += 1;
      const given = givenName(gender, ownSurname);
      return {
        id: namespacedId(prefix, `r${pad(serial, 3)}`),
        householdId,
        roleInHousehold: role,
        householdIndex: household,
        displayName: `${ownSurname}${given}`,
        ageDays,
        gender,
      };
    };
    // Two household heads (a couple), then extra adults, children and elders.
    const headGender: 'female' | 'male' = household % 2 === 0 ? 'male' : 'female';
    const partnerGender: 'female' | 'male' = headGender === 'male' ? 'female' : 'male';
    const headAge = 30 + Math.floor(rng.nextFloat() * 22); // 30-51
    const partnerAge = Math.max(24, headAge - 1 - Math.floor(rng.nextFloat() * 4));
    const adults: PersonDraft[] = [];
    adults.push(drawPerson('head', headGender, headAge * 365 + Math.floor(rng.nextFloat() * 365)));
    adults.push(
      drawPerson(
        'partner',
        partnerGender,
        partnerAge * 365 + Math.floor(rng.nextFloat() * 365),
        surnames[(household + 7) % surnames.length],
      ),
    );
    for (let extra = 2; extra < shape.adults; extra += 1) {
      // Young grown children or older working-age relatives; the last extra adult in the
      // first eight households is an older relative (45-59), the rest are 18-27.
      const oldRelative = household < 8 && extra === shape.adults - 1;
      const years = oldRelative
        ? 45 + Math.floor(rng.nextFloat() * 14)
        : 18 + Math.floor(rng.nextFloat() * 10);
      const gender: 'female' | 'male' = (household + extra) % 2 === 0 ? 'male' : 'female';
      adults.push(
        drawPerson(
          oldRelative ? 'relative' : 'grown-child',
          gender,
          years * 365 + Math.floor(rng.nextFloat() * 365),
          oldRelative ? surname : surnames[(household + 7) % surnames.length]!,
        ),
      );
    }
    people.push(...adults);
    for (let child = 0; child < shape.children; child += 1) {
      const age =
        child === 0 ? Math.floor(rng.nextFloat() * 6) : 6 + Math.floor(rng.nextFloat() * 11);
      const gender: 'female' | 'male' = rng.nextFloat() < 0.5 ? 'female' : 'male';
      people.push(
        drawPerson(
          `child${child + 1}`,
          gender,
          age * 365 + 100 + Math.floor(rng.nextFloat() * 250),
        ),
      );
    }
    for (let elder = 0; elder < shape.elders; elder += 1) {
      const years = 60 + Math.floor(rng.nextFloat() * 25);
      const gender: 'female' | 'male' = (household + elder) % 2 === 0 ? 'male' : 'female';
      people.push(
        drawPerson(`elder${elder + 1}`, gender, years * 365 + Math.floor(rng.nextFloat() * 365)),
      );
    }
  }
  if (people.length !== CIV_G2_TOWN_SIZE) throw new Error('civ-g2-opening-size');
  return people;
}

function homeAssignment(seed: string): Map<number, string> {
  const rng = createSeededRandom(`${seed}:homes`);
  const homes = shuffled(COUNTY_V2_RESIDENCE_LOCATIONS, rng);
  const householdOrder = shuffled(
    Array.from({ length: 16 }, (_, index) => index),
    rng,
  );
  // Largest households first into the seed-ordered homes two at a time: 7+6 or 6+6 fits the
  // 14-bed capacity of a 100-person g2 home, and every home keeps one or two beds spare.
  const bySize = [...householdOrder].sort(
    (left, right) => householdShape(right).size - householdShape(left).size || left - right,
  );
  const assignment = new Map<number, string>();
  bySize.forEach((household, index) => {
    assignment.set(household, homes[Math.floor(index / 2)]!);
  });
  return assignment;
}

function wageOf(occupation: string): number {
  return countyV2OccupationWage(occupation);
}

function firmData(firm: FirmBlueprint) {
  const template = templateOf(firm.templateId);
  const custom = firm.custom;
  if (custom === undefined && template === undefined)
    throw new Error(`civ-g2-unknown-firm-template:${firm.templateId}`);
  return {
    chain: custom?.chain ?? template!.chain,
    industryTag: custom?.industryTag ?? template!.industryTag,
    form: custom?.form ?? template!.form,
    placeId: custom?.placeId ?? template!.placeId,
    ownerJob: custom?.ownerJob ?? template!.ownerJob,
    workerJobs: custom?.workerJobs ?? template!.workerJobs,
    cash: custom?.cash ?? template!.cash,
    fixedCapitalValue: custom?.fixedCapitalValue ?? template!.fixedCapitalValue,
    monthlyRent: custom?.monthlyRent ?? template!.monthlyRent,
    inventory: custom?.inventory ?? template!.inventory,
    buildings: custom?.buildings ?? template!.buildings,
    line: custom?.line ?? template!.line,
  };
}

/**
 * The opening transcript for one member town and seed. The same seed and town give the same
 * bytes; a different seed changes names, ages, cash and which household lives in which home,
 * never the town's endowment.
 */
export function civG2TownOpening(
  townId: CivG2TownId,
  seed: string = 'civ-g2-default',
): CountyV2Opening {
  if (typeof seed !== 'string' || seed.trim() === '') throw new Error('civ-g2-seed-required');
  const blueprint = civG2BlueprintFor(townId);
  const people = generatePeople(townId, seed);
  const rng = createSeededRandom(`${CIVILIZATION_2024_G2_ID}:${townId}:${seed}:opening`);
  const homes = homeAssignment(`${townId}:${seed}`);
  const householdById = new Map<string, PersonDraft[]>();
  for (const person of people) {
    const list = householdById.get(person.householdId) ?? [];
    list.push(person);
    householdById.set(person.householdId, list);
  }
  const eligible = people
    .filter((person) => person.ageDays >= 18 * 365 && person.ageDays < RETIREMENT_AGE_DAYS)
    .sort((left, right) => left.id.localeCompare(right.id, 'en'));
  if (eligible.length < 50) throw new Error('civ-g2-too-few-working-age');
  const pool = shuffled(eligible, rng);
  const assigned = new Map<string, WorkAssignment>();
  let cursor = 0;
  const take = (): PersonDraft => {
    const person = pool[cursor];
    if (person === undefined) throw new Error(`civ-g2-not-enough-workers:${townId}`);
    cursor += 1;
    return person;
  };
  const contracts: CountyV2EmploymentContract[] = [];
  const firms = blueprint.firms.map((blueprintFirm) => {
    const data = firmData(blueprintFirm);
    const owner = take();
    const hands = Array.from({ length: blueprintFirm.hands }, () => take());
    const ownerContractId = `civ-g2-c-${blueprintFirm.templateId}-${owner.id}`;
    const ownerAssignment: WorkAssignment = {
      employerId: blueprintFirm.templateId,
      employerKind: 'private',
      occupationName: data.ownerJob,
      workplaceId: data.placeId,
      dailyWage: wageOf(data.ownerJob),
      industryTag: data.industryTag,
      shift: 'day',
      contractId: ownerContractId,
      termMs: 2 * YEAR_MS,
    };
    assigned.set(owner.id, ownerAssignment);
    contracts.push({
      contractId: ownerContractId,
      employeeId: owner.id,
      employerId: blueprintFirm.templateId,
      employerKind: 'private',
      occupationName: data.ownerJob,
      industryTag: data.industryTag,
      workplaceId: data.placeId,
      dailyWage: ownerAssignment.dailyWage,
      weeklyHours: 40,
      shift: ownerAssignment.shift,
      termMs: ownerAssignment.termMs,
    });
    const employeeIds = hands.map((hand, index) => {
      const occupationName =
        data.workerJobs[index % data.workerJobs.length] ?? data.workerJobs[0] ?? data.ownerJob;
      const contractId = `civ-g2-c-${blueprintFirm.templateId}-${hand.id}`;
      const assignment: WorkAssignment = {
        employerId: blueprintFirm.templateId,
        employerKind: 'private',
        occupationName,
        workplaceId: data.placeId,
        dailyWage: wageOf(occupationName),
        industryTag: data.industryTag,
        shift: blueprintFirm.templateId === 'noodle-shop' ? 'split' : 'day',
        contractId,
        termMs: 2 * YEAR_MS,
      };
      assigned.set(hand.id, assignment);
      contracts.push({
        contractId,
        employeeId: hand.id,
        employerId: blueprintFirm.templateId,
        employerKind: 'private',
        occupationName,
        industryTag: data.industryTag,
        workplaceId: data.placeId,
        dailyWage: assignment.dailyWage,
        weeklyHours: 40,
        shift: assignment.shift,
        termMs: assignment.termMs,
      });
      return hand.id;
    });
    const weeklyWages = [ownerAssignment, ...hands.map((hand) => assigned.get(hand.id)!)].reduce(
      (sum, assignment) => sum + assignment.dailyWage * 5,
      0,
    );
    const cash = Math.max(Math.round(data.cash * 0.45), data.monthlyRent + weeklyWages + 150_000);
    const enterprise: CountyV2Enterprise = {
      id: blueprintFirm.templateId,
      name: blueprintFirm.name,
      chain: data.chain,
      industryTag: data.industryTag,
      form: data.form,
      ownerId: owner.id,
      partnerIds: data.form === 'partnership' ? [owner.id, ...employeeIds.slice(0, 1)] : [],
      placeId: data.placeId,
      employeeIds,
      cash,
      fixedCapitalValue: Math.round(data.fixedCapitalValue * 0.55),
      monthlyRent: data.monthlyRent,
      inventory: scaleInventory(data.inventory, 0.45),
      buildings: data.buildings,
      ...(data.line === undefined ? {} : { productionRecipeId: data.line }),
      note: blueprintFirm.name,
    };
    return enterprise;
  });

  // Public posts.
  const publicEmployers: CountyV2PublicEmployer[] = [];
  for (const employerBlueprint of blueprint.publicEmployers) {
    const template = publicTemplateOf(employerBlueprint.id);
    const employeeIds: string[] = [];
    for (const post of employerBlueprint.occupations) {
      for (let seat = 0; seat < post.count; seat += 1) {
        const person = take();
        const contractId = `civ-g2-c-${employerBlueprint.id}-${person.id}`;
        const dailyWage = wageOf(post.occupationName);
        assigned.set(person.id, {
          employerId: employerBlueprint.id,
          employerKind: 'public',
          occupationName: post.occupationName,
          workplaceId: template.placeId,
          dailyWage,
          industryTag: template.industryTag,
          shift: 'day',
          contractId,
          termMs: 3 * YEAR_MS,
        });
        contracts.push({
          contractId,
          employeeId: person.id,
          employerId: employerBlueprint.id,
          employerKind: 'public',
          occupationName: post.occupationName,
          industryTag: template.industryTag,
          workplaceId: template.placeId,
          dailyWage,
          weeklyHours: 40,
          shift: 'day',
          termMs: 3 * YEAR_MS,
        });
        employeeIds.push(person.id);
      }
    }
    publicEmployers.push({
      id: employerBlueprint.id,
      name: template.name,
      industryTag: template.industryTag,
      placeId: template.placeId,
      employeeIds,
      budgetAccount: template.budgetAccount,
    });
  }
  if (cursor > eligible.length - 1) throw new Error('civ-g2-needs-unassigned-water-manager');

  const contractOf = new Map(contracts.map((contract) => [contract.employeeId, contract]));
  const householdCashOf = (person: PersonDraft): number => {
    const assignment = assigned.get(person.id);
    const whole = (low: number, high: number) =>
      Math.round((low + rng.nextFloat() * (high - low)) / 1_000) * 1_000;
    if (person.ageDays < 18 * 365) return whole(0, 100_000);
    if (person.ageDays >= RETIREMENT_AGE_DAYS) return whole(1_200_000, 4_800_000);
    if (assignment === undefined) return whole(1_000_000, 3_000_000);
    if (
      assignment.employerKind === 'private' &&
      contracts.find((c) => c.contractId === assignment.contractId)?.employerId ===
        assignment.employerId &&
      firms.find((f) => f.id === assignment.employerId)?.ownerId === person.id
    )
      return whole(2_000_000, 5_000_000);
    return whole(2_000_000, 4_000_000);
  };

  const residents: CountyV2Resident[] = people
    .map((person): CountyV2Resident => {
      const contract = contractOf.get(person.id);
      const home = homes.get(person.householdIndex)!;
      const retired = person.ageDays >= RETIREMENT_AGE_DAYS;
      const adult = person.ageDays >= 18 * 365;
      const employerKind: CountyV2Resident['employerKind'] =
        contract === undefined ? (adult && !retired ? 'self' : 'none') : contract.employerKind;
      const members = householdById.get(person.householdId) ?? [];
      return {
        id: person.id,
        displayName: person.displayName,
        householdId: person.householdId,
        ageDays: person.ageDays,
        lifeStage: lifeStageOf(person.ageDays),
        gender: person.gender,
        background:
          employerKind === 'public'
            ? 'public post'
            : employerKind === 'private'
              ? 'private wage or own account'
              : !adult
                ? 'dependent'
                : retired
                  ? 'retired'
                  : 'household and own account',
        locationId:
          contract !== undefined
            ? contract.workplaceId
            : !adult && person.ageDays >= BRAIN_THRESHOLD_DAYS
              ? 'county-school'
              : home,
        residenceLocationId: home,
        educationScore: Math.min(
          500,
          Math.round(person.ageDays / 365) * 7 + Math.floor(rng.nextFloat() * 80),
        ),
        balance: householdCashOf(person),
        residentialTier: 1,
        job: contract?.occupationName ?? null,
        employerId: contract?.employerId ?? null,
        employerKind,
        retired,
        pregnant: false,
        inventory: adult && rng.nextFloat() < 0.5 ? { 大米: 4, 蔬菜: 2, 食用油: 0.5 } : {},
        relatedIds: members.filter((other) => other !== person).map((other) => other.id),
      };
    })
    .sort((left, right) => left.id.localeCompare(right.id, 'en'));

  const relationships: CountyV2Relationship[] = [];
  const households: CountyV2Household[] = Array.from(householdById.entries())
    .map(([householdId, members]) => {
      const sorted = [...members].sort((left, right) => left.id.localeCompare(right.id, 'en'));
      const head = sorted[0]!;
      const partner = sorted.find((person) => person.roleInHousehold === 'partner');
      const own = sorted
        .filter((person) => person.id !== head.id)
        .map((person) => ({ fromId: head.id, toId: person.id, kind: 'family' as const }));
      for (const relation of own) relationships.push(relation);
      const home = homes.get(sorted[0]!.householdIndex)!;
      return {
        householdId,
        displayName: `${head.displayName.slice(0, 1)}家`,
        residenceLocationId: home,
        memberIds: sorted.map((person) => person.id),
        relationships: own,
        ...(partner === undefined ? {} : { partnerIds: [head.id, partner.id] as const }),
        monthlyRemittance: sorted.length > 3 ? 60_000 : 0,
        monthlyRent: 50_000 + (sorted[0]!.householdIndex % 4) * 10_000,
      };
    })
    .sort((left, right) => left.householdId.localeCompare(right.householdId, 'en'));

  // Colleagues and neighbours.
  for (const enterprise of firms) {
    const staff = [enterprise.ownerId, ...enterprise.employeeIds].sort();
    for (let a = 0; a < staff.length; a += 1)
      for (let b = a + 1; b < staff.length; b += 1)
        relationships.push({ fromId: staff[a]!, toId: staff[b]!, kind: 'colleague' });
  }
  for (const employer of publicEmployers) {
    const staff = [...employer.employeeIds].sort();
    for (let a = 0; a < staff.length; a += 1)
      for (let b = a + 1; b < staff.length; b += 1)
        relationships.push({ fromId: staff[a]!, toId: staff[b]!, kind: 'colleague' });
  }
  const byBlock = new Map<string, string[]>();
  for (const household of households) {
    const block = countyV2BlockOf(household.residenceLocationId);
    byBlock.set(block, [...(byBlock.get(block) ?? []), ...household.memberIds]);
  }
  for (const members of byBlock.values())
    for (let a = 0; a < members.length; a += 1)
      for (let b = a + 1; b < members.length; b += 1)
        relationships.push({ fromId: members[a]!, toId: members[b]!, kind: 'neighbour' });

  // Land: one production parcel per firm and one residence parcel per household.
  const parcels: CountyV2LandParcel[] = [];
  const leases: CountyV2LeaseTerms[] = [];
  for (const enterprise of firms) {
    const parcelId = `parcel-e-${enterprise.id}`;
    parcels.push({
      version: 'land-tenure-v1',
      parcelId,
      owner: 'public',
      areaSqm: 1_200,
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
      to: 10 * YEAR_MS,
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
  }
  for (const household of households) {
    const parcelId = `parcel-h-${household.householdId}`;
    parcels.push({
      version: 'land-tenure-v1',
      parcelId,
      owner: 'public',
      areaSqm: 120,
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
      to: 10 * YEAR_MS,
      rentPerPeriod: household.monthlyRent,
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

  const utilityConnections: CountyV2UtilityConnection[] = [
    ...firms.map((enterprise) => ({
      connectionId: `conn-g2-electric-${enterprise.id}`,
      accountId: enterprise.id,
      carrier: '电',
      mode: 'metered' as const,
      meterId: `meter-g2-electric-${enterprise.id}`,
    })),
    ...firms.map((enterprise) => ({
      connectionId: `conn-g2-water-${enterprise.id}`,
      accountId: enterprise.id,
      carrier: '水',
      mode: 'metered' as const,
      meterId: `meter-g2-water-${enterprise.id}`,
    })),
    ...households.flatMap((household) => [
      {
        connectionId: `conn-g2-electric-${household.householdId}`,
        accountId: household.householdId,
        carrier: '电',
        mode: 'metered' as const,
        meterId: `meter-g2-electric-${household.householdId}`,
      },
      {
        connectionId: `conn-g2-water-${household.householdId}`,
        accountId: household.householdId,
        carrier: '水',
        mode: 'metered' as const,
        meterId: `meter-g2-water-${household.householdId}`,
      },
    ]),
  ];

  const foundingFacts: CountyV2FoundingFact[] = [
    ...residents.map((resident) => ({
      id: `${townId}-fact-resident-${resident.id}`,
      kind: 'resident-founded',
      at: 0,
      subject: resident.id,
      detail: {
        displayName: resident.displayName,
        householdId: resident.householdId,
        ageDays: resident.ageDays,
        lifeStage: resident.lifeStage,
        job: resident.job,
        employerId: resident.employerId,
        balance: resident.balance,
      },
    })),
    ...households.map((household) => ({
      id: `${townId}-fact-household-${household.householdId}`,
      kind: 'household-registered',
      at: 0,
      subject: household.householdId,
      detail: {
        memberIds: household.memberIds,
        residenceLocationId: household.residenceLocationId,
      },
    })),
    ...firms.map((enterprise) => ({
      id: `${townId}-fact-enterprise-${enterprise.id}`,
      kind: 'enterprise-founded',
      at: 0,
      subject: enterprise.id,
      detail: {
        name: enterprise.name,
        chain: enterprise.chain,
        ownerId: enterprise.ownerId,
        employeeIds: enterprise.employeeIds,
        cash: enterprise.cash,
        inventoryValue: countyV2InventoryValue(enterprise.inventory),
        placeId: enterprise.placeId,
      },
    })),
    ...contracts.map((contract) => ({
      id: `${townId}-fact-contract-${contract.contractId}`,
      kind: 'employment-started',
      at: 0,
      subject: contract.employeeId,
      detail: {
        employerId: contract.employerId,
        employerKind: contract.employerKind,
        occupationName: contract.occupationName,
        dailyWage: contract.dailyWage,
      },
    })),
    ...leases.map((entry) => ({
      id: `${townId}-fact-lease-${entry.leaseId}`,
      kind: 'lease-signed',
      at: 0,
      subject: entry.lesseeId,
      detail: { parcelId: entry.parcelId, rentPerPeriod: entry.rentPerPeriod },
    })),
  ];

  const householdCash = residents.reduce((sum, resident) => sum + resident.balance, 0);
  const enterpriseCash = firms.reduce((sum, enterprise) => sum + enterprise.cash, 0);
  const openingBalanceSheet: OpeningBalanceSheet = {
    version: 'opening-balance-sheet-v1',
    currency: 'CNY',
    accounts: [
      {
        sector: 'household',
        cash: householdCash,
        deposits: 0,
        loansReceivable: 0,
        loansPayable: 0,
        inventoryValue: 0,
        fixedCapitalValue: 0,
      },
      {
        sector: 'enterprise',
        cash: enterpriseCash,
        deposits: 0,
        loansReceivable: 0,
        loansPayable: 0,
        inventoryValue: firms.reduce(
          (sum, enterprise) => sum + countyV2InventoryValue(enterprise.inventory),
          0,
        ),
        fixedCapitalValue: firms.reduce((sum, enterprise) => sum + enterprise.fixedCapitalValue, 0),
      },
      {
        sector: 'treasury',
        cash: blueprint.treasury,
        deposits: 0,
        loansReceivable: 0,
        loansPayable: 0,
        inventoryValue: 0,
        fixedCapitalValue: 0,
      },
      {
        sector: 'bank',
        cash: blueprint.bankReserves,
        deposits: 0,
        loansReceivable: 0,
        loansPayable: 0,
        inventoryValue: 0,
        fixedCapitalValue: 0,
      },
    ],
  };

  const baseOpening: CountyV2Opening = {
    n: CIV_G2_TOWN_SIZE,
    seed,
    households,
    residents,
    enterprises: firms,
    publicEmployers,
    employmentContracts: contracts,
    parcels,
    leases,
    standingCrops: [],
    pregnancies: [],
    relationships,
    visitors: [],
    utilityConnections,
    wasteStops: [
      'county-market',
      'county-grocery',
      'county-supermarket',
      'county-noodle-shop',
      'county-restaurant',
    ],
    foundingFacts,
    openingBalanceSheet,
  };
  // The state-owned utilities are attached through the one g2 helper: the power station becomes
  // state-owned distribution and the water works is founded with an unassigned adult as manager
  // plus an opening operator.
  const stateOwned = withG2StateOwnedOpening({
    ...baseOpening,
    residents: residents.map((resident) =>
      resident.ageDays < BRAIN_THRESHOLD_DAYS && resident.locationId === 'county-school'
        ? { ...resident, locationId: resident.residenceLocationId }
        : resident,
    ),
  });
  // Calibrate three-tier county-town cash AFTER state-owned utility and e-bike shop staffing so
  // every owner, homeowner wage earner, tenant/starting youth, and unemployed adult stays exact.
  return deepFreeze(
    withG2ValueLevelOpening(
      withoutFakeServiceOpening(
        withStreetRentDefaults(
          applyG2OpeningTierCash(
            withG2EbikeOpening(stateOwned, `${CIVILIZATION_2024_G2_ID}:${townId}:${seed}`),
            seed,
          ),
        ),
      ),
    ),
  );
}

export function civG2OpeningOfDefinition(definition: {
  readonly id: string;
  readonly founding: { readonly population: unknown };
  readonly gen2?: { readonly opening?: { readonly size?: unknown; readonly seed?: unknown } };
}): CountyV2Opening | undefined {
  const match = /^(civilization-2024-g2(?:-v2|-x10)?)\/([^/:]+)(?::n(\d+):(.+))?$/u.exec(
    definition.id,
  );
  if (match === null) return undefined;
  const civilizationId = match[1]!;
  const rawTownId = match[2]!;
  const allowedTownIds: readonly string[] =
    civilizationId === CIVILIZATION_2024_G2_X10_ID ? CIV_G2_X10_TOWN_IDS : CIV_G2_TOWN_IDS;
  if (!allowedTownIds.includes(rawTownId)) return undefined;
  const townId = rawTownId as CivG2TownId;
  const size = match[3] === undefined ? CIV_G2_TOWN_SIZE : Number(match[3]);
  const seed = match[4] ?? definition.gen2?.opening?.seed;
  if (typeof seed !== 'string' || seed.length === 0) return undefined;
  if (size !== CIV_G2_TOWN_SIZE) return undefined;
  const opening = civG2TownOpening(townId, seed);
  const population = definition.founding.population as
    | { readonly kind?: string; readonly residents?: readonly { readonly id?: string }[] }
    | undefined;
  const openingIds = opening.residents.map((resident) => resident.id);
  const listedIds = population?.residents?.map((resident) => resident.id);
  if (
    population?.kind === 'explicit' &&
    listedIds !== undefined &&
    listedIds.length === openingIds.length &&
    listedIds.every((id, index) => id === openingIds[index])
  )
    return opening;
  // The definition reader still returns the opening by id/town/seed when a derived fixture
  // changes no founding ids; a genuine mismatch is refused rather than guessed.
  if (population?.kind === 'explicit' && listedIds !== undefined) {
    const ids = new Set(openingIds);
    if (listedIds.every((id) => id !== undefined && ids.has(id))) return opening;
    throw new Error(`civ-g2-opening-definition-mismatch:${definition.id}`);
  }
  return opening;
}

export const CIV_G2_TOWN_OPENINGS: Readonly<Record<CivG2CoreTownId, CountyV2Opening>> =
  Object.fromEntries(
    CIV_G2_TOWNS.map(({ townId }) => [townId, civG2TownOpening(townId)]),
  ) as Readonly<Record<CivG2CoreTownId, CountyV2Opening>>;

export const CIV_G2_X10_TOWN_OPENINGS: Readonly<Record<CivG2TownId, CountyV2Opening>> =
  Object.fromEntries(
    CIV_G2_X10_TOWNS.map(({ townId }) => [townId, civG2TownOpening(townId)]),
  ) as Readonly<Record<CivG2TownId, CountyV2Opening>>;
