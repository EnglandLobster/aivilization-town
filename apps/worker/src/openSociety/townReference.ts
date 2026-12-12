import { yuanForDisplay } from '@aivilization/economy';
import { createHash } from 'node:crypto';
import {
  publicEmploymentAtCycle,
  publicHousingAt,
  publicReliefOn,
  publicTransitCostFloor,
} from '@aivilization/society';
import { publicTransitDailyCost } from './transitTools';
import type { WorldCommandPolicies, WorldProjection } from '@aivilization/world';
import { publicLaborQuotedWage } from '@aivilization/world';
import { OPEN_CAPABILITY_CATALOG_VERSION } from './catalog';
import { enabledFeatureOperations } from './featureCommandTool';
import { FEATURE_GROUPS, featureGateOf, featureGroupOf } from './featureGroups';
import { PUBLIC_BANK_RATES_POLICY } from '@aivilization/credit';
import { officeNoticeOf } from '@aivilization/governance';

/**
 * town-reference-v1: one compact text of the town's stable facts, the same for every resident and
 * unchanged between opportunities until a rule changes. It is built only from town-wide state
 * (places and links, raw sources' fixed terms, seeded recipes, public jobs, education, housing,
 * tax, body and day rules) and never from anything about a resident, a price, a remaining amount
 * or who is where, so a provider can cache it as a shared prefix. Districts generated from one
 * template are written once with the districts that share them. It presents facts the town's
 * commands already show; it decides nothing and changes no state. Only the native resident agent
 * reads it, so the bracketed pointers name its tools in function form (`city_observe {...}`).
 */
export const TOWN_REFERENCE_VERSION = 'town-reference-v1';
export type TownReference = {
  readonly version: typeof TOWN_REFERENCE_VERSION;
  /** sha256 of `text`, hex. */
  readonly digest: string;
  readonly revisions: Readonly<Record<string, number | string>>;
  readonly text: string;
};

const n = (value: number) => String(Number(value.toPrecision(6)));
/** Money (cents, `money-cents-v1`) as the resident reads it, in yuan. */
const y = (cents: number) => n(yuanForDisplay(cents));
const perHour = (perSecond: number) => n(perSecond * 3600);
const byName = <T>([a]: readonly [string, T], [b]: readonly [string, T]) =>
  a.localeCompare(b, 'en');
/** Units of the town's goods that name one (`CommodityConfig.unit`), by good. */
type GoodUnits = Readonly<Record<string, string>>;
/** `2 Wheat` (a good without a unit; one is just `Wheat`), or `2 斤 Wheat` (a good with one). */
const goods = (items: Readonly<Record<string, number>>, units: GoodUnits = {}) =>
  Object.entries(items)
    .sort(byName)
    .map(([name, quantity]) => {
      const unit = units[name];
      if (unit !== undefined) return `${n(quantity)} ${unit} ${name}`;
      return quantity === 1 ? name : `${n(quantity)} ${name}`;
    })
    .join(' + ');
/** The goods units of a town's catalog; empty for v0, whose goods name none. */
export function goodUnits(policies: Pick<WorldCommandPolicies, 'goods'>): GoodUnits {
  const units: Record<string, string> = {};
  for (const good of policies.goods?.goods ?? [])
    if (good.unit !== undefined) units[good.name] = good.unit;
  return units;
}
/**
 * UNITS: the currency's name and the goods' units, when the town's definition gives any (v0
 * gives none, so its reference is unchanged). Amounts and quantities stay plain numbers.
 */
function units(policies: WorldCommandPolicies): string[] {
  const currency = policies.currencyUnit;
  const byGood = Object.entries(goodUnits(policies)).sort(byName);
  if (currency === undefined && byGood.length === 0) return [];
  return [
    `UNITS:${currency === undefined ? '' : ` money is counted in ${currency} (every amount of money here and in command results);`}${byGood.length ? ` goods are counted in ${byGood.map(([name, unit]) => `${name} ${unit}`).join(', ')}` : ''}.`,
  ];
}

/** District k >= 2 of a generated town suffixes every ID with -dKK; district 1 keeps the template's. */
const DISTRICT = /^(.*)-d(\d{2,})$/;
function district(id: string): { readonly base: string; readonly index: number } {
  const match = DISTRICT.exec(id);
  return match ? { base: match[1]!, index: Number(match[2]) } : { base: id, index: 1 };
}
/** "1-3, 5" for a sorted list of district numbers. */
function ranges(indexes: readonly number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < indexes.length; i++) {
    const start = indexes[i]!;
    while (i + 1 < indexes.length && indexes[i + 1] === indexes[i]! + 1) i++;
    parts.push(start === indexes[i] ? String(start) : `${start}-${indexes[i]}`);
  }
  return parts.join(', ');
}
/**
 * Lines per district, written with template (district-1) IDs; districts whose lines are identical
 * share one block. With one district this is just the lines.
 */
function byDistrict(lines: ReadonlyMap<number, readonly string[]>, what: string): string[] {
  const blocks = new Map<string, number[]>();
  for (const [index, list] of [...lines].sort(([a], [b]) => a - b)) {
    const key = list.join('\n');
    blocks.set(key, [...(blocks.get(key) ?? []), index]);
  }
  if (lines.size <= 1) return [...blocks.keys()];
  return [...blocks].flatMap(([block, indexes]) => [
    `${what} of district${indexes.length > 1 ? 's' : ''} ${ranges(indexes)}${indexes.some((i) => i > 1) ? ' (in district k >= 2 every ID ends in -dKK, e.g. -d02)' : ''}:`,
    block,
  ]);
}
/** Place IDs written once per template place with the districts that have it. */
function placeList(ids: readonly string[]): string {
  const byBase = new Map<string, number[]>();
  for (const id of ids) {
    const { base, index } = district(id);
    byBase.set(base, [...(byBase.get(base) ?? []), index]);
  }
  return [...byBase]
    .map(([base, indexes]) =>
      indexes.length === 1 && indexes[0] === 1
        ? base
        : `${base} (districts ${ranges([...indexes].sort((a, b) => a - b))})`,
    )
    .join(', ');
}

function places(world: WorldProjection): string[] {
  const all = Object.values(world.locations).sort((a, b) =>
    a.locationId.localeCompare(b.locationId, 'en'),
  );
  const lines = new Map<number, string[]>();
  // Links between districts, grouped by their two template places and seconds.
  const between = new Map<string, string[]>();
  for (const place of all) {
    const here = district(place.locationId);
    const links: string[] = [];
    for (const link of place.connections ?? []) {
      const there = district(link.targetLocationId);
      const seconds = n(link.travelDurationSeconds);
      if (there.index === here.index) links.push(`${there.base} ${seconds}`);
      else if (there.index < here.index) {
        const key = `${here.base} to ${there.base}, ${seconds} s`;
        between.set(key, [...(between.get(key) ?? []), `${here.index}-${there.index}`]);
      }
    }
    const line = `${here.base} ${place.kind} ${place.capacity ?? '-'} [${place.activityAffinities.join(' ')}]: ${links.join(', ') || '-'}`;
    lines.set(here.index, [...(lines.get(here.index) ?? []), line]);
  }
  return [
    'PLACES [city_observe {"view":"locations"}]: id kind capacity [activities]: neighbour seconds (uncongested; busy links and crowded places are slower; a journey takes the quickest chain).',
    ...byDistrict(lines, 'Places'),
    ...[...between].map(
      ([key, pairs]) => `Links between districts (${key}; district-district): ${pairs.join(' ')}`,
    ),
  ];
}

function sources(world: WorldProjection): string[] {
  const extraction = world.materials?.extraction;
  if (!extraction) return [];
  const lines = new Map<number, string[]>();
  for (const s of Object.values(extraction.sources).sort((a, b) =>
    a.id.localeCompare(b.id, 'en'),
  )) {
    const where = district(s.locationId);
    const line = `${s.commodity} ${district(s.id).base} at ${where.base}: ${n(s.energyCost)}/${n(s.satietyCost)}/${n(s.workMs / 1000)}, ${n(s.capacity)}, ${n(s.initialQuantity)}`;
    lines.set(where.index, [...(lines.get(where.index) ?? []), line]);
  }
  const regrowth = world.materials?.regrowth?.policy;
  return [
    `RAW SOURCES [sources_list] (${extraction.policy.version}): commodity source-id at place: energy/satiety/seconds per unit at base pace, labor slots, starting amount.${regrowth ? ` Below its starting amount a source regrows ${n(regrowth.fractionPerDay * 100)}% of it per ${n(regrowth.dayMs)} ms, whole units, never above it.` : ' Sources do not regrow.'}`,
    ...byDistrict(lines, 'Sources'),
  ];
}

function recipes(world: WorldProjection, units: GoodUnits = {}): string[] {
  const materials = world.materials;
  if (!materials) return [];
  const expertise = materials.expertise?.policy;
  const skilled = materials.skilledWork;
  const list = materials.policy.recipes;
  const oneTier =
    new Set(list.map((r) => r.minResidentialTier)).size === 1
      ? list[0]?.minResidentialTier
      : undefined;
  return [
    `RECIPES [production_recipes] (${materials.policy.version}, seeded): id: inputs -> outputs; energy/satiety/seconds per unit at base pace${oneTier === undefined ? '; minimum housing tier' : `; all need housing tier ${oneTier}+`}.${expertise ? ` Your own work on the same outputs shortens later time and effort (${expertise.version}: ratio ${n(expertise.progressRatio)} per ${n(expertise.referenceWorkMs)} ms practised, floor ${n(expertise.floorMultiplier)}x).` : ''}${skilled ? ` Your education shortens the time and effort of your new batches and gatherings (${skilled.version}): x ${n(skilled.minEfficiency)}/(${n(skilled.minEfficiency)}+${n(1 - skilled.minEfficiency)}*min(score,${n(skilled.educationScoreForFullEfficiency)})/${n(skilled.educationScoreForFullEfficiency)}), so 1x at score 0, ${n(skilled.minEfficiency)}x at ${n(skilled.educationScoreForFullEfficiency)}+${expertise ? `, times practice, floor ${n(skilled.combinedFloorMultiplier)}x` : ''}; a shared batch goes at its slowest worker's pace.` : ''}${materials.products ? ' Not listed: resident-defined products (production products).' : ''}`,
    ...list.map(
      (r) =>
        `${r.id}: ${goods(r.inputs, units)} -> ${goods(r.outputs, units)}; ${n(r.energyCost)}/${n(r.satietyCost)}/${n(r.workMs / 1000)}${oneTier === undefined ? `; tier ${r.minResidentialTier}` : ''}`,
    ),
  ];
}

function activeEmployment(world: WorldProjection) {
  const employment = world.publicEmployment;
  return employment
    ? publicEmploymentAtCycle(employment, Math.floor(world.clock.now / employment.cycleDurationMs))
    : undefined;
}
function activeHousing(world: WorldProjection) {
  return world.publicHousing ? publicHousingAt(world.publicHousing, world.clock.now) : undefined;
}

function publicJobs(world: WorldProjection): string[] {
  const active = activeEmployment(world);
  if (!active) return [];
  const labor = world.publicLabor?.configuration;
  const t = active.terms;
  const overrides = Object.entries(t.occupationCapacityOverrides)
    .sort(byName)
    .map(([name, capacity]) => `${name} ${n(capacity)}`);
  // public-services-v1: the wage residents set; otherwise the founding wage.
  const wage = (name: string) => {
    const w = labor ? publicLaborQuotedWage(world, name) : undefined;
    return w === undefined ? '-' : y(w);
  };
  if (world.openLabor) return openPublicJobs(world, active, overrides, wage);
  return [
    `PUBLIC JOBS [governance_employment; city_observe {"view":"rules","section":"labor"}] (employment rules revision ${active.revision}): a recruitment cycle is ${n(world.publicEmployment!.cycleDurationMs)} ms; applications per cycle by housing tier 1-${t.quotaByResidentialTier.length}: ${t.quotaByResidentialTier.join('/')}; new admissions per occupation per cycle ${n(t.defaultOccupationCapacity)}${overrides.length ? ` (except ${overrides.join(', ')})` : ''}; ranked by ${t.ranking.join(', ')}.${labor ? ` Work at ${placeList(labor.locationIds)}; wage quoted per ${n(labor.pay.referenceSeconds)} s, paid in proportion to time worked; effort ${n(labor.effort.energyCostPerHour)} energy + ${n(labor.effort.satietyCostPerHour)} satiety per hour.` : ''}`,
    'Required score = the higher of the floor and the score of the top eligibility share of residents, so it moves with their scores (city_observe {"view":"rules","section":"occupations"}). Applying uses up 1 prerequisite good.',
    `occupation public-wage/education-floor/eligibility-share/minimum-housing-tier/prerequisite-good: ${t.occupations
      .map(
        (o) =>
          `${o.occupationName} ${wage(o.occupationName)}/${n(o.educationFloor)}/${n(o.eligibilityShare)}/${o.minimumResidentialTier}/${o.prerequisiteCommodity ?? '-'}`,
      )
      .join('; ')}`,
  ];
}

/**
 * open-labor-v1: the same facts without tier or score columns while the terms in force have none
 * (every occupation tier 1, no floor, share 1); terms residents vote back are shown in full.
 */
function openPublicJobs(
  world: WorldProjection,
  active: NonNullable<ReturnType<typeof activeEmployment>>,
  overrides: readonly string[],
  wage: (name: string) => string,
): string[] {
  const labor = world.publicLabor?.configuration;
  const t = active.terms;
  const open = t.occupations.every(
    (o) => o.minimumResidentialTier === 1 && o.educationFloor === 0 && o.eligibilityShare === 1,
  );
  const flat = new Set(t.quotaByResidentialTier).size === 1;
  return [
    `PUBLIC JOBS [governance_employment; city_observe {"view":"rules","section":"labor"}] (employment rules revision ${active.revision}, ${world.openLabor!.version}): a recruitment cycle is ${n(world.publicEmployment!.cycleDurationMs)} ms; ${flat ? `applications per cycle: ${t.quotaByResidentialTier[0]} for everyone` : `applications per cycle by housing tier 1-${t.quotaByResidentialTier.length}: ${t.quotaByResidentialTier.join('/')}`}; new admissions per occupation per cycle ${n(t.defaultOccupationCapacity)}${overrides.length ? ` (except ${overrides.join(', ')})` : ''}; ${t.ranking.length === 1 && t.ranking[0] === 'submitted' ? 'openings go in order of application' : `ranked by ${t.ranking.join(', ')}`}.${labor ? ` Work at ${placeList(labor.locationIds)}; wage quoted per ${n(labor.pay.referenceSeconds)} s, paid in proportion to time worked; effort ${n(labor.effort.energyCostPerHour)} energy + ${n(labor.effort.satietyCostPerHour)} satiety per hour.` : ''}`,
    open
      ? 'Applying uses up 1 prerequisite good where one is listed. Private firms: whoever joins an open posting works there until they leave or the employer lets them go (business layoff).'
      : 'Required score = the higher of the floor and the score of the top eligibility share of residents, so it moves with their scores (city_observe {"view":"rules","section":"occupations"}). Applying uses up 1 prerequisite good. Private firms: whoever joins an open posting works there until they leave or the employer lets them go (business layoff).',
    open
      ? `occupation public-wage/prerequisite-good: ${t.occupations.map((o) => `${o.occupationName} ${wage(o.occupationName)}/${o.prerequisiteCommodity ?? '-'}`).join('; ')}`
      : `occupation public-wage/education-floor/eligibility-share/minimum-housing-tier/prerequisite-good: ${t.occupations.map((o) => `${o.occupationName} ${wage(o.occupationName)}/${n(o.educationFloor)}/${n(o.eligibilityShare)}/${o.minimumResidentialTier}/${o.prerequisiteCommodity ?? '-'}`).join('; ')}`,
  ];
}

function education(world: WorldProjection, policies: WorldCommandPolicies): string[] {
  const e = policies.educationSystem;
  if (!e) return [];
  const study = world.residentStudy?.configuration;
  const levels = Object.keys(e.levelTuitionPerHour).sort((a, b) => Number(a) - Number(b));
  const quotas = Object.entries(e.admissionQuotaByLevel ?? {}).sort(
    ([a], [b]) => Number(a) - Number(b),
  );
  return [
    `EDUCATION [city_observe {"view":"rules","section":"education"} and {"view":"rules","section":"study"}] (${e.policyVersion}): score for levels 1-${e.levelScoreThresholds.length}: ${e.levelScoreThresholds.join('/')}; compulsory levels ${(e.compulsoryLevels ?? []).join(', ') || '-'}; tuition per hour at current level ${levels.join('/')}: ${levels.map((l) => y(e.levelTuitionPerHour[Number(l)]!)).join('/')}.${study ? ` Study at ${placeList(study.locationIds)}: ${perHour(study.source.educationRatePerSecond)} score per hour${e.employedStudyEfficiencyRatio === undefined ? '' : `, x${n(e.employedStudyEfficiencyRatio)} while employed`}.` : ''}${e.examCycleDurationMs === undefined ? '' : ` Exams decided each ${n(e.examCycleDurationMs)} ms cycle`}${quotas.length ? `; admitted share by target level ${quotas.map(([l, q]) => `${l}: ${n(q)}`).join(', ')}` : ''}${e.vocationalTrackShare === undefined ? '' : `; vocational track share ${n(e.vocationalTrackShare)}`}.`,
  ];
}

function housing(world: WorldProjection, units: GoodUnits = {}): string[] {
  const active = activeHousing(world);
  if (!active) return [];
  // open-labor-v1: no education column while no upgrade asks for a score.
  if (
    world.openLabor &&
    active.terms.standards.every((s) => !s.upgrade || s.upgrade.minEducationScore === 0)
  )
    return [
      `HOUSING [governance_housing] (housing rules revision ${active.revision}): upkeep per hour = tier rate + ${y(active.terms.landValueCoefficientPerHour)} x land value index of your residence. Upgrading one tier costs only its price. tier: rate; upgrade cost: ${active.terms.standards
        .map(
          (s) =>
            `${s.tier}: ${y(s.upkeepPerHour)}${s.upgrade ? `; ${y(s.upgrade.currencyCost)}${Object.keys(s.upgrade.inventoryCosts).length ? ` + ${goods(s.upgrade.inventoryCosts, units)}` : ''}` : ''}`,
        )
        .join(' | ')}`,
    ];
  return [
    `HOUSING [governance_housing] (housing rules revision ${active.revision}): upkeep per hour = tier rate + ${y(active.terms.landValueCoefficientPerHour)} x land value index of your residence. tier: rate; upgrade cost, minimum education score: ${active.terms.standards
      .map(
        (s) =>
          `${s.tier}: ${y(s.upkeepPerHour)}${s.upgrade ? `; ${y(s.upgrade.currencyCost)}${Object.keys(s.upgrade.inventoryCosts).length ? ` + ${goods(s.upgrade.inventoryCosts, units)}` : ''}, ${n(s.upgrade.minEducationScore)}` : ''}`,
      )
      .join(' | ')}`,
  ];
}

function money(world: WorldProjection, policies: WorldCommandPolicies): string[] {
  const tax = policies.tax;
  const outside = Object.keys(world.marketPools).sort((a, b) => a.localeCompare(b, 'en'));
  return [
    ...(outside.length
      ? [
          `OUTSIDE MARKET: trades only ${outside.join(', ')}; prices move with each trade${policies.tradeActivity ? `; a trade takes ${n(policies.tradeActivity.durationSeconds)} s` : ''}.`,
        ]
      : []),
    ...outsideTrader(world),
    ...(tax
      ? [
          `TAX [governance_status] (${tax.policyVersion}, public policy revision ${world.governance?.revision ?? 0}): trade ${n(tax.tradeTaxRate)} of sale proceeds; income ${tax.incomeTaxBrackets.map((b) => `${n(b.rate)} ${b.upToAmount === null ? 'above' : `up to ${y(b.upToAmount)}`}`).join(', ')}${tax.dividendTaxRate === undefined ? '' : `; dividends ${n(tax.dividendTaxRate)}`}.`,
        ]
      : []),
  ];
}

/** outside-market-trader-v1: what the outside charges and how it moves (the rule, not prices). */
function outsideTrader(world: WorldProjection): string[] {
  const p = world.outsideTrader?.policy;
  const fee = world.outsideTrader?.fee;
  if (!p) return [];
  const s = p.shock;
  return [
    `OUTSIDE TRADER [city_observe {"view":"market"}] (${p.version}): the outside buys at spot x ${n(1 - p.halfSpread)} and sells at spot x ${n(1 + p.halfSpread)} (also for export and import); the difference stays outside.${fee ? ` Directional fee (${fee.version}): a trade that moves the price back toward the outside reference pays less (never beyond the band), and a trade that pushes it further pays more, up to ${n(fee.maxHalfSpread)} added to the half spread; the outside's own reserves keep the spot unchanged when they are topped up (external-market-liquidity-v2). A buy with a budget spends the budget on the pool amount and adds the fee.` : ''} Every ${n(p.intervalMs / 3_600_000)} h each outside price moves ${n(p.dailyReversion)} of the way back toward its reference price, whatever residents do. On a seeded ${n(s.dailyProbability)} of days without one, an outside event shifts one good's reference price by ${n(s.minMagnitude)}-${n(s.maxMagnitude)} for ${n(s.minDays)}-${n(s.maxDays)} days. Reference prices of processed goods are at least their inputs' x ${n(1 + p.valueAddedPremium)}. The market view also lists completed orders between residents (good, unit price, quantity, time; no names).`,
  ];
}

/** public-offices-v1: the seats and their powers (seed content) and the bank rates in force. */
function publicOffices(world: WorldProjection): string[] {
  const o = world.publicGovernance?.authority.offices;
  if (!o) return [];
  const day = o.policy.dayMs;
  const bank = world.publicBank;
  const bounds = PUBLIC_BANK_RATES_POLICY.bounds;
  const notice = officeNoticeOf(o.policy);
  const live = world.publicGovernance?.authority.procedure.electorateRule;
  return [
    `OFFICES [governance_offices] (${o.policy.version}): elected seats; the holder issues the listed actions with governance_act, each a public act checked like a voted decision.${notice ? ` Published acts (public-offices-v4): a setting act waits ${n(notice.settingNoticeMs / 3_600_000)} h, a payment of at least ${n(notice.largePaymentShare)} of the treasury waits ${n(notice.largePaymentNoticeMs / 3_600_000)} h, and a new holder takes the seat ${n(notice.seatingNoticeMs / 3_600_000)} h after winning; a pending act can be reversed by invalidate-decision before it takes effect.` : ' A holder acts alone and at once.'} ${o.offices.map((x) => `${x.id} ${x.title}: ${x.actions.join(', ')}; term ${n(x.termMs / day)} days; salary ${y(x.salaryPerDay)} per day from the treasury (unpaid part lapses)`).join(' | ')}.${live ? ` Direct votes (${live.version}) count the residents still in town: a proposal needs turnout and yes votes above ${n(live.turnoutShare)} and ${n(live.yesShare)} of them; its electorate is the snapshot of who was in town when it opened.` : ''}`,
    `ELECTIONS [governance_offices, governance_stand, governance_elect]: each seat's first election closes at simulation time ${o.foundedAt + o.policy.firstCloseAfterMs}, then at each term end; a seat without a holder (nobody stood, removal, death) elects ${n(o.policy.vacancyCloseAfterMs / day)} day later. Any living resident may stand and has one changeable ballot per seat; no quorum, most valid ballots wins, earlier candidacy breaks a tie; one seat per resident. A holder cannot pay themself. Residents reverse an act by a direct invalidate-decision naming the act (a standing setting returns; money paid is not returned) or vacate a seat by remove-officer.`,
    ...(bank
      ? [
          `BANK [governance_offices] (${bank.policyVersion} revision ${bank.revision}): deposits earn ${n(bank.terms.depositDailyInterestRate)} per day; new loans pay ${n(bank.terms.loanDailyInterestRate)} per day (issued loans keep their rate); reserve ratio ${n(bank.terms.reserveRatio)}. set-bank bounds: deposit ${n(bounds.depositDailyInterestRate.min)}-${n(bounds.depositDailyInterestRate.max)}, loan ${n(bounds.loanDailyInterestRate.min)}-${n(bounds.loanDailyInterestRate.max)}, deposit at most loan, reserve ${n(bounds.reserveRatio.min)}-${n(bounds.reserveRatio.max)}.`,
        ]
      : []),
  ];
}

/** town-courts-v1: the court's terms in force, their bounds and what a ruling can do. */
function courts(world: WorldProjection): string[] {
  const c = world.publicCourts;
  if (!c) return [];
  const t = c.terms.terms,
    b = c.policy.bounds,
    day = 86_400_000;
  const judge = world.publicGovernance?.authority.offices?.offices.find((o) =>
    o.actions.includes('rule-case'),
  );
  const setters = world.publicGovernance?.authority.offices?.offices
    .filter((o) => o.actions.includes('set-courts'))
    .map((o) => o.id);
  return [
    `COURTS [courts_cases, courts_read, courts_file, courts_answer, courts_rule] (${c.policy.version} terms revision ${c.terms.revision}): a party to an order, deposit or payment request files a case against the other party, paying a filing fee of ${y(t.filingFee)} to the treasury; one open case per record; at most ${t.docketCapacity} cases pending at once (a filing beyond is refused). The other party is told and may answer once. ${judge ? `The elected ${judge.id}` : 'The judge'} rules on a pending case they are not a party to: dismiss; divide what the order or deposit holds in escrow at that moment between the parties (held goods return to the seller); or order one party to pay the other at most ${y(t.maxOrderedPayment)}, paid from what the payer has, the rest recorded as shortfall and not owed. The ruling is executed at once and is a public office act; residents reverse it by a direct invalidate-decision naming the act (money moved is not returned) and can remove the judge. With no judge, cases wait; a case not ruled within ${n(t.pendingLimitMs / day)} days of filing lapses and its escrow follows its normal rules.`,
    `COURT TERMS [governance_propose set-courts${setters?.length ? `; governance_act by ${setters.join(', ')}` : ''}]: filingFee ${y(b.filingFee.min)}-${y(b.filingFee.max)}, maxOrderedPayment ${y(b.maxOrderedPayment.min)}-${y(b.maxOrderedPayment.max)}, pendingLimitMs ${b.pendingLimitMs.min}-${b.pendingLimitMs.max}, docketCapacity ${b.docketCapacity.min}-${b.docketCapacity.max} (whole numbers for the last two); new terms apply to cases filed after them.`,
  ];
}

/** resident-driven-provision-v1: no free food; relief is only what residents enacted. */
function relief(world: WorldProjection): string[] {
  const r = world.publicRelief;
  if (!r) return [];
  const t = r.current.terms;
  return [
    `RELIEF [governance_status] (${r.policy.version} revision ${r.current.revision}): nothing feeds a body for free. Relief is a public setting residents enact (set-relief by direct procedure${world.publicGovernance?.authority.offices?.offices.some((o) => o.actions.includes('set-relief')) ? ' or the office that lists it' : ''}): at each daily boundary every living resident whose axis is below the threshold is paid the amount from the treasury, whole, in resident-ID order; what the treasury cannot pay lapses. Bounds: threshold 0-${n(r.policy.maxBelow)}, amount 0-${y(r.policy.maxAmount)} (0 is off). In force: ${publicReliefOn(t) ? `${t.axis} below ${n(t.below)} -> ${y(t.amount)} per day` : 'off'}.`,
  ];
}

/** town-transit-v1: the network, its terms in force and what a day of service costs. */
function transit(world: WorldProjection): string[] {
  const s = world.publicTransit;
  if (!s) return [];
  const t = s.current.terms;
  const p = s.policy;
  const { departuresPerDay, operatingCostPerDay } = publicTransitDailyCost(s);
  const mayor = world.publicGovernance?.authority.offices?.offices.some((o) =>
    o.actions.includes('set-transit'),
  );
  return [
    `TRANSIT [transit_departures, transit_ride] (${s.policy.version} revision ${s.current.revision}): stops ${placeList(s.stops)}. ${t.headwayMinutes ? `Every ${n(t.headwayMinutes)} minutes from simulation time ${s.foundedAt} one departure leaves each stop with ${n(t.seats)} seats (first come, first served) and takes its riders straight to the stop each named in walking time / ${n(t.speedFactor)}.` : 'Service is suspended (headway 0): no departures.'} At a stop you pay the fare (${y(t.fare)}; held until departure, then the treasury's), wait for the first departure with a free seat among the next ${p.lookAheadDepartures} (refused if all are full) and ride; you can do nothing else until you arrive. Stop to stop, then walk. Each departure costs ${y(t.costPerDeparture)} to run (${n(departuresPerDay)} departures, ${y(operatingCostPerDay)} a day), paid when due from the ${p.budgetService} budget account, then the treasury; a departure they cannot pay is cancelled, its riders refunded. Terms are set by set-transit (direct procedure${mayor ? ' or the office that lists it' : ''}); booked rides keep their departure. Bounds: fare 0-${y(p.maxFare)} in whole cents; headway 0 or a multiple of ${n(p.gridMs / 60_000)} up to ${p.maxHeadwayMinutes} minutes; seats 1-${p.maxSeats}; speed ${n(p.minSpeedFactor)}-${n(p.maxSpeedFactor)} in steps of ${n(p.speedFactorStep)}; operating cost in whole cents, at least ceil(seats x speed x ${y(p.costPerSeatSpeed)}) (now ${y(publicTransitCostFloor(t))}), at most ${y(p.maxCostPerDeparture)}.`,
  ];
}

/** public-services-v1: who pays tuition and care, in what order, and how public wages settle. */
function services(world: WorldProjection): string[] {
  const s = world.publicServices;
  if (!s) return [];
  const p = s.policy,
    c = s.current.terms.care;
  const office = world.publicGovernance?.authority.offices?.offices.find((o) =>
    o.actions.includes('set-services'),
  );
  return [
    `PUBLIC SERVICES [governance_status; city_observe {"view":"fiscal"}] (${p.version} revision ${s.current.revision}): each budget account pays the service it is named for, then the treasury pays. Tuition: the public share of a compulsory level is paid by the ${p.accounts.tuition} account, then the treasury, as far as they can now; the student pays the rest, and a course is refused only if the student cannot pay that. Care: ${y(c.feePerHour)} per hour of treatment; ${n(c.publicShare)} of it paid by the ${p.accounts.care} account, then the treasury; the patient pays the rest; at most ${n(c.capacityPerHour)} admissions per clock hour, then refused until the next hour. Infrastructure costs: the ${p.accounts.infrastructure} account, then the treasury.${s.provision ? ` Staffed posts (${s.provision.policy.version}): ${s.provision.policy.posts.map((post) => `${post.service} at ${post.placeKind} by ${post.occupations.join('/')} (${n(post.perStaff)} per staff member)`).join('; ')}. A resident at the service's place with a post on duty provides it there: the fee (less the public share for care, nothing for compulsory study) goes to the service's own account, and a post's wage is paid from that account as the work happens; ${s.provision.policy.treasuryBackstop ? 'the treasury tops up what it cannot pay' : 'the treasury is not used when it cannot pay (the unpaid time lapses, never owed)'}. Public posts exist only for those services.` : ''} Public wages (PUBLIC JOBS public-wage column) ${s.provision ? 'of a service post are paid from that service account as work happens; other public work is refused' : 'are paid from the treasury as the work happens, at each settlement; nothing is reserved; when the treasury cannot pay, the work ends there and the unpaid part lapses (never owed)'}. Wages and care terms are set by set-services (direct procedure${office ? ` or ${office.id}` : ''}); bounds: wage 0-${y(p.maxWagePerHour)} per hour each, fee 0-${y(p.maxCareFeePerHour)} per hour, share 0-1, admissions 0-${n(p.maxCareCapacityPerHour)} per hour.`,
  ];
}

/** town-logistics-v1: the parcel network's rules and the terms in force (no parcels, no usage). */
function logistics(world: WorldProjection): string[] {
  const s = world.residentLogistics;
  if (!s) return [];
  const t = s.current.terms;
  const b = s.policy.bounds;
  const tier = (name: 'standard' | 'express') => {
    const x = t[name];
    return `${name}: ${y(x.baseFee)} + ${y(x.feePerMinute)}/min + ${y(x.feePerUnit)}/unit, transit x${n(x.speedFactor)}, ${x.dailyCapacityUnits ? `${n(x.dailyCapacityUnits)} units/day` : 'closed'}`;
  };
  const mayor = world.publicGovernance?.authority.offices?.offices.some((o) =>
    o.actions.includes('set-logistics'),
  );
  return [
    `LOGISTICS [parcels_quote, parcels_list; governance_status] (${s.policy.version} revision ${s.current.revision}): every place is a pickup point. Present and idle at one, you send goods you carry (or from a stock there you may withdraw from) to a named recipient at any pickup point; you pay fee = base + per-minute x uncongested travel minutes + per-unit x units to the treasury; transit = travel time x the tier factor (same place: at once). The goods are in custody until collected: the recipient collects there, idle, until the holding period ends; then the parcel goes back free, taking as long as it took, and waits at its origin for the sender. Each tier's daily capacity in units resets on the day grid from ${s.foundedAt}; a full tier refuses until then. An offer may have deliveryMode shipped (goods): the buyer names a pickup point in orders_create, the seller ships the paid order by parcel at the seller's cost, and collection is delivery (then confirm as usual); if the parcel goes back, either side may cancel and the payment returns.`,
    `In force: ${tier('standard')}; ${tier('express')}; holding ${n(t.holdingMs / 3_600_000)} h. Set by set-logistics (direct procedure${mayor ? ' or the mayor' : ''}) for parcels sent afterwards. Bounds: base ${y(b.baseFee.min)}-${y(b.baseFee.max)}, per-minute ${y(b.feePerMinute.min)}-${y(b.feePerMinute.max)}, per-unit ${y(b.feePerUnit.min)}-${y(b.feePerUnit.max)}, factor ${n(b.speedFactor.min)}-${n(b.speedFactor.max)}, capacity ${n(b.dailyCapacityUnits.min)}-${n(b.dailyCapacityUnits.max)} units/day (0 closes a tier), holding ${n(b.holdingMs.min / 3_600_000)}-${n(b.holdingMs.max / 3_600_000)} h.`,
  ];
}

/** Phase B commerce: enterprise sellers, one-step counters and the price comparison view. */
function commerce(world: WorldProjection): string[] {
  const c = world.residentCommerce;
  if (!c?.enterpriseSellers && !c?.counter) return [];
  return [
    `COMMERCE [offers_publish, offers_restock, orders_buy_now, market_compare] (${c.enterpriseSellers?.version ?? c.counter?.version ?? 'commerce'}):${c.enterpriseSellers ? " an enterprise's current management may publish an offer in its name: the seller of record is the publishing resident, while its money and goods move through the enterprise, and an insider (owner, shareholder, employee or controller, including a collective it belongs to) may not buy it." : ''}${c.counter ? ` A goods offer may hold a shelf of stock in commerce custody at the place it is sold; a buyer present there takes stock in one step at the fixed unit price, with no accept, pay, delivery or confirm rounds; the shelf is restocked with offers_restock and returns to the seller when withdrawn.` : ''} market_compare lists the outside's buy and sell quotes and every active goods offer for a good with its delivered unit price, place and delivery, newest offer first: by time, never by price, score or recommendation.`,
  ];
}

function body(policies: WorldCommandPolicies, world?: WorldProjection): string[] {
  const { sleepDeprivation: deprivation, calendar, sleep, seeDoctor } = policies;
  const decay = calendar?.physiologicalDecay;
  // public-services-v1: the care fee is the residents' setting (PUBLIC SERVICES).
  const treatment = world?.publicServices ? undefined : seeDoctor?.treatmentCost;
  const consumption = Object.entries(policies.consumption?.rules ?? {}).sort(byName);
  return [
    `BODY [city_observe {"view":"rules","section":"living"} and {"view":"rules","section":"criticalThresholds"}]: incapacitated below energy ${n(policies.criticalThresholds.energy)} or health ${n(policies.criticalThresholds.health)}; satiety at most ${n(policies.maxSatiety)}.${deprivation ? ` Below energy ${n(deprivation.energyThreshold)} health falls ${perHour(deprivation.healthDecayPerSecond)} per hour, not below ${n(deprivation.minHealth)}.` : ''}${calendar ? ` A day is ${n(calendar.dayLengthMs)} ms.` : ''}${decay ? ` Passive loss ${n(decay.energyPerHour)} energy + ${n(decay.satietyPerHour)} satiety per hour.` : ''}${sleep ? ` Sleep restores ${perHour(sleep.energyRecoveryPerSecond)} energy per hour up to ${n(sleep.maxEnergy)}.` : ''}${seeDoctor ? ` Treatment restores ${perHour(seeDoctor.healthRecoveryPerSecond)} health per hour up to ${n(seeDoctor.maxHealth)}${treatment ? ` for ${perHour(treatment.currencyCostPerSecond)} money per hour` : ''}.` : ''}`,
    ...(consumption.length
      ? [
          `USE GOODS [city_observe {"view":"rules","section":"consumption"}]: ${consumption.map(([name, rule]) => `${name} ${rule.kind} ${n(rule.utilityPoints)} utility${rule.kind === 'durable' && rule.lifetimeSeconds !== undefined ? ` for ${n(rule.lifetimeSeconds)} s` : ''}`).join('; ')}.`,
        ]
      : []),
  ];
}

/**
 * resident-harness-v2: the groups of the town's versioned mechanisms, one line each, replacing the
 * per-resident list of every operation in English. An operation that needs a role is not hidden:
 * the line names the roles its group asks for.
 */
function mechanisms(enabled: readonly string[]): string[] {
  const operations = enabledFeatureOperations(enabled);
  if (operations.length === 0) return [];
  return [
    'MECHANISMS [town {"command": "<group>"} lists a group\'s operations with their arguments; an operation also runs by its own name, e.g. town {"command": "ledger.statement", "args": {…}}]: group — purpose (operations; roles some of them need).',
    ...FEATURE_GROUPS.flatMap((group) => {
      const members = operations.filter((operation) => featureGroupOf(operation.name) === group);
      if (members.length === 0) return [];
      const roles = [
        ...new Set(
          members.flatMap((operation) => {
            const gate = featureGateOf(operation.description);
            return gate?.kind === undefined ? [] : [gate.label];
          }),
        ),
      ];
      return [
        `${group.key} — ${group.plain} (${members.length}${roles.length === 0 ? '' : `; 需要：${roles.join('、')}`})`,
      ];
    }),
  ];
}

/**
 * Everything `buildTownReference` reads, by identity (projections are replaced, not mutated) plus
 * the active rule revisions, so a caller can reuse the last reference while these are unchanged.
 * The remaining policies come from the manifest seed.
 */
export function townReferenceInputs(world: WorldProjection): readonly unknown[] {
  const m = world.materials;
  return [
    world.locations,
    m?.extraction?.sources,
    m?.policy,
    m?.regrowth?.policy,
    m?.expertise?.policy,
    m?.skilledWork,
    m?.products !== undefined,
    world.publicEmployment,
    activeEmployment(world)?.revision,
    world.publicLabor?.configuration,
    world.residentStudy?.configuration,
    world.publicHousing,
    activeHousing(world)?.revision,
    Object.keys(world.marketPools).join('\n'),
    world.governance,
    world.educationAuthority?.institution,
    world.residentVitality?.policy,
    world.publicGovernance?.authority.offices?.offices,
    world.publicBank,
    world.outsideTrader?.policy,
    world.outsideTrader?.fee,
    world.publicServices?.provision,
    world.residentCommerce?.enterpriseSellers,
    world.residentCommerce?.counter,
    world.publicGovernance?.authority.procedure.electorateRule,
    world.publicRelief?.current,
    world.publicTransit?.current,
    world.publicServices?.current,
    world.residentLogistics?.current,
    world.publicCourts?.terms,
  ];
}

/** The reference for the town as it is now. Pure: equal town-wide facts give equal bytes. */
export function buildTownReference(
  world: WorldProjection,
  policies: WorldCommandPolicies,
  options: {
    readonly capabilityCatalog?: string;
    /** The feature keys the town enabled at founding: their operations' groups are listed. */
    readonly mechanisms?: readonly string[];
  } = {},
): TownReference {
  const employment = activeEmployment(world)?.revision;
  const housingRevision = activeHousing(world)?.revision;
  const revisions = {
    ...(employment === undefined ? {} : { employmentRules: employment }),
    ...(housingRevision === undefined ? {} : { housingRules: housingRevision }),
    publicPolicy: world.governance?.revision ?? 0,
    ...(world.publicBank ? { bankRates: world.publicBank.revision } : {}),
    ...(world.publicRelief ? { relief: world.publicRelief.current.revision } : {}),
    ...(world.publicTransit ? { transit: world.publicTransit.current.revision } : {}),
    ...(world.publicServices ? { services: world.publicServices.current.revision } : {}),
    ...(world.residentLogistics ? { logistics: world.residentLogistics.current.revision } : {}),
    ...(world.publicCourts ? { courtTerms: world.publicCourts.terms.revision } : {}),
    catalog: options.capabilityCatalog ?? OPEN_CAPABILITY_CATALOG_VERSION,
  };
  const sections = [
    units(policies),
    places(world),
    sources(world),
    recipes(world, goodUnits(policies)),
    publicJobs(world),
    education(world, policies),
    housing(world, goodUnits(policies)),
    money(world, policies),
    publicOffices(world),
    courts(world),
    relief(world),
    transit(world),
    services(world),
    logistics(world),
    commerce(world),
    body(policies, world),
    mechanisms(options.mechanisms ?? []),
  ].filter((section) => section.length > 0);
  const text = [
    `TOWN REFERENCE (${TOWN_REFERENCE_VERSION}; ${Object.entries(revisions)
      .map(([k, v]) => `${k} ${v}`)
      .join(', ')})`,
    'Same for every resident; built from the rules in force when this opportunity began; complete for each topic as of these revisions; [..] = commands that show it. Not here: prices, amounts left, slots in use, people, applications, anything about you.',
    ...sections.map((section) => section.join('\n')),
  ].join('\n\n');
  return {
    version: TOWN_REFERENCE_VERSION,
    digest: createHash('sha256').update(text).digest('hex'),
    revisions,
    text,
  };
}
