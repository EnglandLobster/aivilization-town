/**
 * The affordance providers of the first generation-2 town, one per domain. Each lists only what
 * the resident can do here and now (or remotely in an app), with today's price; the world still
 * decides every call. Order is physical (newest counter first, then the resident's own things).
 */
import { proficiencyWords } from '../workProficiency';
import { dailyDepreciation } from '../equipment';
import { isTimeWeightedBank, isUnresolvedDefault, outstandingLoanDebt } from '@aivilization/credit';
import { netOpenJobSlots } from '@aivilization/enterprise';
import { acceptRefusal, legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { agreementAcceptBlockedReason, courtFactsFor } from '../agreements/agreementViews';
import { commuteWindowsOverlap } from '../routines/routineSpec';
import { reviewableFacts } from '../reviews/reviewAdapters';
import type { Offer } from '@aivilization/commerce';
import { getSpotPrice, outsideQuote, type OutsidePortV3Terms } from '@aivilization/economy';
import { asAgentId } from '@aivilization/sim-core';
import {
  calculateRecruitmentCycleNumber,
  publicEmploymentAtCycle,
  publicEmploymentQuota,
  type PublicEmploymentTerms,
} from '@aivilization/society';
import {
  charterSuspendsActor,
  clinicStaffOnDuty,
  closeEnterpriseRefusal,
  commercialBankDepositRefusal,
  commercialBankWithdrawRefusal,
  enterpriseWorkplace,
  firmRecipeUnitsInStock,
  fundEnterpriseRefusal,
  hasPrivateEmployment,
  homeTitlesOf,
  joinEnterpriseRefusal,
  laborEffortBudgetRefusal,
  payDividendRefusal,
  parseEnterprisePartyId,
  postEnterpriseJobRefusal,
  productRecordOf,
  propertyRegistryOf,
  publicPostVacancies,
  readStandingCrops,
  readW3CityProjection,
  readW4BankingState,
  standingCropHarvestRecipe,
  standingCropIdFromRecipe,
  standingCropRecipeId,
  stateOwnedRecordOf,
  streetFootfallAt,
  townBankDepositRefusal,
  townBankLoanEligibility,
  townBankRepayDefaultedLoanRefusal,
  townBankWithdrawRefusal,
  activeMarketStallAt,
  type TownDefinition,
} from '@aivilization/world';
import {
  enterpriseInsider,
  isEnterpriseOperational,
  type EnterpriseState,
} from '@aivilization/enterprise';
import { ToolRefusal } from '../arguments';
import { householdVoting, officeRefusal, proposalProgress, voiceTerms } from '../gen2/townVoice';
import {
  householdResolver,
  openPetitionGroups,
  PETITION_TOPICS,
  petitionAnswerContent,
  petitionContent,
} from '../gen2/petitions';
import { householdProposeRefusal } from '../household/householdTools';
import { residenceRightAt } from '../housing/residencePermit';
import { propertyShareOf } from '@aivilization/premises';
import { PUBLIC_CREDITOR } from '../housing/publicRent';
import { partyIdsFor, townRepresentativeOf } from '../agreements/agreementPolicy';
import { g2Enabled } from '../g2FeatureSelection';
import { recurringPaymentsOf } from '@aivilization/agreements';
import { countyOpeningOfDefinition } from '../countyV2Founding';
import { countersIn } from '../nearby/nearbyIndex';
import { readCents, readTime, timeText, yuanText } from '../units/humanUnits';
import {
  nameOf,
  type Affordance,
  type AffordanceContext,
  type AffordanceProvider,
} from './affordances';
import {
  marketRelevance,
  marketRelevanceScore,
  maxPortImportQty,
  portQuote,
  sourcingFactsText,
  materialCostFacts,
} from './sourcing';
import {
  publicPostPlacesOf,
  travelFactsFrom,
  travelFactsToPlaces,
  withTravelFacts,
} from './travelFacts';
import { w3InstitutionProvider } from './w3InstitutionProviders';
import { w3CommerceProvider } from './w3CommerceProviders';
import { servicesProvider } from './servicesProviders';
import { renqingAnswerAffordances, renqingProvider } from './renqingProviders';
import { renqingEnabled } from '../renqing/renqingViews';
import { w3KnowledgeAndFranchiseProvider } from './w3KnowledgeAndFranchiseProviders';
import { demandCallProvider } from './demandCallProviders';
import { marketDayProvider } from './marketDayProviders';
import { townRulesProvider } from './townRulesProviders';
import {
  defaultDefinitionLineUnavailable,
  factoryLineSummaries,
  factoryLineWorkAffordances,
  industryFactoryProvider,
} from './industryFactoryProviders';
import { w3LandAndBuildProvider } from './w3PropertyProviders';
import {
  outsidePortV3DisplayQuote,
  outsidePortV3MaxBuyQty,
  outsidePortV3SeedOf,
  outsidePortV3TermsOf,
} from '../outsidePortV3Commands';
import { commonsProvider } from './commonsProviders';
import { outworkProvider } from './outworkProviders';
import { onlineTradeProvider } from './onlineTradeProviders';
import {
  firmUtilityOutage,
  fiscalGovernmentProvider,
  insuranceProvider,
  utilityAndEnvironmentProvider,
} from './fiscalProviders';
import { interTownProvider } from './interTownProviders';
import { leisureProvider } from './leisureProviders';

const placeOf = (c: AffordanceContext) => c.state.world.agents[c.actorId]?.locationId ?? undefined;

/**
 * A menu's "walk there" handle: the same body intent as the resident's own `go` (walking mode),
 * so arrival wakes the resident, the route uses the body's bound terms, and it replaces rather
 * than races an intent they already have. Towns without the body layer keep the direct command.
 */
function travelCall(
  c: AffordanceContext,
  to: string,
  note = `go to ${to}`,
): { readonly name: string; readonly arguments: Readonly<Record<string, unknown>> } {
  const body = c.state.body;
  if (body === undefined) return { name: 'world.move', arguments: { targetLocationId: to } };
  const now = c.state.world.clock.now;
  return {
    name: 'body.plan',
    arguments: {
      note,
      validUntil: Math.min(now + 6 * 3_600_000, now + body.maxIntentLifetimeMs),
      legs: [{ kind: 'go', to, travel: { mode: 'walk' } }],
      replace: true,
    },
  };
}
const goodLabelOf = (c: AffordanceContext, commodity: string): string =>
  productRecordOf(c.state.world, commodity)?.displayName ?? commodity;
const affinities = (c: AffordanceContext, placeId: string | undefined) =>
  placeId === undefined ? [] : (c.state.world.locations[placeId]?.activityAffinities ?? []);
const HOUR_SECONDS = 3600;
const timeOf = (at: number, day: number) => timeText(at, day);

const ACTIVITY_WORDS: Readonly<Record<string, string>> = {
  labor: '上班',
  sleep: '睡觉',
  education: '学习',
  healthcare: '看病',
  production: '生产',
  travel: '赶路',
};
/** The resident's own exclusive activity now and until when, or undefined when free. */
export function busyUntil(
  c: AffordanceContext,
): { readonly activity: string; readonly until: number } | undefined {
  const w = c.state.world;
  const a = w.activityTimeByAgent?.[c.actorId];
  if (a === undefined || !(a.availableAt > w.clock.now)) return undefined;
  return { activity: ACTIVITY_WORDS[a.activity] ?? a.activity, until: a.availableAt };
}

/**
 * Whether the world takes `world.work` from this resident here: an employee at a workplace of
 * their employer, or a public job holder at their post. A firm's owner is not on its payroll.
 */
function worksHere(c: AffordanceContext): boolean {
  const w = c.state.world;
  const agent = w.agents[c.actorId];
  const place = placeOf(c);
  if (agent === undefined || agent.job === null || place === undefined) return false;
  if (hasPrivateEmployment(w, c.actorId)) return firmHere(c) !== undefined;
  return publicPostPlaces(c)?.includes(place) === true;
}

/**
 * Where the resident's public job is worked, or undefined when they hold none: the definition's
 * public posts, or (a town without them) any public workplace. An owner of a firm whose town keeps
 * owners off the public payroll holds no public job.
 */
function publicPostPlaces(c: AffordanceContext): readonly string[] | undefined {
  const w = c.state.world;
  const job = w.agents[c.actorId]?.job;
  const labor = w.publicLabor?.configuration;
  if (job === null || job === undefined || labor === undefined) return undefined;
  if (hasPrivateEmployment(w, c.actorId) || !Object.hasOwn(labor.occupationWages, job))
    return undefined;
  if (
    labor.enterpriseOwnersExcluded === true &&
    Object.values(w.enterprises).some((e) => e.status === 'active' && e.ownerAgentId === c.actorId)
  )
    return undefined;
  return (
    labor.occupationPlaces?.[job] ??
    labor.posts?.find((candidate) => candidate.occupations.includes(job))?.locationIds ??
    labor.locationIds
  );
}

/**
 * The firm a resident works in here: their employer (a workplace of it), or a firm they own and
 * are not on the payroll of, at its place. Undefined: none here.
 */
function firmHere(
  c: AffordanceContext,
): { readonly firm: EnterpriseState; readonly owner: boolean } | undefined {
  const w = c.state.world;
  const agent = w.agents[c.actorId];
  const place = placeOf(c);
  if (agent === undefined || place === undefined) return undefined;
  const firms = Object.values(w.enterprises)
    .filter((e) => e.status === 'active')
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
  const employer = firms.find(
    (e) => (e.employeeAgentIds as readonly string[]).includes(c.actorId) && agent.job !== null,
  );
  if (employer !== undefined)
    return enterpriseWorkplace(w, employer.enterpriseId, place) !== undefined
      ? { firm: employer, owner: false }
      : undefined;
  const owned = firms.find(
    (e) =>
      e.ownerAgentId === c.actorId &&
      e.placeId === place &&
      enterpriseWorkplace(w, e.enterpriseId, place) !== undefined,
  );
  return owned === undefined ? undefined : { firm: owned, owner: true };
}

/**
 * Work here: for a firm, each of its trade's recipes its stock has the inputs for (the work makes
 * that good into the firm's stock), or plain work when it can make none; an owner works their own
 * firm for no wage, making its goods. A public job holder works at their post.
 */
function workAffordances(c: AffordanceContext): Affordance[] {
  const agent = c.state.world.agents[c.actorId];
  if (agent === undefined) return [];
  const hours = (quantity: number) => Math.min(quantity === 1 ? 4 : quantity, 8) * HOUR_SECONDS;
  const here = firmHere(c);
  if (here === undefined) {
    if (!worksHere(c) || agent.job === null) return [];
    if (
      laborEffortBudgetRefusal({
        projection: c.state.world,
        actorId: c.actorId,
        laborSeconds: hours(1),
        policies: c.policies,
        publicPost: true,
      }) !== undefined
    )
      return [];
    return [
      {
        identity: ['work', agent.job, placeOf(c)],
        snapshot: [],
        label: `上班做${agent.job}，4 小时（数量写小时数）`,
        needs: 'quantity',
        call: ({ quantity }) => ({
          name: 'world.work',
          arguments: { occupationName: agent.job, laborSeconds: hours(quantity) },
        }),
      },
    ];
  }
  if (
    laborEffortBudgetRefusal({
      projection: c.state.world,
      actorId: c.actorId,
      laborSeconds: hours(1),
      policies: c.policies,
    }) !== undefined
  )
    return [];
  const { firm, owner } = here;
  const occupation = owner ? (agent.job ?? firm.occupationName) : agent.job!;
  const outageCarrier = firmUtilityOutage(c.state.world, firm.enterpriseId);
  const usingFactoryLines =
    c.policies.industryFactory !== undefined && c.policies.useSpace !== undefined;
  const recipes =
    outageCarrier !== undefined || usingFactoryLines
      ? []
      : (c.policies.firmRecipes ?? []).filter(
          (r) =>
            r.industryTag === firm.industryTag &&
            firmRecipeUnitsInStock(r, firm.inventory, c.policies.useSpace) >= 1,
        );
  const out: Affordance[] = [];
  const dayMs = c.policies.calendar?.dayLengthMs ?? 86_400_000;
  const ripeCrops = Object.values(readStandingCrops(c.state.world) ?? {})
    .filter(
      (crop) =>
        crop.enterpriseId === firm.enterpriseId &&
        crop.locationId === placeOf(c) &&
        crop.status === 'ready' &&
        crop.remainingQuantity > 0,
    )
    .sort((a, b) => a.spoilAt - b.spoilAt || a.cropId.localeCompare(b.cropId, 'en'));
  for (const crop of ripeCrops) {
    const recipeId = standingCropRecipeId(crop.cropId);
    const perHour = Math.floor(3_600_000 / crop.harvestWorkMsPerUnit);
    out.push({
      identity: ['harvest-crop', firm.enterpriseId, crop.cropId],
      snapshot: [Math.floor(crop.remainingQuantity), crop.status],
      label: `${owner ? `在自家${firm.name}` : `上班做${occupation}`}收割在田${crop.commodity}${recipeId === firm.productionRecipeId ? '（店里在做的）' : ''}（待收 ${Math.floor(crop.remainingQuantity)} 公斤，${timeText(crop.spoilAt, dayMs)}后烂在地里；每小时约收 ${perHour} 公斤），4 小时（数量写小时数）：收割入${firm.name}库存`,
      needs: 'quantity',
      call: ({ quantity }) => ({
        name: 'world.work',
        arguments: {
          occupationName: occupation,
          laborSeconds: hours(quantity),
          enterpriseId: firm.enterpriseId,
          recipeId,
        },
      }),
    });
  }
  for (const recipe of recipes) {
    const units = firmRecipeUnitsInStock(recipe, firm.inventory, c.policies.useSpace);
    const minutes = recipe.workMs / 60_000;
    out.push({
      identity: ['make', firm.enterpriseId, recipe.id],
      snapshot: [Math.min(units, 9999)],
      label: `${owner ? `在自家${firm.name}干活（不领工钱）` : `上班做${occupation}`}，做 ${goodsText(recipe.outputs)}${recipe.id === firm.productionRecipeId ? '（店里在做的）' : ''}（每份要 ${goodsText(recipe.inputs)}；每份料本：${materialCostFacts(c, recipe.inputs, { asEnterpriseId: firm.enterpriseId })}；约 ${minutes < 1 ? '不到 1' : short(minutes)} 分钟一份；店里的料够做 ${units} 份），4 小时（数量写小时数）：做出的货进${firm.name}的库存`,
      needs: 'quantity',
      call: ({ quantity }) => ({
        name: 'world.work',
        arguments: {
          occupationName: occupation,
          laborSeconds: hours(quantity),
          enterpriseId: firm.enterpriseId,
          recipeId: recipe.id,
        },
      }),
    });
  }
  const lineHandles = factoryLineWorkAffordances({
    c,
    firm,
    owner,
    occupation,
    hours,
    outage: outageCarrier !== undefined,
  });
  out.push(...lineHandles);
  const line = (c.policies.firmRecipes ?? []).find(
    (r) => r.id === firm.productionRecipeId && r.industryTag === firm.industryTag,
  );
  if (
    !owner &&
    recipes.length === 0 &&
    ripeCrops.length === 0 &&
    lineHandles.length === 0 &&
    !defaultDefinitionLineUnavailable(c, firm)
  )
    out.push({
      identity: ['work', occupation, firm.enterpriseId],
      snapshot: [],
      label: `上班做${occupation}${line === undefined ? '' : `（产线在做 ${goodsText(line.outputs)}，眼下料不够，做不出货）`}，4 小时（数量写小时数）`,
      needs: 'quantity',
      call: ({ quantity }) => ({
        name: 'world.work',
        arguments: {
          occupationName: occupation,
          laborSeconds: hours(quantity),
          enterpriseId: firm.enterpriseId,
        },
      }),
    });
  return out;
}

const goodsText = (table: Readonly<Record<string, number>>) =>
  Object.entries(table)
    .filter(([, n]) => n > 0)
    .map(([good, n]) => (n === 1 ? good : `${good} ${short(n)}`))
    .join('、');

/** This recruitment cycle's public-job applications: used, allowed, occupations applied for. */
export function publicApplications(c: AffordanceContext):
  | {
      readonly used: number;
      readonly allowed: number;
      readonly applied: ReadonlySet<string>;
      readonly nextCycleAt: number | undefined;
      readonly cycle: number;
      /** How many this cycle admits to a post (the terms in force this cycle). */
      readonly capacity: (occupation: string) => number;
      /** How many applied to a post this cycle, still waiting for the cycle's end. */
      readonly applicants: (occupation: string) => number;
      readonly occupations: readonly string[];
    }
  | undefined {
  const w = c.state.world;
  const agent = w.agents[c.actorId];
  if (w.publicEmployment === undefined || agent === undefined) return undefined;
  const cycleDurationMs = c.policies.jobApplication?.recruitmentCycle?.cycleDurationMs;
  const cycle =
    cycleDurationMs === undefined
      ? 0
      : calculateRecruitmentCycleNumber({ simulationTime: w.clock.now, cycleDurationMs });
  let allowed: number;
  let terms: PublicEmploymentTerms;
  try {
    const inForce = publicEmploymentAtCycle(w.publicEmployment, cycle)?.terms;
    if (inForce === undefined) return undefined;
    terms = inForce;
    allowed = publicEmploymentQuota(terms, agent.residentialTier);
  } catch {
    return undefined;
  }
  const thisCycle = (a: (typeof w.jobApplications)[number]) =>
    cycleDurationMs === undefined || a.cycleNumber === cycle;
  const mine = w.jobApplications.filter((a) => a.agentId === c.actorId && thisCycle(a));
  return {
    used: mine.length,
    allowed,
    applied: new Set(mine.map((a) => a.occupationName)),
    nextCycleAt: cycleDurationMs === undefined ? undefined : (cycle + 1) * cycleDurationMs,
    cycle,
    // A post with an establishment admits only into its vacant seats.
    capacity: (occupation) =>
      Math.min(
        terms.occupationCapacityOverrides[occupation] ?? terms.defaultOccupationCapacity,
        publicPostVacancies(w, occupation) ?? Number.MAX_SAFE_INTEGER,
      ),
    applicants: (occupation) =>
      w.jobApplications.filter(
        (a) => thisCycle(a) && a.occupationName === occupation && a.status === 'pending',
      ).length,
    occupations: terms.occupations.map((o) => o.occupationName),
  };
}

/**
 * The resident's own public applications, as lines: this cycle's, waiting for the cycle's end,
 * with each post's room and competition, and those decided in the last cycle with the outcome.
 * Live run 2: 177 tree reads of `governance employment` were residents checking exactly this.
 */
export function applicationLines(c: AffordanceContext, when: (at: number) => string): string[] {
  const applications = publicApplications(c);
  if (applications === undefined) return [];
  const w = c.state.world;
  const mine = w.jobApplications.filter((a) => a.agentId === c.actorId);
  const lines: string[] = [];
  const waiting = mine.filter(
    (a) => a.status === 'pending' && a.cycleNumber === applications.cycle,
  );
  if (waiting.length > 0)
    lines.push(
      `你申请的公岗：${waiting
        .map(
          (a) =>
            `${a.occupationName}（收 ${applications.capacity(a.occupationName)} 人，已有 ${applications.applicants(a.occupationName)} 人申请）`,
        )
        .join(
          '、',
        )}，${applications.nextCycleAt === undefined ? '本轮结束时' : `${when(applications.nextCycleAt)} `}放榜，按学历录取。`,
    );
  const REASONS: Readonly<Record<string, string>> = {
    'capacity-exhausted': '名额满了',
    'agent-matched-elsewhere': '你已被别的岗位录取',
  };
  const decided = mine.filter(
    (a) => a.status !== 'pending' && a.cycleNumber === applications.cycle - 1,
  );
  if (decided.length > 0)
    lines.push(
      `上一轮公岗放榜：${decided
        .map((a) =>
          a.status === 'accepted'
            ? `${a.occupationName} 录取了`
            : `${a.occupationName} 没录上（${REASONS[a.resolutionReason ?? ''] ?? a.resolutionReason ?? '未录取'}）`,
        )
        .join('、')}。`,
    );
  return lines;
}

/** Shelves of goods sold at this place, one step to buy (commerce-counter). */
/** Collectives whose charter lists this resident, for the same insider rule commerce execution uses. */
function memberCollectivesOf(c: AffordanceContext, actorId: string): readonly string[] {
  return Object.values(c.state.collectives?.charters ?? {})
    .filter((charter) => charter.members.includes(actorId))
    .map((charter) => charter.id);
}

/** The same eligibility the counter purchase executor checks: seller exists/operates and buyer is not an insider. */
function canBuyCounter(
  c: AffordanceContext,
  offer: Pick<Offer, 'sellerId' | 'sellerAccount'>,
): boolean {
  if (offer.sellerId === c.actorId) return false;
  if (offer.sellerAccount?.kind !== 'enterprise') return true;
  const firm = c.state.world.enterprises[offer.sellerAccount.id];
  if (firm === undefined || !isEnterpriseOperational(firm)) return false;
  return !enterpriseInsider(firm, c.actorId, memberCollectivesOf(c, c.actorId));
}

const counters: AffordanceProvider = {
  id: 'commerce-counters',
  here: (c) => {
    const place = placeOf(c);
    const offers = c.state.world.residentCommerce?.offers;
    if (place === undefined || offers === undefined) return [];
    return (
      [...(countersIn(offers).get(place) ?? [])]
        // A counter with an empty shelf sells nothing: it is not on the menu until restocked.
        .filter(
          (o) =>
            o.active &&
            o.counter === true &&
            (o.shelf ?? 0) > 0 &&
            o.placeId === place &&
            o.sellerId !== c.actorId &&
            canBuyCounter(c, o),
        )
        .sort((a, b) => b.at - a.at || a.id.localeCompare(b.id, 'en'))
        .flatMap((o): Affordance[] => {
          const good = goodLabelOf(c, o.commodity);
          const price = yuanText(Math.round(o.unitPrice));
          const shelf = o.shelf === undefined ? '' : `，架上 ${o.shelf}`;
          const personalCash = yuanText(Math.round(c.state.world.agents[c.actorId]?.balance ?? 0));
          // A shop's owner buys for the shop first: its cash, into its stock (live run 2: a grocer
          // buying a farm's vegetables could only take them into her own pocket). The personal
          // purchase stays right below, labelled with its own account and warehouse.
          const enterpriseOptions = ownedFirms(c)
            .filter((e) => o.sellerAccount?.id !== e.enterpriseId)
            .sort((a, b) => {
              const needs = (e: EnterpriseState) =>
                (c.policies.firmRecipes ?? []).some(
                  (recipe) =>
                    recipe.industryTag === e.industryTag &&
                    Object.hasOwn(recipe.inputs, o.commodity),
                )
                  ? 0
                  : 1;
              return needs(a) - needs(b) || a.enterpriseId.localeCompare(b.enterpriseId, 'en');
            })
            .map(
              (e): Affordance => ({
                identity: ['counter-for', o.id, e.enterpriseId],
                snapshot: [o.revision, o.unitPrice],
                unitPriceCents: Math.round(o.unitPrice),
                priceSide: 'pay',
                ...(o.shelf === undefined ? {} : { availableQuantity: o.shelf }),
                label: `【企业账户】以${e.name}的名义进 ${good}，每份 ${price}（${nameOf(c, o.sellerId)}${shelf}；扣${e.name}企业账户（余额 ${yuanText(Math.round(e.balance))}），货进${e.name}库存）`,
                needs: 'quantity',
                call: ({ quantity, newId }) => ({
                  name: 'orders.buy-now',
                  arguments: {
                    id: newId,
                    offerId: o.id,
                    offerRevision: o.revision,
                    quantity,
                    asEnterpriseId: e.enterpriseId,
                  },
                }),
              }),
            );
          const personal: Affordance = {
            identity: ['counter', o.id],
            snapshot: [o.revision, o.unitPrice],
            unitPriceCents: Math.round(o.unitPrice),
            priceSide: 'pay',
            ...(o.shelf === undefined ? {} : { availableQuantity: o.shelf }),
            label: `【个人账户】买 ${good}，每份 ${price}（${nameOf(c, o.sellerId)}${shelf}；扣你个人现金余额 ${personalCash}，货进你的个人库存）`,
            needs: 'quantity',
            call: ({ quantity, newId }) => ({
              name: 'orders.buy-now',
              arguments: { id: newId, offerId: o.id, offerRevision: o.revision, quantity },
            }),
          };
          return [...enterpriseOptions, personal];
        })
    );
  },
};

/** The resident's own body: eat what they hold, sleep at home, work their job, study. */
const body: AffordanceProvider = {
  id: 'body',
  here: (c) => {
    const agent = c.state.world.agents[c.actorId];
    // While the body is busy (working, asleep, studying, at the doctor's) the world refuses every
    // other act of it, so the menu offers none; `busyLine` says until when.
    if (agent === undefined || busyUntil(c) !== undefined) return [];
    const place = placeOf(c);
    const here = affinities(c, place);
    const out: Affordance[] = [];
    const edible = c.policies.satietyRecoveryByCommodity ?? {};
    for (const [commodity, quantity] of Object.entries(agent.inventory).sort(([a], [b]) =>
      a.localeCompare(b, 'zh'),
    )) {
      if (!(quantity > 0) || edible[commodity] === undefined) continue;
      out.push({
        identity: ['eat', commodity],
        snapshot: [],
        label: `吃自己的 ${commodity}（有 ${quantity}）`,
        needs: 'quantity',
        // Eating more than one holds is eating what one holds (the line shows how much).
        call: ({ quantity: eat }) => ({
          name: 'world.eat',
          arguments: { commodityName: commodity, quantity: Math.min(eat, quantity) },
        }),
      });
    }
    // Putting a thing into use: clothes worn, furniture set up, a month's detergent opened. What
    // is in use lasts its service life (living-needs-v2 reads it); the rest stays in the bag.
    const rules = c.policies.consumption?.rules ?? {};
    for (const [commodity, quantity] of Object.entries(agent.inventory).sort(([a], [b]) =>
      a.localeCompare(b, 'zh'),
    )) {
      const rule = rules[commodity];
      if (!(quantity >= 1) || rule === undefined || edible[commodity] !== undefined) continue;
      out.push({
        identity: ['use', commodity],
        snapshot: [],
        label:
          rule.kind === 'durable'
            ? `用上自己的 ${commodity}（有 ${short(quantity)}；用上了能用约 ${Math.round(rule.lifetimeSeconds / 86_400)} 天）`
            : `用掉自己的 ${commodity}（有 ${short(quantity)}）`,
        needs: 'quantity',
        call: ({ quantity: use }) => ({
          name: 'world.consume',
          arguments: { commodityName: commodity, quantity: Math.min(use, Math.floor(quantity)) },
        }),
      });
    }
    if (place !== undefined && place === agent.residenceLocationId)
      out.push({
        identity: ['sleep', place],
        snapshot: [],
        label: '在家睡觉，睡 8 小时（数量写小时数）',
        needs: 'quantity',
        call: ({ quantity }) => ({
          name: 'world.sleep',
          arguments: { durationSeconds: Math.min(quantity === 1 ? 8 : quantity, 8) * HOUR_SECONDS },
        }),
      });
    out.push(...workAffordances(c));
    out.push(...clinicAffordances(c));
    if (here.includes('study'))
      out.push({
        identity: ['study', place],
        snapshot: [],
        label: '在这里学习，2 小时（数量写小时数）',
        needs: 'quantity',
        call: ({ quantity }) => ({
          name: 'world.study',
          arguments: { durationSeconds: Math.min(quantity === 1 ? 2 : quantity, 8) * HOUR_SECONDS },
        }),
      });
    return out;
  },
};

/**
 * town-clinic-v1, the clinic chain: a resident who is ill sees where the clinic is (one step goes
 * there); at the clinic, with its doctor or nurse on duty, one step is a consultation at the
 * clinic's fee per hour, paid into the treasury that pays the staff, and ends the illness. Live
 * run 2: eight residents fell ill and none was treated, the clinic had no line on any menu.
 */
function clinicAffordances(c: AffordanceContext): Affordance[] {
  const clinic = c.policies.seeDoctor?.clinic;
  const w = c.state.world;
  const agent = w.agents[c.actorId];
  if (clinic === undefined || agent === undefined) return [];
  const place = placeOf(c);
  const feePerHour = Math.round(
    (c.policies.seeDoctor?.treatmentCost?.currencyCostPerSecond ?? 0) * HOUR_SECONDS,
  );
  if (place !== undefined && w.locations[place]?.kind === 'healthcare') {
    const staff = clinicStaffOnDuty(w, place, clinic);
    if (staff.length === 0) return [];
    return [
      {
        identity: ['see-doctor', place],
        snapshot: [feePerHour],
        unitPriceCents: feePerHour,
        priceSide: 'pay',
        label: `在这里看病，${staff.map((id) => `${nameOf(c, id)}（${w.agents[id]?.job ?? ''}）`).join('、')}在班，诊费每小时 ${yuanText(feePerHour)}，交给镇财政；默认 1 小时（数量写小时数）`,
        needs: 'quantity',
        call: ({ quantity }) => ({
          name: 'world.doctor',
          arguments: { durationSeconds: Math.min(quantity, 4) * HOUR_SECONDS },
        }),
      },
    ];
  }
  const ill = w.moodByAgent?.[c.actorId]?.illness !== undefined;
  if (!ill) return [];
  return Object.values(w.locations)
    .filter((l) => l.kind === 'healthcare')
    .sort((a, b) => String(a.locationId).localeCompare(String(b.locationId), 'en'))
    .map((l) => {
      const staff = clinicStaffOnDuty(w, String(l.locationId), clinic);
      return {
        identity: ['go-to-clinic', l.locationId],
        snapshot: [staff.length > 0],
        label: withTravelFacts(
          `你病了：去 ${l.name}（${l.locationId}）看病，诊费每小时 ${yuanText(feePerHour)}（${staff.length > 0 ? `眼下 ${staff.map((id) => nameOf(c, id)).join('、')} 在班` : '眼下没有医生护士在班'}）`,
          c,
          String(l.locationId),
        ),
        call: () => travelCall(c, String(l.locationId), `go to ${l.locationId} for the clinic`),
      };
    });
}

/** The bank app: the town bank and every commercial bank the resident has an account at. */
const banking: AffordanceProvider = {
  id: 'banking',
  apps: {
    银行: (c) => {
      const out: Affordance[] = [];
      if (c.state.world.bank !== undefined) {
        if (
          townBankDepositRefusal({ projection: c.state.world, agentId: c.actorId }) === undefined
        ) {
          out.push({
            identity: ['town-bank', 'deposit'],
            snapshot: [],
            label: '存钱到镇银行（写金额）',
            needs: 'amount',
            call: ({ amountCents }) => ({
              name: 'world.deposit',
              arguments: { amount: amountCents / 100 },
            }),
          });
        }
        if (
          townBankWithdrawRefusal({ projection: c.state.world, agentId: c.actorId }) === undefined
        ) {
          out.push({
            identity: ['town-bank', 'withdraw'],
            snapshot: [],
            label: '从镇银行取钱（写金额）',
            needs: 'amount',
            call: ({ amountCents }) => ({
              name: 'world.withdraw',
              arguments: { amount: amountCents / 100 },
            }),
          });
        }
        out.push(...townBankLoans(c));
      }
      for (const bank of Object.values(readW4BankingState(c.state.world)?.banks ?? {}).sort(
        (a, b) => a.bankId.localeCompare(b.bankId, 'en'),
      )) {
        if (bank.status !== 'active') continue;
        const call =
          (operation: string) =>
          ({ amountCents }: { amountCents: number }) => ({
            name: 'feature.invoke',
            arguments: { operation, payload: JSON.stringify({ bankId: bank.bankId, amountCents }) },
          });
        if (
          commercialBankDepositRefusal({
            projection: c.state.world,
            bankId: bank.bankId,
            holderId: c.actorId,
          }) === undefined
        ) {
          out.push({
            identity: ['bank', bank.bankId, 'deposit'],
            snapshot: [],
            label: `存钱到${bank.name}（写金额）`,
            needs: 'amount',
            call: call('bank.deposit'),
          });
        }
        if (
          commercialBankWithdrawRefusal({
            projection: c.state.world,
            bankId: bank.bankId,
            holderId: c.actorId,
          }) === undefined
        ) {
          out.push({
            identity: ['bank', bank.bankId, 'withdraw'],
            snapshot: [],
            label: `从${bank.name}取钱（写金额）`,
            needs: 'amount',
            call: call('bank.withdraw'),
          });
        }
      }
      return out;
    },
  },
};

/**
 * The town bank lends (`world.borrow`): what the resident may borrow now, at what rate, and how it
 * is paid back (a daily instalment from their account over the term); a loan in default is repaid
 * here (`world.repay_loan`). Live run 2: the bank took 16,000 元 of deposits and lent nothing,
 * because no menu offered a loan.
 */
function townBankLoans(c: AffordanceContext): Affordance[] {
  const bank = c.state.world.bank;
  const policy = c.policies.credit;
  if (bank === undefined || policy === undefined) return [];
  const out: Affordance[] = [];
  const me = asAgentId(c.actorId);
  const mine = Object.values(bank.loans)
    .filter((loan) => loan.borrowerAgentId === me)
    .sort((a, b) => a.issuedAt - b.issuedAt || a.loanId.localeCompare(b.loanId, 'en'));
  for (const loan of mine.filter(isUnresolvedDefault)) {
    if (
      townBankRepayDefaultedLoanRefusal({
        projection: c.state.world,
        agentId: c.actorId,
        loanId: loan.loanId,
      }) !== undefined
    )
      continue;
    const owed = Math.ceil(outstandingLoanDebt(loan));
    out.push({
      identity: ['town-bank', 'repay', loan.loanId],
      snapshot: [owed],
      label: `还镇银行拖欠的贷款（${loan.loanId}，欠 ${yuanText(owed)}；写还多少）`,
      needs: 'amount',
      call: ({ amountCents }) => ({
        name: 'world.repay_loan',
        arguments: { loanId: loan.loanId, amount: amountCents / 100 },
      }),
    });
  }
  const { limit, open, allowed } = townBankLoanEligibility({
    projection: c.state.world,
    agentId: c.actorId,
    policy,
  });
  if (allowed) {
    const yearly = Math.round(policy.loanDailyInterestRate * 365 * 1000) / 10;
    out.push({
      identity: ['town-bank', 'borrow'],
      snapshot: [limit, open],
      label: `向镇银行借钱（写金额，一笔最多 ${yuanText(Math.floor(limit))}；年息约 ${yearly}%，${policy.loanTermDays} 天内每天从你账上自动扣还本息，扣不上算拖欠）`,
      needs: 'amount',
      call: ({ amountCents }) => ({
        name: 'world.borrow',
        arguments: { amount: amountCents / 100 },
      }),
    });
  }
  return out;
}

/** The resident's own loans at the town bank, for the bank app's status lines. */
export function bankLines(c: AffordanceContext): string[] {
  const bank = c.state.world.bank;
  if (bank === undefined) return [];
  const me = asAgentId(c.actorId);
  const v2 = isTimeWeightedBank(bank);
  return Object.values(bank.loans)
    .filter((loan) => loan.borrowerAgentId === me && outstandingLoanDebt(loan) >= 1)
    .sort((a, b) => a.issuedAt - b.issuedAt || a.loanId.localeCompare(b.loanId, 'en'))
    .map(
      (loan) =>
        `你欠镇银行 ${yuanText(Math.ceil(outstandingLoanDebt(loan)))}（${loan.loanId}${loan.status === 'defaulted' ? (v2 ? '，已违约：还清前银行不再借给你，存款也被扣着' : '，已违约') : loan.missedPayments > 0 ? `，已有 ${loan.missedPayments} 天没扣上` : '，每天从你账上自动扣还'}）。`,
    );
}

/** The market app: orders that wait for the resident's next step, oldest first. */
const market: AffordanceProvider = {
  id: 'commerce-orders',
  apps: {
    市集: (c) => {
      const orders = c.state.world.residentCommerce?.orders ?? {};
      const out: Affordance[] = [];
      // What is on sale on the town's counters elsewhere: goods the resident is short of, plans to
      // use or habitually buys come first, then the rest; within each band newest counter first
      // (never ordered by price). One step takes the resident there, where the place menu buys it.
      // Counters here are on the place menu.
      const here = placeOf(c);
      const relevance = marketRelevance(c);
      for (const o of Object.values(c.state.world.residentCommerce?.offers ?? {})
        .filter(
          (o) =>
            o.active &&
            o.counter === true &&
            (o.shelf ?? 0) > 0 &&
            o.sellerId !== c.actorId &&
            o.placeId !== here &&
            o.placeId !== undefined &&
            canBuyCounter(c, o),
        )
        .sort(
          (a, b) =>
            marketRelevanceScore(relevance, a.commodity) -
              marketRelevanceScore(relevance, b.commodity) ||
            b.at - a.at ||
            a.id.localeCompare(b.id, 'en'),
        )) {
        const place = o.placeId!;
        out.push({
          identity: ['counter-elsewhere', o.id],
          snapshot: [o.revision, o.unitPrice],
          unitPriceCents: Math.round(o.unitPrice),
          priceSide: 'none',
          label: `${c.state.world.locations[place]?.name ?? place}（${place}）有 ${goodLabelOf(c, o.commodity)} 卖，每份 ${yuanText(Math.round(o.unitPrice))}（${nameOf(c, o.sellerId)}${o.shelf === undefined ? '' : `，架上 ${o.shelf}`}）：选它就走过去，到了在此处菜单里买${travelFactsFrom(c, place) === undefined ? '' : `；${travelFactsFrom(c, place)}`}`,
          call: () => travelCall(c, place, `go to ${place} to buy ${o.commodity}`),
        });
      }
      for (const o of Object.values(orders).sort(
        (a, b) => a.at - b.at || a.id.localeCompare(b.id, 'en'),
      )) {
        const step =
          o.buyerId === c.actorId &&
          o.status === 'accepted' &&
          (c.state.world.agents[c.actorId]?.balance ?? 0) >= o.total
            ? (['orders.pay', `付款 ${yuanText(Math.round(o.total))}`] as const)
            : o.buyerId === c.actorId && o.status === 'delivered'
              ? (['orders.confirm', '确认收货'] as const)
              : o.sellerId === c.actorId && o.status === 'pending'
                ? (['orders.accept', '接单'] as const)
                : undefined;
        if (step === undefined) continue;
        out.push({
          identity: ['order', o.id, step[0]],
          snapshot: [o.revision],
          unitPriceCents: Math.round(o.total),
          priceSide:
            step[0] === 'orders.accept' ? 'receive' : step[0] === 'orders.pay' ? 'pay' : 'none',
          availableQuantity: o.quantity,
          label: `订单 ${goodLabelOf(c, o.commodity)} ${o.quantity}（${nameOf(c, o.buyerId === c.actorId ? o.sellerId : o.buyerId)}）：${step[1]}`,
          call: () => ({ name: step[0], arguments: { id: o.id, expectedRevision: o.revision } }),
        });
      }
      return out;
    },
  },
};

/** Where the resident's own job is, when they are not there: one step to go to work. */
const workplace: AffordanceProvider = {
  id: 'workplace',
  here: (c) => {
    const agent = c.state.world.agents[c.actorId];
    if (agent === undefined || agent.job === null || busyUntil(c) !== undefined) return [];
    const employer = Object.values(c.state.world.enterprises)
      .filter(
        (e) =>
          e.status === 'active' && (e.employeeAgentIds as readonly string[]).includes(c.actorId),
      )
      .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'))[0];
    // A public job: its post's place (one only: a post worked anywhere has no one place to go).
    const posts = employer === undefined ? publicPostPlaces(c) : undefined;
    const placeId =
      employer !== undefined
        ? enterprisePlace(c, employer.enterpriseId)
        : posts?.length === 1 || c.state.world.publicLabor?.configuration.occupationPlaces
          ? posts?.[0]
          : undefined;
    const here = placeOf(c);
    if (placeId === undefined || placeId === here || (posts?.includes(here ?? '') ?? false))
      return [];
    return [
      {
        identity: ['go-to-work', placeId],
        snapshot: [],
        label: withTravelFacts(
          `去 ${c.state.world.locations[placeId]?.name ?? placeId} 上班（${employer?.name ?? `公岗：${agent.job}`}）`,
          c,
          placeId,
        ),
        call: () => travelCall(c, placeId, `go to ${placeId} for work`),
      },
    ];
  },
};

/** A firm's own place of business, as the world records it (the opening's, for older towns). */
function enterprisePlace(c: AffordanceContext, enterpriseId: string): string | undefined {
  return c.state.world.enterprises[enterpriseId]?.placeId ?? openingOf(c, enterpriseId)?.placeId;
}

/** The jobs app: firms hiring now and the public posts open this cycle. */
const jobs: AffordanceProvider = {
  id: 'jobs',
  apps: {
    职场: (c) => {
      const out: Affordance[] = [];
      // Founding habit drafts: the opening contract's working hours, to confirm as a habit (a draft
      // never runs on its own; wiring audit P2-5).
      const ownRoutines = c.state.residents[c.actorId]?.routines ?? [];
      for (const draft of ownRoutines) {
        if (draft.status !== 'draft' || draft.spec.kind !== 'commute-work') continue;
        // An older draft the resident has already replaced by a live overlapping shift would only
        // refuse `routine-overlap`; a draft that can no longer be confirmed is not offered.
        if (
          ownRoutines.some(
            (other) =>
              other.id !== draft.id &&
              other.status !== 'cancelled' &&
              other.status !== 'draft' &&
              other.spec.kind === 'commute-work' &&
              commuteWindowsOverlap(draft.spec, other.spec),
          )
        )
          continue;
        const spec = draft.spec;
        out.push({
          identity: ['confirm-habit', draft.id],
          snapshot: [draft.revision],
          label: `开镇前你的上班钟点：每天 ${spec.leaveAt} 去 ${c.state.world.locations[spec.placeId]?.name ?? spec.placeId}（${spec.placeId}）做${spec.occupationName}，干到 ${spec.workUntil}——照这样设成习惯，身体每天照做`,
          call: () => ({
            name: 'routines.confirm',
            arguments: { id: draft.id, expectedRevision: draft.revision },
          }),
        });
      }
      for (const e of Object.values(c.state.world.enterprises).sort((a, b) =>
        a.enterpriseId.localeCompare(b.enterpriseId, 'en'),
      )) {
        const posting = e.jobPosting;
        if (posting === undefined) continue;
        if (e.ownerAgentId === c.actorId) continue;
        if (
          joinEnterpriseRefusal({
            projection: c.state.world,
            enterpriseId: e.enterpriseId,
            agentId: c.actorId,
          }) !== undefined
        )
          continue;
        const shop = enterprisePlace(c, e.enterpriseId);
        // Applying asks the owner: hiring is the owner's decision (owner decision 2026-12-13), so
        // the application is an offer the owner answers in 待你回应, not a seat taken by itself.
        out.push({
          identity: ['join', e.enterpriseId],
          snapshot: [posting.wageOffer, posting.openSlots],
          unitPriceCents: Math.round(posting.wageOffer),
          priceSide: 'receive',
          label: withTravelFacts(
            `应聘 ${e.name} 的${e.occupationName}，日薪 ${yuanText(Math.round(posting.wageOffer))}（还缺 ${netOpenJobSlots(e)} 人；店主 ${nameOf(c, e.ownerAgentId)} 答应才算，每天 08:00-16:00 上工，每 30 天结一次，先干 90 天）`,
            c,
            shop,
          ),
          call: () =>
            c.state.agreements === undefined || shop === undefined
              ? { name: 'world.join_enterprise', arguments: { enterpriseId: e.enterpriseId } }
              : {
                  name: 'agreements.propose',
                  arguments: {
                    to: e.ownerAgentId,
                    text: `我想来${e.name}做${e.occupationName}，日薪 ${Math.round(posting.wageOffer) / 100} 元，每天 08:00 到 16:00，每 30 天结一次，先干 90 天`,
                    template: 'apply-job',
                    values: {
                      occupation: e.occupationName,
                      place: shop,
                      leaveAt: '08:00',
                      workUntil: '16:00',
                      wage: `${Math.round(posting.wageOffer) / 100} 元`,
                      payEvery: 30,
                      until: '90 天后',
                    },
                  },
                },
        });
      }
      out.push(...employmentLifecycle(c));
      const agent = c.state.world.agents[c.actorId];
      const employment = c.state.world.publicEmployment;
      // Only applications the world can take: none once this cycle's quota is used, and not the
      // same post twice in a cycle (`publicApplicationsLine` says how many are used).
      const applications = publicApplications(c);
      // Only posts this cycle admits anyone to: a post with no room refuses every application at
      // the cycle's end (live run 2: 49 of 52 applications, to 28 posts listed with no room).
      if (
        employment !== undefined &&
        agent !== undefined &&
        agent.job === null &&
        applications !== undefined &&
        applications.used < applications.allowed
      ) {
        const latest = employment.revisions[employment.revisions.length - 1];
        for (const occupation of applications.occupations) {
          if (applications.applied.has(occupation)) continue;
          const room = applications.capacity(occupation);
          if (!(room > 0)) continue;
          out.push({
            identity: ['public-post', occupation],
            snapshot: [latest!.revision],
            label: `申请公岗：${occupation}（本轮收 ${room} 人，已有 ${applications.applicants(occupation)} 人申请；本轮结束放榜，按学历录取）${
              travelFactsToPlaces(c, publicPostPlacesOf(c, occupation)) === undefined
                ? ''
                : `；${travelFactsToPlaces(c, publicPostPlacesOf(c, occupation))}`
            }`,
            call: () => ({
              name: 'world.apply_job',
              arguments: { occupationName: occupation },
            }),
          });
        }
      }
      return out;
    },
  },
};

/**
 * The resident's own working life in the jobs app: wages a firm still owes them (collected from
 * its cash), leaving the firm they work for, giving up a public post. To change jobs a resident
 * leaves this one and takes the next (live run 2: nobody employed could change or leave a job).
 */
function employmentLifecycle(c: AffordanceContext): Affordance[] {
  const w = c.state.world;
  const agent = w.agents[c.actorId];
  if (agent === undefined) return [];
  const out: Affordance[] = [];
  for (const e of Object.values(w.enterprises).sort((a, b) =>
    a.enterpriseId.localeCompare(b.enterpriseId, 'en'),
  ))
    for (const claim of Object.values(e.earnedPayroll?.claims ?? {}).sort((a, b) =>
      a.id.localeCompare(b.id, 'en'),
    )) {
      const owed = claim.earnedCents - claim.paidCents - (claim.writtenOffCents ?? 0);
      if (claim.actorId !== c.actorId || claim.status !== 'ended' || !(owed >= 1)) continue;
      out.push({
        identity: ['claim-wage', claim.id],
        snapshot: [claim.revision],
        label: `向${e.name}讨要欠你的工钱 ${yuanText(owed)}（它现在现金 ${yuanText(Math.round(e.balance))}，付得出多少付多少）`,
        call: () => ({
          name: 'world.claim_wage',
          arguments: { id: claim.id, expectedRevision: claim.revision },
        }),
      });
    }
  for (const e of Object.values(w.enterprises)
    .filter(
      (e) => e.status !== 'closed' && (e.employeeAgentIds as readonly string[]).includes(c.actorId),
    )
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en')))
    out.push({
      identity: ['leave', e.enterpriseId],
      snapshot: [],
      label: `辞去在${e.name}的工作（${agent.job ?? e.occupationName}；挣到的工钱照样归你，辞了才能应聘别处）`,
      call: () => ({ name: 'world.leave_enterprise', arguments: { enterpriseId: e.enterpriseId } }),
    });
  if (
    agent.job !== null &&
    !hasPrivateEmployment(w, c.actorId) &&
    Object.hasOwn(w.publicLabor?.configuration.occupationWages ?? {}, agent.job) &&
    publicPostPlaces(c) !== undefined
  )
    out.push({
      identity: ['leave-public', agent.job],
      snapshot: [],
      label: `辞去公岗：${agent.job}（辞了才能应聘别处）`,
      call: () => ({ name: 'world.leave_public_job', arguments: {} }),
    });
  return out;
}

/**
 * The government app, the whole public chain: proposals to vote on, proposals past their deadline
 * to count and approved ones to carry out (any resident may; the code only counts), a proposal of
 * one's own (a payment from the treasury, or removing an officer), each seat's election to stand in
 * or vote in, and the acts of the office one holds. Live run 2: the app was opened 60 times and was
 * empty every time (no offices, no proposals, no way to make one).
 */
const government: AffordanceProvider = {
  id: 'government',
  apps: {
    政务: (c) => {
      const authority = c.state.world.publicGovernance?.authority;
      if (authority === undefined) return [];
      const w = c.state.world;
      const now = w.clock.now;
      const day = c.policies.calendar?.dayLengthMs ?? 86_400_000;
      const out: Affordance[] = [];
      const clip = (text: string) => (text.length > 30 ? `${text.slice(0, 29)}…` : text);
      const court =
        c.state.agreements === undefined
          ? undefined
          : courtFactsFor(c.state, c.manifest, c.actorId);
      const courtItems: Affordance[] = [];
      if (court !== undefined) {
        // A judge sees the cases waiting for a ruling first; the menu line carries the exact
        // appeal call and its handle opens the full record without choosing a remedy for them.
        for (const item of court.canRule)
          courtItems.push({
            identity: ['case-read', item.ref],
            snapshot: [item.answered],
            label: `案件 ${item.ref} 可以判了，等你裁决：${item.filer}诉${item.respondent}（${item.subject}）：「${clip(item.claim)}」——appeal {"action":"rule","ref":"${item.ref}","text":"理由","remedies":[…]}；点此看案卷`,
            call: () => ({ name: 'agreements.read', arguments: { ref: item.ref } }),
          });
        for (const item of court.waitingAnswer)
          courtItems.push({
            identity: ['case-answer', item.ref],
            snapshot: [item.answered],
            label: `案件 ${item.ref}：${item.filer}起诉你「${clip(item.claim)}」——appeal {"action":"answer","ref":"${item.ref}","text":"你的答辩"}；也可点 do 直接写 text 答辩`,
            asks: ['text'],
            call: ({ text }) => ({
              name: 'cases.answer',
              arguments: { ref: item.ref, text: text ?? '' },
            }),
          });
        for (const item of court.fileOptions)
          courtItems.push({
            identity: ['sue-obligation', item.ref],
            snapshot: [item.status, item.dueAt],
            label: `起诉 ${item.debtor}（${item.debtorId}）：欠你 ${item.what}，${item.status === 'defaulted' ? '已违约' : '已到期未还'}（义务 ${item.ref}；text=发生了什么、要法官怎么判）`,
            asks: ['text'],
            call: ({ text }) => ({
              name: 'cases.file',
              arguments: { ref: item.ref, claim: text ?? '' },
            }),
          });
      }
      // town-voice-v1: a household has one ballot, held by its first living adult.
      const townVoice = c.manifest.townDefinition?.gen2?.governance !== undefined;
      const voting = townVoice ? householdVoting(c.state, c.manifest) : undefined;
      const ballotHolder = voting?.voterOf(c.actorId);
      for (const p of Object.values(authority.proposals).sort(
        (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id, 'en'),
      )) {
        if (p.status === 'voting' && p.closesAt > now) {
          if (voting !== undefined && ballotHolder === undefined) continue;
          if (p.votes[ballotHolder ?? c.actorId] !== undefined) continue;
          const progress =
            voting === undefined ? undefined : proposalProgress(c.state, c.manifest, p);
          for (const choice of progress?.ballotOpen === false
            ? (['yes'] as const)
            : (['yes', 'no'] as const))
            out.push({
              identity: ['vote', p.id, choice],
              snapshot: [p.revision, progress?.signed ?? 0],
              label:
                progress === undefined
                  ? `对提案「${clip(p.text)}」投${choice === 'yes' ? '赞成' : '反对'}票`
                  : progress.ballotOpen
                    ? `全镇各户表决「${clip(p.text)}」（每户一票，${timeOf(p.closesAt, day)} 截止）：投${choice === 'yes' ? '赞成' : '反对'}票`
                    : `联名支持「${clip(p.text)}」（已有 ${progress.signed} 户，到 ${progress.needed} 户就请全镇各户表决；${timeOf(p.closesAt, day)} 截止）：签名`,
              call: () => ({
                name: 'governance.vote',
                arguments: { id: p.id, expectedRevision: p.revision, choice },
              }),
            });
        } else if (p.status === 'voting')
          out.push({
            identity: ['close', p.id],
            snapshot: [p.revision],
            label: `提案「${clip(p.text)}」投票已截止：结票（按票数记下通过与否）`,
            call: () => ({
              name: 'governance.close',
              arguments: { id: p.id, expectedRevision: p.revision },
            }),
          });
        else if (p.status === 'approved' && p.expiresAt > now)
          out.push({
            identity: ['execute', p.id],
            snapshot: [p.revision],
            label: `提案「${clip(p.text)}」已通过：执行它`,
            call: () => ({
              name: 'governance.execute',
              arguments: { id: p.id, expectedRevision: p.revision },
            }),
          });
      }
      // A petition (联名) runs two days; an ordinary proposal one.
      const closesAt =
        now + Math.min(townVoice ? 2 * day : day, authority.procedure.maximumVotingMs);
      if (authority.grant.payments !== undefined && !townVoice)
        out.push({
          identity: ['propose-pay'],
          snapshot: [authority.procedureRevision],
          label: `发起提案：从镇财政付一笔钱给一个人（to=对方 ID，amount=多少元）；全镇投票到 ${timeOf(closesAt, day)}，过半数赞成才付`,
          needs: 'amount',
          asks: ['to'],
          call: ({ amountCents, to, newId }) => ({
            name: 'governance.propose',
            arguments: {
              id: newId,
              text: `提议从镇财政付 ${amountCents / 100} 元给 ${to}`,
              action: {
                kind: 'pay',
                source: { kind: 'treasury' },
                recipient: { kind: 'resident', id: to },
                amount: amountCents / 100,
                purpose: `付给 ${to}`,
              },
              closesAt,
              expectedProcedureRevision: authority.procedureRevision,
            },
          }),
        });
      const offices = authority.offices;
      const title = (officeId: string) =>
        offices?.offices.find((o) => o.id === officeId)?.title ?? officeId;
      for (const seat of Object.values(offices?.seats ?? {}).sort((a, b) =>
        a.officeId.localeCompare(b.officeId, 'en'),
      )) {
        const office = offices!.offices.find((o) => o.id === seat.officeId);
        const holder = seat.holder?.residentId;
        const alreadyAsked = Object.values(authority.proposals).some(
          (q) =>
            q.status === 'voting' &&
            q.closesAt > now &&
            q.action.kind === 'remove-officer' &&
            q.action.officeId === seat.officeId,
        );
        if (holder !== undefined && holder !== c.actorId && !(townVoice && alreadyAsked))
          out.push({
            identity: ['propose-remove', seat.officeId, holder],
            snapshot: [authority.procedureRevision],
            label: townVoice
              ? `发起联名：换掉${title(seat.officeId)} ${nameOf(c, holder)}（${holder}）；联名的户数到全镇的 ${Math.round(voiceTerms(c.manifest).petitionShare * 100)}%，就请各户表决；联名到 ${timeOf(closesAt, day)}`
              : `发起提案：罢免${title(seat.officeId)} ${nameOf(c, holder)}（${holder}）；全镇投票到 ${timeOf(closesAt, day)}`,
            call: ({ newId }) => ({
              name: 'governance.propose',
              arguments: {
                id: newId,
                text: `提议罢免${title(seat.officeId)} ${holder}`,
                action: {
                  kind: 'remove-officer',
                  officeId: seat.officeId,
                  holderId: holder,
                  reason: `提议罢免${title(seat.officeId)}`,
                },
                closesAt,
                expectedProcedureRevision: authority.procedureRevision,
              },
            }),
          });
        // town-voice-v1: take back one of the holder's decisions (a petition for a vote of all).
        if (townVoice && holder !== undefined && holder !== c.actorId)
          for (const act of Object.values(offices?.acts ?? {})
            .filter(
              (x) =>
                x.officeId === seat.officeId &&
                x.holderId === holder &&
                (x.status === 'in-force' || x.status === 'pending-notice') &&
                !Object.values(authority.proposals).some(
                  (q) =>
                    q.status === 'voting' &&
                    q.action.kind === 'invalidate-decision' &&
                    q.action.proposalId === x.id,
                ),
            )
            .sort((l, r) => r.at - l.at || l.id.localeCompare(r.id, 'en'))
            .slice(0, 3))
            out.push({
              identity: ['propose-overturn', act.id],
              snapshot: [act.revision],
              label: `发起联名：撤回${title(seat.officeId)}的决定「${clip(act.text ?? act.action.kind)}」（${act.id}）；联名的户数到全镇的 ${Math.round(voiceTerms(c.manifest).petitionShare * 100)}%，就请各户表决；联名到 ${timeOf(closesAt, day)}`,
              call: ({ newId }) => ({
                name: 'governance.propose',
                arguments: {
                  id: newId,
                  text: `提议撤回${title(seat.officeId)}的决定：${clip(act.text ?? act.action.kind)}`,
                  action: {
                    kind: 'invalidate-decision',
                    proposalId: act.id,
                    expectedRevision: act.revision,
                    reason: `联名撤回${title(seat.officeId)}的决定`,
                  },
                  closesAt,
                  expectedProcedureRevision: authority.procedureRevision,
                },
              }),
            });
        if (seat.electionClosesAt <= now) continue;
        const standing = Object.hasOwn(seat.candidates, c.actorId);
        // town-voice-v1: standing and voting are offered only in the last stretch of a term (and a
        // candidate may always step back). The county's hard conditions apply to standing.
        if (townVoice) {
          const open = seat.electionClosesAt - now <= voiceTerms(c.manifest).ballotWindowMs;
          if (standing)
            out.push({
              identity: ['withdraw-candidacy', seat.officeId],
              snapshot: [seat.revision],
              label: `退出${title(seat.officeId)}的竞选`,
              call: () => ({
                name: 'governance.withdraw-candidacy',
                arguments: { office: seat.officeId },
              }),
            });
          else if (open && officeRefusal(c.state, c.actorId) === undefined)
            out.push({
              identity: ['stand', seat.officeId],
              snapshot: [seat.revision],
              label: `报名当${title(seat.officeId)}${holder === c.actorId ? '（连任）' : ''}（${timeOf(seat.electionClosesAt, day)} 全镇各户投票，每户一票，票多的上任；县里只查成年、没有赖账和违法记录；任期 ${Math.round((office?.termMs ?? 0) / day)} 天，每天薪水 ${yuanText(office?.salaryPerDay ?? 0)}；text=写一句为什么）`,
              asks: ['text'],
              call: ({ text }) => ({
                name: 'governance.stand',
                arguments: {
                  office: seat.officeId,
                  statement: (text ?? '').trim() || `我想当${title(seat.officeId)}`,
                },
              }),
            });
          // One ballot a household: once it has voted, the menu asks no more.
          if (open && ballotHolder !== undefined && seat.ballots[ballotHolder] === undefined)
            for (const candidateId of Object.keys(seat.candidates).sort()) {
              out.push({
                identity: ['elect', seat.officeId, candidateId],
                snapshot: [seat.revision],
                label: `投票选 ${nameOf(c, candidateId)}（${candidateId}）当${title(seat.officeId)}（每户一票，${timeOf(seat.electionClosesAt, day)} 截止）`,
                call: () => ({
                  name: 'governance.elect',
                  arguments: { office: seat.officeId, candidate: candidateId },
                }),
              });
            }
          continue;
        }
        out.push(
          standing
            ? {
                identity: ['withdraw-candidacy', seat.officeId],
                snapshot: [seat.revision],
                label: `退出${title(seat.officeId)}的竞选`,
                call: () => ({
                  name: 'governance.withdraw-candidacy',
                  arguments: { office: seat.officeId },
                }),
              }
            : {
                identity: ['stand', seat.officeId],
                snapshot: [seat.revision],
                label: `参选${title(seat.officeId)}（${timeOf(seat.electionClosesAt, day)} 投票截止，已有 ${Object.keys(seat.candidates).length} 人参选；任期 ${Math.round((office?.termMs ?? 0) / day)} 天，每天薪水 ${yuanText(office?.salaryPerDay ?? 0)}，镇财政付）`,
                call: () => ({
                  name: 'governance.stand',
                  arguments: { office: seat.officeId, statement: `我参选${title(seat.officeId)}` },
                }),
              },
        );
        for (const candidateId of Object.keys(seat.candidates).sort()) {
          if (seat.ballots[c.actorId]?.candidateId === candidateId) continue;
          out.push({
            identity: ['elect', seat.officeId, candidateId],
            snapshot: [seat.revision],
            label: `投票选 ${nameOf(c, candidateId)}（${candidateId}）当${title(seat.officeId)}`,
            call: () => ({
              name: 'governance.elect',
              arguments: { office: seat.officeId, candidate: candidateId },
            }),
          });
        }
      }
      // 信访 (appointed-governance-v1): the town government is reached by a plain message to its
      // officials, for what a resident cannot settle themselves. It wakes the official; whether to
      // act is the official's own decision. Petitions on one matter are merged for the official,
      // and the answer comes back into the petitioner's dossier (stakes lines).
      if (c.manifest.townDefinition?.gen2?.governance !== undefined) {
        const homeOf = householdResolver(c.manifest);
        for (const seat of Object.values(offices?.seats ?? {}).sort((a, b) =>
          a.officeId.localeCompare(b.officeId, 'en'),
        )) {
          const official = seat.holder?.residentId;
          if (official === undefined) continue;
          if (official === c.actorId) {
            for (const g of openPetitionGroups(c.state, official, homeOf))
              out.push({
                identity: ['petition-answer', g.topic],
                snapshot: [g.households, g.firstAt],
                label: `答复信访「${g.topic}」：有 ${g.households} 户反映（如「${g.sample}」）；text=办了还是不办、为什么，会回到每位反映人的简报`,
                asks: ['text'],
                call: ({ text }) => {
                  const body = (text ?? '').trim();
                  if (body === '') throw new ToolRefusal('petition-answer-required');
                  return {
                    name: 'messages.send',
                    arguments: {
                      recipientId: g.petitioners[0]!,
                      content: petitionAnswerContent(g.topic, body),
                    },
                  };
                },
              });
            continue;
          }
          out.push({
            identity: ['petition', seat.officeId],
            snapshot: [official],
            label: `向镇政府${title(seat.officeId)} ${nameOf(c, official)}（${official}）反映情况、提建议或投诉（text=先写类别再写事由，类别：${PETITION_TOPICS.join('/')}，如「吃不上饭：家里米缸见底了」；他会收到，办不办由他定，结果会回到你的简报）`,
            asks: ['text'],
            call: ({ text }) => {
              const body = (text ?? '').trim();
              if (body === '') throw new ToolRefusal('petition-text-required');
              return {
                name: 'messages.send',
                arguments: { recipientId: official, content: petitionContent(body) },
              };
            },
          });
        }
      }
      // What the town owes by rulings (town-debt-v1), for every resident to see: paid from the
      // treasury in installments until met.
      for (const o of Object.values(c.state.agreements?.obligations ?? {})
        .filter(
          (o) =>
            o.debtorId === PUBLIC_CREDITOR &&
            o.content.kind === 'money' &&
            (o.status === 'open' || o.status === 'defaulted'),
        )
        .sort((a, b) => a.id.localeCompare(b.id, 'en')))
        out.push({
          identity: ['town-debt', o.id],
          snapshot: [o.content.kind === 'money' ? o.content.amountCents : 0],
          label: `镇上欠 ${nameOf(c, o.creditorId)}（${o.creditorId}）的判决债还剩 ${o.content.kind === 'money' ? yuanText(o.content.amountCents) : ''}（${o.id}），下一期 ${timeOf(o.dueAt, day)} 从镇财政还：看详情`,
          call: () => ({ name: 'agreements.read', arguments: { ref: o.id } }),
        });
      // The mayor acts for the town in its own claims: a debt owed to the town (an unpaid rent of
      // its land) taken to the court in the town's name; the fee is the treasury's own.
      if (townRepresentativeOf(w) === c.actorId) {
        const s2 = c.state.agreements;
        const pending = new Set(
          Object.values(s2?.cases ?? {})
            .filter((x) => x.status !== 'withdrawn' && x.subject.kind === 'obligation')
            .map((x) => (x.subject.kind === 'obligation' ? x.subject.id : '')),
        );
        for (const o of Object.values(s2?.obligations ?? {})
          .filter(
            (o) =>
              o.creditorId === PUBLIC_CREDITOR &&
              (o.status === 'defaulted' || (o.status === 'open' && o.dueAt <= now)) &&
              !pending.has(o.id),
          )
          .sort((a, b) => a.id.localeCompare(b.id, 'en')))
          out.push({
            identity: ['town-sue', o.id],
            snapshot: [o.status],
            label: `以镇长身份代镇上起诉 ${nameOf(c, o.debtorId)}（${o.debtorId}）：欠镇上 ${o.content.kind === 'money' ? yuanText(o.content.amountCents) : ''}（${o.id}，${o.status === 'defaulted' ? '已违约' : '已到期'}）；诉讼费由财政出，判下的钱进财政`,
            call: () => ({
              name: 'cases.file',
              arguments: {
                ref: o.id,
                claim: `镇上起诉：${o.debtorId} 欠镇上的钱到期未还（${o.id}）`,
              },
            }),
          });
      }
      // The mayor's coarse levers that spend the treasury on the town's real economy
      // (appointed-governance-v1): emergency food bought in from outside by a food seller, and
      // public works given to a firm that can hire. The money moves at once, whole, from the
      // treasury to the firm's account; what the firm does with it (import, hire) is its owner's own
      // decision, seen in the town's books.
      if (c.manifest.townDefinition?.gen2?.governance !== undefined)
        for (const seat of Object.values(offices?.seats ?? {})) {
          if (seat.holder?.residentId !== c.actorId) continue;
          if (
            offices!.offices.find((o) => o.id === seat.officeId)?.actions.includes('pay') !== true
          )
            continue;
          for (const lever of [
            {
              id: 'emergency-food',
              label: '紧急调粮',
              what: '拨款给一家粮食经营企业，请它立刻从外地进粮补缺口',
            },
            {
              id: 'public-works',
              label: '公共工程拨款',
              what: '拨款给一家企业承办公共工程（修缮、清运等），它可以雇居民干活',
            },
          ] as const)
            out.push({
              identity: [`office-${lever.id}`, seat.officeId],
              snapshot: [],
              label: `以${title(seat.officeId)}身份${lever.label}：${lever.what}（text=企业 ID，amount=多少元，从镇财政出，当场到账）`,
              needs: 'amount',
              asks: ['text'],
              call: ({ amountCents, text }) => {
                const id = (text ?? '').trim();
                const firm = w.enterprises[id];
                if (firm === undefined || firm.status === 'closed')
                  throw new ToolRefusal('enterprise-not-found-or-closed');
                return {
                  name: 'governance.act',
                  arguments: {
                    office: seat.officeId,
                    text: `${lever.label}：拨 ${amountCents / 100} 元给 ${firm.name}`,
                    action: {
                      kind: 'pay',
                      source: { kind: 'treasury' },
                      recipient: { kind: 'enterprise', id },
                      amount: amountCents / 100,
                      purpose: `${lever.label}（${firm.name}）`,
                    },
                  },
                };
              },
            });
        }
      // The office one holds: its payment act, alone and at once (the judge rules with appeal).
      for (const seat of Object.values(offices?.seats ?? {})) {
        if (seat.holder?.residentId !== c.actorId) continue;
        const office = offices!.offices.find((o) => o.id === seat.officeId);
        if (office?.actions.includes('pay') !== true) continue;
        out.push({
          identity: ['office-pay', seat.officeId],
          snapshot: [],
          label: `以${title(seat.officeId)}的身份从镇财政付一笔钱（to=对方 ID，amount=多少元；镇上可以罢免你或推翻这笔付款）`,
          needs: 'amount',
          asks: ['to'],
          call: ({ amountCents, to }) => ({
            name: 'governance.act',
            arguments: {
              office: seat.officeId,
              action: {
                kind: 'pay',
                source: { kind: 'treasury' },
                recipient: { kind: 'resident', id: to },
                amount: amountCents / 100,
                purpose: `${title(seat.officeId)}付给 ${to}`,
              },
            },
          }),
        });
      }
      return [...courtItems, ...out];
    },
  },
};

/**
 * Put enterprise input lines ahead of personal ones for the same good, and the goods an owned firm
 * can take in first; every line still carries its own account and warehouse. Facts and ordering
 * only: the personal purchase stays on the menu.
 */
function orderTradeMenus(items: Affordance[]): Affordance[] {
  const ids = (item: Affordance): readonly unknown[] => {
    const raw: unknown = item.identity;
    return Array.isArray(raw) ? (raw as readonly unknown[]) : [];
  };
  const scalar = (value: unknown) => (typeof value === 'string' ? value : '');
  const kind = (item: Affordance) => scalar(ids(item)[0]);
  const commodity = (item: Affordance) => {
    const last = ids(item).at(-1);
    return typeof last === 'string' ? last : '';
  };
  const ranks: Readonly<Record<string, number>> = {
    'outside-buy-for': 0,
    'outside-buy': 1,
    'outside-sell-for': 2,
    'outside-sell': 3,
  };
  const enterpriseInputs = new Set(
    items.filter((item) => kind(item) === 'outside-buy-for').map(commodity),
  );
  return [...items].sort((a, b) => {
    const ga = enterpriseInputs.has(commodity(a)) ? 0 : 1;
    const gb = enterpriseInputs.has(commodity(b)) ? 0 : 1;
    if (ga !== gb) return ga - gb;
    const ca = commodity(a);
    const cb = commodity(b);
    if (ca !== cb) return ca.localeCompare(cb, 'zh');
    const ra = ranks[kind(a)] ?? 9;
    const rb = ranks[kind(b)] ?? 9;
    if (ra !== rb) return ra - rb;
    return scalar(ids(a)[1]).localeCompare(scalar(ids(b)[1]), 'en');
  });
}

/**
 * outside-port-v3: the outside's own landed prices (reference path + markup/discount + freight) and
 * today's remaining import/export depth. Only money and quantity settle here; no transit delay.
 */
function outsidePortV3Affordances(c: AffordanceContext, terms: OutsidePortV3Terms): Affordance[] {
  const w = c.state.world;
  const agent = w.agents[c.actorId];
  const seed = outsidePortV3SeedOf(c.manifest);
  const out: Affordance[] = [];
  const offers = Object.values(w.residentCommerce?.offers ?? {});
  for (const e of ownedFirms(c)) {
    const opening = openingOf(c, e.enterpriseId);
    const stateOwnedRec = stateOwnedRecordOf(w, e.enterpriseId);
    const deals = new Set([
      ...Object.keys(e.inventory ?? {}),
      ...Object.keys(opening?.inventory ?? {}),
      ...(stateOwnedRec === undefined ? [] : [stateOwnedRec.commodity]),
      ...(e.industryTag === 'retail' ? terms.goods.map((good) => good.commodity) : []),
      ...(c.policies.firmRecipes ?? [])
        .filter((r) => r.industryTag === e.industryTag)
        .flatMap((r) => Object.keys(r.inputs)),
      ...offers
        .filter(
          (o) =>
            o.counter === true &&
            o.sellerAccount?.kind === 'enterprise' &&
            o.sellerAccount.id === e.enterpriseId,
        )
        .map((o) => o.commodity),
    ]);
    for (const [commodity, held] of Object.entries(e.inventory ?? {}).sort(([x], [y]) =>
      x.localeCompare(y, 'zh'),
    )) {
      if (!(held >= 1)) continue;
      const quote = outsidePortV3DisplayQuote({
        terms,
        seed,
        state: c.state,
        commodity,
        direction: 'export',
      });
      if (quote === undefined) continue;
      const bid = Math.round(quote.unitPrice);
      if (!(bid > 0)) continue;
      const remaining = Math.floor(quote.remaining);
      const available = Math.min(Math.floor(held), remaining);
      if (available < 1) continue;
      out.push({
        identity: ['outside-sell-for', e.enterpriseId, commodity],
        snapshot: [bid],
        unitPriceCents: bid,
        priceSide: 'receive',
        availableQuantity: available,
        label: `【企业账户】以${e.name}的名义把 ${commodity} 卖给外地（${e.name}库存 ${Math.floor(held)}；钱进${e.name}企业账户（余额 ${yuanText(Math.round(e.balance))}）），每份约 ${yuanText(bid)}，今日还可卖 ${remaining} 份`,
        needs: 'quantity',
        call: ({ quantity }) => ({
          name: 'world.export',
          arguments: {
            commodityName: commodity,
            quantity: Math.min(quantity, available),
            asEnterpriseId: e.enterpriseId,
          },
        }),
      });
    }
    for (const commodity of [...deals].sort((x, y) => x.localeCompare(y, 'zh'))) {
      const quote = outsidePortV3DisplayQuote({
        terms,
        seed,
        state: c.state,
        commodity,
        direction: 'import',
      });
      if (quote === undefined) continue;
      const ask = Math.round(quote.unitPrice);
      if (!(ask > 0)) continue;
      const remaining = Math.floor(quote.remaining);
      const maxQty = outsidePortV3MaxBuyQty(
        quote.unitPrice,
        Math.round(e.balance),
        quote.remaining,
      );
      if (maxQty < 1) continue;
      out.push({
        identity: ['outside-buy-for', e.enterpriseId, commodity],
        snapshot: [ask],
        unitPriceCents: ask,
        priceSide: 'pay',
        availableQuantity: maxQty,
        label: `【企业账户】以${e.name}的名义从外地进 ${commodity}，每份约 ${yuanText(ask)}（今日还可进 ${remaining} 份；扣${e.name}企业账户（余额 ${yuanText(Math.round(e.balance))}），最多约可买 ${maxQty} 份，货进${e.name}库存 ${Math.floor(e.inventory?.[commodity] ?? 0)}）`,
        needs: 'quantity',
        call: ({ quantity }) => ({
          name: 'world.import',
          arguments: {
            commodityName: commodity,
            quantity,
            asEnterpriseId: e.enterpriseId,
          },
        }),
      });
    }
  }
  for (const good of [...terms.goods].sort((a, b) =>
    a.commodity.localeCompare(b.commodity, 'zh'),
  )) {
    const commodity = good.commodity;
    const buyQuote = outsidePortV3DisplayQuote({
      terms,
      seed,
      state: c.state,
      commodity,
      direction: 'import',
    });
    if (buyQuote !== undefined) {
      const ask = Math.round(buyQuote.unitPrice);
      const remaining = Math.floor(buyQuote.remaining);
      if (ask > 0 && remaining >= 1) {
        const cashMax = Math.max(
          0,
          Math.floor((agent?.balance ?? 0) / Math.max(0.000001, buyQuote.unitPrice)),
        );
        out.push({
          identity: ['outside-buy', commodity],
          snapshot: [ask],
          unitPriceCents: ask,
          priceSide: 'pay',
          availableQuantity: remaining,
          label: `【个人账户】从外地买 ${commodity}，每份约 ${yuanText(ask)}（今日还可进 ${remaining} 份；扣你个人现金余额 ${yuanText(Math.round(agent?.balance ?? 0))}，现金最多买 ${cashMax} 份，货进你的个人库存）`,
          needs: 'quantity',
          call: ({ quantity }) => ({
            name: 'world.import',
            arguments: { commodityName: commodity, quantity },
          }),
        });
      }
    }
    const sellQuote = outsidePortV3DisplayQuote({
      terms,
      seed,
      state: c.state,
      commodity,
      direction: 'export',
    });
    if (sellQuote === undefined) continue;
    const bid = Math.round(sellQuote.unitPrice);
    const remaining = Math.floor(sellQuote.remaining);
    if (!(bid > 0) || remaining < 1) continue;
    const have = Math.floor(agent?.inventory[commodity] ?? 0);
    const available = Math.min(have, remaining);
    if (available >= 1)
      out.push({
        identity: ['outside-sell', commodity],
        snapshot: [bid],
        unitPriceCents: bid,
        priceSide: 'receive',
        availableQuantity: available,
        label: `【个人账户】卖给外地 ${commodity}（你个人库存 ${have}；钱进你个人现金余额 ${yuanText(Math.round(agent?.balance ?? 0))}），每份约 ${yuanText(bid)}（今日还可卖 ${remaining} 份）`,
        needs: 'quantity',
        call: ({ quantity }) => ({
          name: 'world.export',
          arguments: { commodityName: commodity, quantity: Math.min(quantity, available) },
        }),
      });
  }
  return orderTradeMenus(out);
}

/**
 * The outside market: buy from or sell to the world beyond the town at its price now. A town with
 * the outside trader (bid/ask spread) trades through it within a price bound; otherwise through the
 * town's external market (`world.import`/`world.export` at the live port quote).
 */
const outside: AffordanceProvider = {
  id: 'outside-market',
  apps: {
    外地: (c) => {
      const portTerms = outsidePortV3TermsOf(c.manifest);
      if (portTerms !== undefined) return outsidePortV3Affordances(c, portTerms);
      const trader = c.state.world.outsideTrader;
      const agent = c.state.world.agents[c.actorId];
      const out: Affordance[] = [];
      const seen = new Set<string>();
      const pools = Object.values(c.state.world.marketPools);
      // A shop's owner buys for the shop, on its cash into its stock, the goods it deals in (its
      // stock, its recipes, its opening lines, its counters, and for retail shops all tradable
      // goods): before this, selling an opening retail line down to 0 dropped it from `deals`.
      const offers = Object.values(c.state.world.residentCommerce?.offers ?? {});
      for (const e of ownedFirms(c)) {
        const opening = openingOf(c, e.enterpriseId);
        const stateOwnedRec = stateOwnedRecordOf(c.state.world, e.enterpriseId);
        const deals = new Set([
          ...Object.keys(e.inventory ?? {}),
          ...Object.keys(opening?.inventory ?? {}),
          ...(stateOwnedRec === undefined ? [] : [stateOwnedRec.commodity]),
          ...(e.industryTag === 'retail' ? pools.map((p) => p.commodity) : []),
          // What its trade's recipes take: a noodle shop can buy in what a bowl of noodles needs.
          ...(c.policies.firmRecipes ?? [])
            .filter((r) => r.industryTag === e.industryTag)
            .flatMap((r) => Object.keys(r.inputs)),
          ...offers
            .filter(
              (o) =>
                o.counter === true &&
                o.sellerAccount?.kind === 'enterprise' &&
                o.sellerAccount.id === e.enterpriseId,
            )
            .map((o) => o.commodity),
        ]);
        // The firm's own stock sold to the outside, on its account (live run 2: a cooperative
        // sat on 1,200 rice-paddy units it could not sell anywhere but its counter).
        for (const [commodity, held] of Object.entries(e.inventory ?? {}).sort(([x], [y]) =>
          x.localeCompare(y, 'zh'),
        )) {
          if (!(held >= 1)) continue;
          const pool = pools.find((p) => p.commodity === commodity && getSpotPrice(p) > 0);
          if (pool === undefined) continue;
          const bid = Math.round(
            trader === undefined
              ? (portQuote(c, pool, 'export', 1)?.unitPrice ?? getSpotPrice(pool))
              : outsideQuote(pool, trader.policy).bid,
          );
          if (!(bid > 0)) continue;
          out.push({
            identity: ['outside-sell-for', e.enterpriseId, commodity],
            snapshot: [bid],
            unitPriceCents: bid,
            priceSide: 'receive',
            availableQuantity: Math.floor(held),
            label: `【企业账户】以${e.name}的名义把 ${commodity} 卖给外地（${e.name}库存 ${Math.floor(held)}；钱进${e.name}企业账户（余额 ${yuanText(Math.round(e.balance))}）），每份约 ${yuanText(bid)}`,
            needs: 'quantity',
            call: ({ quantity }) =>
              trader === undefined
                ? {
                    name: 'world.export',
                    arguments: {
                      commodityName: commodity,
                      quantity: Math.min(quantity, Math.floor(held)),
                      asEnterpriseId: e.enterpriseId,
                    },
                  }
                : {
                    name: 'world.trade',
                    arguments: {
                      commodityName: commodity,
                      quantity: Math.min(quantity, Math.floor(held)),
                      side: 'sell',
                      enterpriseId: e.enterpriseId,
                      minCurrencyOut:
                        Math.floor(bid * Math.min(quantity, Math.floor(held)) * 0.98) / 100,
                    },
                  },
          });
        }
        for (const commodity of [...deals].sort((x, y) => x.localeCompare(y, 'zh'))) {
          const pool = pools.find((p) => p.commodity === commodity && getSpotPrice(p) > 0);
          if (pool === undefined) continue;
          const ask = Math.round(
            trader === undefined
              ? (portQuote(c, pool, 'import', 1)?.unitPrice ?? getSpotPrice(pool))
              : outsideQuote(pool, trader.policy).ask,
          );
          const maxQty =
            trader === undefined
              ? maxPortImportQty(c, pool, Math.round(e.balance))
              : Math.floor(e.balance / Math.max(1, ask));
          if (maxQty < 1) continue;
          out.push({
            identity: ['outside-buy-for', e.enterpriseId, commodity],
            snapshot: [ask],
            unitPriceCents: ask,
            priceSide: 'pay',
            availableQuantity: maxQty,
            label: `【企业账户】以${e.name}的名义从外地进 ${commodity}，每份约 ${yuanText(ask)}（扣${e.name}企业账户（余额 ${yuanText(Math.round(e.balance))}），最多约可买 ${maxQty} 份，货进${e.name}库存 ${Math.floor(e.inventory?.[commodity] ?? 0)}）`,
            needs: 'quantity',
            call: ({ quantity }) =>
              trader === undefined
                ? {
                    name: 'world.import',
                    arguments: {
                      commodityName: commodity,
                      quantity,
                      asEnterpriseId: e.enterpriseId,
                    },
                  }
                : {
                    name: 'world.trade',
                    arguments: {
                      commodityName: commodity,
                      quantity,
                      side: 'buy',
                      enterpriseId: e.enterpriseId,
                      maxCurrencyIn: Math.ceil(ask * quantity * 1.02) / 100,
                    },
                  },
          });
        }
      }
      for (const pool of pools.sort(
        (a, b) =>
          a.commodity.localeCompare(b.commodity, 'zh') ||
          (a.regionId ?? '').localeCompare(b.regionId ?? '', 'en'),
      )) {
        if (seen.has(pool.commodity) || !(getSpotPrice(pool) > 0)) continue;
        seen.add(pool.commodity);
        const spot = getSpotPrice(pool);
        const ask = Math.round(
          trader === undefined
            ? (portQuote(c, pool, 'import', 1)?.unitPrice ?? spot)
            : outsideQuote(pool, trader.policy).ask,
        );
        const bid = Math.round(
          trader === undefined
            ? (portQuote(c, pool, 'export', 1)?.unitPrice ?? spot)
            : outsideQuote(pool, trader.policy).bid,
        );
        out.push({
          identity: ['outside-buy', pool.commodity],
          snapshot: [ask],
          unitPriceCents: ask,
          priceSide: 'pay',
          label: `【个人账户】从外地买 ${pool.commodity}，每份约 ${yuanText(ask)}（扣你个人现金余额 ${yuanText(Math.round(agent?.balance ?? 0))}，货进你的个人库存）`,
          needs: 'quantity',
          call: ({ quantity }) =>
            trader === undefined
              ? { name: 'world.import', arguments: { commodityName: pool.commodity, quantity } }
              : {
                  name: 'world.trade',
                  arguments: {
                    commodityName: pool.commodity,
                    quantity,
                    side: 'buy',
                    maxCurrencyIn: Math.ceil(ask * quantity * 1.02) / 100,
                  },
                },
        });
        const have = agent?.inventory[pool.commodity] ?? 0;
        const sellable = Math.floor(have);
        if (sellable >= 1 && bid > 0)
          out.push({
            identity: ['outside-sell', pool.commodity],
            snapshot: [bid],
            unitPriceCents: bid,
            priceSide: 'receive',
            availableQuantity: sellable,
            label: `【个人账户】卖给外地 ${pool.commodity}（你个人库存 ${sellable}；钱进你个人现金余额 ${yuanText(Math.round(agent?.balance ?? 0))}），每份约 ${yuanText(bid)}`,
            needs: 'quantity',
            call: ({ quantity }) => {
              const qty = Math.min(quantity, sellable);
              return trader === undefined
                ? {
                    name: 'world.export',
                    arguments: { commodityName: pool.commodity, quantity: qty },
                  }
                : {
                    name: 'world.trade',
                    arguments: {
                      commodityName: pool.commodity,
                      quantity: qty,
                      side: 'sell',
                      minCurrencyOut: Math.floor(bid * qty * 0.98) / 100,
                    },
                  };
            },
          });
      }
      return orderTradeMenus(out);
    },
  },
};

/** A firm's own place and the industry the town's opening gave it. */
function openingOf(c: AffordanceContext, enterpriseId: string) {
  const definition = c.manifest.townDefinition;
  return definition === undefined
    ? undefined
    : countyOpeningOfDefinition(definition)?.enterprises.find((e) => e.id === enterpriseId);
}

const short = (n: number) => String(Number(n.toPrecision(3)));

/**
 * What a firm of this industry makes, and from what, one line per recipe of the town's production
 * table (`w1.production`): "家具（每件要 板材 0.425、五金件 0.085、…）". Live run 2: residents paged
 * through the whole recipe table 126 times to find their own firm's.
 */
export function recipeLines(c: AffordanceContext, industryTag: string | undefined): string[] {
  if (industryTag === undefined) return [];
  const production = (
    c.manifest.townDefinition as
      | {
          readonly w1?: {
            readonly production?: {
              readonly recipes?: readonly {
                readonly industryTag?: string;
                readonly inputs: Readonly<Record<string, number>>;
                readonly outputs: Readonly<Record<string, number>>;
              }[];
            };
          };
        }
      | undefined
  )?.w1?.production;
  return (production?.recipes ?? [])
    .filter((recipe) => recipe.industryTag === industryTag)
    .map(
      (recipe) =>
        `${Object.entries(recipe.outputs)
          .map(([good, n]) => (n === 1 ? good : `${good} ${short(n)}`))
          .join('、')}（每份要 ${Object.entries(recipe.inputs)
          .map(([good, n]) => `${good} ${short(n)}`)
          .join('、')}）`,
    );
}

/** The firms this resident runs, oldest first (excluding firms where their charter grant is suspended). */
const ownedFirms = (c: AffordanceContext) =>
  Object.values(c.state.world.enterprises)
    .filter(
      (e) =>
        e.status === 'active' &&
        e.ownerAgentId === c.actorId &&
        !charterSuspendsActor({
          projection: c.state.world,
          subjectId: e.enterpriseId,
          actorId: c.actorId,
        }),
    )
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));

/**
 * The organisation app's own lines for the firms a resident runs: cash, stock, counters, what sold
 * out and where to get more, and what the firm makes. Read by `statusLines` for 组织.
 */
export function firmLines(c: AffordanceContext): string[] {
  const w = c.state.world;
  const lines: string[] = [];
  for (const e of ownedFirms(c)) {
    const shop = enterprisePlace(c, e.enterpriseId);
    const mine = Object.values(w.residentCommerce?.offers ?? {}).filter(
      (o) =>
        o.counter === true &&
        o.sellerId === c.actorId &&
        o.sellerAccount?.kind === 'enterprise' &&
        o.sellerAccount.id === e.enterpriseId,
    );
    const stock = Object.entries(e.inventory ?? {})
      .filter(([, n]) => n >= 1)
      .map(([good, n]) => `${good} ${Math.floor(n)}`);
    const onShelf = mine
      .filter((o) => o.active && (o.shelf ?? 0) > 0)
      .map((o) => `${o.commodity} 每份 ${yuanText(Math.round(o.unitPrice))}，架上 ${o.shelf}`);
    const soldOut = [
      ...new Set(
        mine
          .filter(
            (o) => o.active && (o.shelf ?? 0) < 1 && !((e.inventory?.[o.commodity] ?? 0) >= 1),
          )
          .map((o) => o.commodity),
      ),
    ];
    const soldOutWithStock = [
      ...new Set(
        mine
          .filter((o) => o.active && (o.shelf ?? 0) < 1 && (e.inventory?.[o.commodity] ?? 0) >= 1)
          .map((o) => o.commodity),
      ),
    ];
    const stateOwned = stateOwnedRecordOf(w, e.enterpriseId);
    const ownershipTag =
      e.ownership === 'state-owned' ? '【国营公用事业 · 归镇所有，不可注销/私分红】' : '【私营】';
    lines.push(
      `${e.name}${ownershipTag}${shop === undefined ? '' : `（${w.locations[shop]?.name ?? shop}，${shop}）`}：店里现金 ${yuanText(Math.round(e.balance))}；库存 ${stock.length === 0 ? '没有' : stock.join('、')}；柜台 ${onShelf.length === 0 ? '没有在卖的' : onShelf.join('；')}。`,
    );
    if (shop !== undefined && w.streetFootfall !== undefined) {
      const flow = streetFootfallAt(w, shop, w.clock.now);
      lines.push(
        `${e.name}门口的客流（按居民实际走的路记）：昨日经过 ${flow.yesterday.passers} 人、进店 ${flow.yesterday.visitors} 人；今日截至现在经过 ${flow.today.passers} 人、进店 ${flow.today.visitors} 人。`,
      );
    }
    if (stateOwned !== undefined) {
      lines.push(
        `${e.name}国营规矩：${stateOwned.commodity}限价 ${yuanText(stateOwned.minPrice)}～${yuanText(stateOwned.maxPrice)}；现金低于 ${yuanText(stateOwned.cashFloor)} 时镇财政每日最多兜底 ${yuanText(stateOwned.dailySubsidyCap)}（累计已补 ${yuanText(stateOwned.cumulativeSubsidyCents)}${stateOwned.unpaidSubsidyCents > 0 ? `；注意：镇财政见底，尚欠补 ${yuanText(stateOwned.unpaidSubsidyCents)}` : ''}）；保底不断供线 ${stateOwned.minShelfTarget} 份（可从「外地」进货转供，改价/补贴/换管事人由「政务」投票或镇长定）。`,
      );
      if (e.enterpriseId === 'power-station' && e.productionRecipeId === undefined) {
        lines.push(
          `${e.name}当前按变电所配电模式运行（从外地电网购电转供，不烧柴油）；若要启用备用柴油发电可切产线，但柴油料本约 2.06 元/度高于外地电价。`,
        );
      }
    }
    // Honest accrual books: buying stock moves cash into inventory, not into a loss. Live-run-12:
    // showing cash-basis `retainedEarnings = -59,412` as `累计盈亏 亏` led supermarket/farm-coop
    // owners to panic-liquidate their entire opening inventory to the outside port on Day 1.
    const poolByGood = new Map<string, number>();
    for (const pool of Object.values(w.marketPools)) {
      const spot = getSpotPrice(pool);
      if (spot > 0 && !poolByGood.has(pool.commodity)) poolByGood.set(pool.commodity, spot);
    }
    const counterPriceByGood = new Map<string, number>();
    for (const o of mine)
      if (o.active && o.unitPrice > 0 && !counterPriceByGood.has(o.commodity))
        counterPriceByGood.set(o.commodity, o.unitPrice);
    const refPriceCents = (good: string): number =>
      poolByGood.get(good) ?? counterPriceByGood.get(good) ?? 0;
    let stockValueCents = 0;
    for (const [good, qty] of Object.entries(e.inventory ?? {}))
      if (qty > 0) stockValueCents += qty * refPriceCents(good);
    for (const o of mine)
      if (o.active && (o.shelf ?? 0) > 0)
        stockValueCents += (o.shelf ?? 0) * refPriceCents(o.commodity);
    const roundedStockValue = Math.round(stockValueCents);
    const cashFlow = Math.round(e.retainedEarnings ?? 0);
    const estimatedPnl = cashFlow + roundedStockValue;
    lines.push(
      `${e.name}的账本：开张以来卖货收入 ${yuanText(Math.round(e.cumulativeSales))}，进货 ${yuanText(Math.round(e.cumulativePurchases))}，发工钱 ${yuanText(Math.round(e.cumulativeWages))}，分给老板 ${yuanText(Math.round(e.cumulativeDividends ?? 0))}${equipmentWords(c, e)}；现存库存与货架按市价约值 ${yuanText(roundedStockValue)}；含存货估算盈亏 ${estimatedPnl < 0 ? '亏' : '赚'} ${yuanText(Math.abs(estimatedPnl))}（单算现金流 ${cashFlow < 0 ? '净支出' : '净流入'} ${yuanText(Math.abs(cashFlow))}）${(e.wageArrears ?? 0) > 0 ? `；还欠工钱 ${yuanText(Math.round(e.wageArrears ?? 0))}` : ''}。`,
    );
    for (const commodity of soldOutWithStock) {
      const held = Math.floor(e.inventory?.[commodity] ?? 0);
      lines.push(
        `${e.name}的 ${commodity} 柜台已卖空，但库房还有 ${held} 份${shop !== undefined && placeOf(c) === shop ? '（在下面可直接补上柜台）' : `（回店里 ${shop ?? ''} 在「组织」可补上柜台）`}。`,
      );
    }
    for (const commodity of soldOut)
      lines.push(
        `${e.name}的 ${commodity} 卖完了，店里也没有库存。去哪进：${sourcingFactsText(c, commodity, { asEnterpriseId: e.enterpriseId })}。`,
      );
    const makes = recipeLines(c, e.industryTag ?? openingOf(c, e.enterpriseId)?.industryTag);
    if (makes.length > 0)
      lines.push(
        `${e.name}能做：${makes.join('；')}。在店里「此地」干活就做这些（料从店里库存出，货进店里库存）。`,
      );
    // The firm's line: what its people make when they come to work (a shift kept by habit too).
    const dayMsOrg = c.policies.calendar?.dayLengthMs ?? 86_400_000;
    const firmCrops = Object.values(readStandingCrops(w) ?? {})
      .filter((crop) => crop.enterpriseId === e.enterpriseId)
      .sort((a, b) => a.readyAt - b.readyAt || a.cropId.localeCompare(b.cropId, 'en'));
    for (const crop of firmCrops) {
      const placeLabel = w.locations[crop.locationId]?.name ?? crop.locationId;
      if (crop.status === 'growing')
        lines.push(
          `${e.name}在田作物（${placeLabel}）：${crop.commodity} ${Math.floor(crop.remainingQuantity)} 公斤，生长中，${timeText(crop.readyAt, dayMsOrg)}成熟可收。`,
        );
      else if (crop.status === 'ready')
        lines.push(
          `${e.name}在田作物（${placeLabel}）：${crop.commodity} 已成熟待收 ${Math.floor(crop.remainingQuantity)} 公斤，${timeText(crop.spoilAt, dayMsOrg)}后烂在地里。`,
        );
      else if (crop.status === 'spoiled')
        lines.push(`${e.name}在田作物（${placeLabel}）：${crop.commodity} 逾期未收，已烂在地里。`);
    }
    const lineCropId = standingCropIdFromRecipe(e.productionRecipeId);
    const lineCrop = lineCropId === undefined ? undefined : readStandingCrops(w)?.[lineCropId];
    const line =
      lineCrop !== undefined && lineCrop.enterpriseId === e.enterpriseId
        ? standingCropHarvestRecipe(lineCrop, e.industryTag ?? 'agriculture')
        : (c.policies.firmRecipes ?? []).find(
            (r) => r.id === e.productionRecipeId && r.industryTag === e.industryTag,
          );
    if (lineCrop !== undefined && lineCrop.enterpriseId === e.enterpriseId)
      lines.push(
        `${e.name}现在做 收割在田${lineCrop.commodity}：雇工照班来上工就收割入库（待收 ${Math.floor(lineCrop.remainingQuantity)} 公斤，状态：${lineCrop.status === 'ready' ? '成熟待收' : lineCrop.status === 'harvested' ? '已收完' : lineCrop.status === 'spoiled' ? '已烂在地里' : '未成熟'}）。`,
      );
    else if (line !== undefined) {
      const outputEntries = Object.entries(line.outputs).filter(([, qty]) => qty > 0);
      const allOutputsPriced =
        outputEntries.length > 0 && outputEntries.every(([good]) => poolByGood.has(good));
      const outputPortCents = allOutputsPriced
        ? outputEntries.reduce((sum, [good, qty]) => sum + qty * (poolByGood.get(good) ?? 0), 0)
        : undefined;
      const costHint = `；每份料本：${materialCostFacts(c, line.inputs, { asEnterpriseId: e.enterpriseId })}${outputPortCents !== undefined ? `；成品外地价约 ${yuanText(Math.round(outputPortCents))}` : ''}`;
      lines.push(
        `${e.name}现在做 ${goodsText(line.outputs)}：雇工照班来上工就做这个（店里的料够做 ${firmRecipeUnitsInStock(line, e.inventory, c.policies.useSpace)} 份${costHint}）；要改做别的，在这里改。`,
      );
    } else if (makes.length > 0)
      lines.push(`${e.name}还没定做什么：雇工照班来上工不出货，先在这里定下做什么。`);
    // perishable-loss-v1: what of the stock and the counters spoils each day.
    const loss = c.manifest.townDefinition?.gen2?.perishables?.dailyLoss ?? {};
    const spoiling = [
      ...new Set([
        ...Object.keys(e.inventory).filter((good) => (e.inventory[good] ?? 0) > 0),
        ...mine.filter((o) => (o.shelf ?? 0) > 0).map((o) => o.commodity),
      ]),
    ]
      .filter((good) => loss[good] !== undefined)
      .sort((a, b) => a.localeCompare(b, 'zh'));
    if (spoiling.length > 0)
      lines.push(
        `${e.name}的货每天夜里坏掉一部分（库存和柜台一样）：${spoiling.map((good) => `${good} ${Math.round(loss[good]! * 100)}%`).join('、')}。`,
      );
    // The facts a hiring decision needs, as they stand; how many to hire is the owner's call.
    lines.push(...hiringFacts(c, e, line));
    // What a recipe still lacks, so the owner knows what to buy in (外地, or a counter in town).
    for (const recipe of (c.policies.firmRecipes ?? []).filter(
      (r) =>
        r.industryTag === e.industryTag &&
        firmRecipeUnitsInStock(r, e.inventory, c.policies.useSpace) < 1,
    )) {
      const lacking = Object.entries(recipe.inputs)
        .filter(([good, per]) => per > 0 && (e.inventory[good] ?? 0) < per)
        .map(([good]) => good);
      if (lacking.length > 0)
        lines.push(
          `${e.name}做 ${goodsText(recipe.outputs)} 还缺：${lacking
            .map(
              (good) =>
                `${good}（${sourcingFactsText(c, good, { asEnterpriseId: e.enterpriseId })}）`,
            )
            .join('；')}。`,
        );
    }
    if (shop !== undefined && placeOf(c) !== shop)
      lines.push(`上架和补货要人在店里（${shop}）；进货、招人、排班在这里就能办。`);
  }
  return lines;
}

/**
 * What an owner weighs when deciding how many people to employ, as facts only: one person's day of
 * work on the line, what the stock still supplies, how fast the counters sold in the last seven
 * days, what a person costs a day, and the cash left. No recommendation (owner decision 2026-12-13:
 * how many to hire is the owner's).
 */
/** equipment-depreciation-v1: `，设备折旧 X 元（设备现值 Y 元，每天折掉约 Z 元，不动现金）`. */
function equipmentWords(c: AffordanceContext, e: EnterpriseState): string {
  const terms = c.manifest.townDefinition?.gen2?.equipment;
  if (terms === undefined || e.equipmentValue === undefined) return '';
  return `，设备折旧 ${yuanText(Math.round(e.equipmentDepreciation ?? 0))}（设备现值 ${yuanText(Math.round(e.equipmentValue))}，每天折掉约 ${yuanText(dailyDepreciation(terms, e.enterpriseId))}，记成本、不动现金）`;
}

function hiringFacts(
  c: AffordanceContext,
  e: EnterpriseState,
  line: { readonly outputs: Readonly<Record<string, number>>; readonly workMs: number } | undefined,
): string[] {
  const w = c.state.world;
  const out: string[] = [];
  if (line !== undefined) {
    const perDay = Math.floor((8 * 3_600_000) / line.workMs);
    const minutes = line.workMs / 60_000;
    out.push(
      `${e.name}一个人干一天（8 小时）能做 ${perDay} 份 ${goodsText(line.outputs)}（每份约 ${minutes < 1 ? '不到 1' : short(minutes)} 分钟）。`,
    );
  }
  const now = w.clock.now;
  const since = now - 7 * 86_400_000;
  const mine = new Set(
    Object.values(w.residentCommerce?.offers ?? {})
      .filter(
        (o) => o.sellerAccount?.kind === 'enterprise' && o.sellerAccount.id === e.enterpriseId,
      )
      .map((o) => o.id),
  );
  const sold = new Map<string, number>();
  const offers = w.residentCommerce?.offers ?? {};
  for (const order of Object.values(w.residentCommerce?.orders ?? {}))
    if (mine.has(order.offerId) && order.at > since)
      sold.set(order.commodity, (sold.get(order.commodity) ?? 0) + order.quantity);
  for (const sale of w.residentCommerce?.passersByRecent ?? [])
    if (mine.has(sale.offerId) && sale.at > since) {
      const commodity = offers[sale.offerId]?.commodity ?? '';
      sold.set(commodity, (sold.get(commodity) ?? 0) + sale.quantity);
    }
  out.push(
    `${e.name}的柜台近 7 天卖出：${
      sold.size === 0
        ? '没有'
        : [...sold]
            .sort(([a], [b]) => a.localeCompare(b, 'zh'))
            .map(([commodity, n]) => `${commodity} ${short(n)}`)
            .join('、')
    }（镇上的人和路过的人一起算）。`,
  );
  // A firm founded by a resident may carry a broad trade label (e.g. 商贸) that is not in the
  // town's occupation catalog; only ask the public wage table when it actually knows the name.
  const knownOccupation =
    e.occupationName !== undefined &&
    (c.policies.occupations?.occupations.some((o) => o.name === e.occupationName) ?? true);
  let wage: number | undefined = e.jobPosting?.wageOffer;
  if (wage === undefined && knownOccupation && e.occupationName !== undefined) {
    try {
      wage = c.policies.wageCalculator?.(e.occupationName);
    } catch {
      wage = undefined;
    }
  }
  if (wage !== undefined && wage > 0)
    out.push(
      `${e.name}雇一个人干一天（8 小时）要付 ${yuanText(Math.round(wage))}${e.jobPosting === undefined ? `（${e.occupationName}的一般日薪）` : '（你贴出的工钱）'}；现有雇工 ${e.employeeAgentIds.length} 人，店里现金 ${yuanText(Math.round(e.balance))}。`,
    );
  // work-proficiency-v1: how practised each hand is; a newcomer makes less in an hour.
  const proficiency = c.manifest.townDefinition?.gen2?.proficiency;
  if (proficiency !== undefined && e.industryTag !== undefined) {
    const tag = e.industryTag;
    const first = proficiency.steps[0]!;
    out.push(
      `${e.name}这一行的熟练度：${[e.ownerAgentId, ...e.employeeAgentIds]
        .map((id) => `${nameOf(c, id)} ${proficiencyWords(w, proficiency, id, tag)}`)
        .join(
          '；',
        )}。没干过这一行的人是${first.label}，一小时做的是熟手的 ${Math.round(first.output * 100)}%，越干越熟。`,
    );
  }
  return out;
}

/**
 * The organisation app: for each firm the resident runs, its stock onto its counter and the
 * counter restocked (at the shop), a job posting, a hire agreement with anyone, a shift for each
 * employee. Status lines (`firmLines`) say what is on sale, what sold out and where to get more.
 */
const organisation: AffordanceProvider = {
  id: 'organisation',
  apps: {
    组织: (c) => {
      const out: Affordance[] = [];
      const w = c.state.world;
      for (const e of ownedFirms(c)) {
        const slots = Math.min(
          e.maxEmployees,
          Math.max(e.employeeAgentIds.length + 1, e.jobPosting?.openSlots ?? 0),
        );
        const shop = enterprisePlace(c, e.enterpriseId);
        const atShop = shop !== undefined && placeOf(c) === shop;
        const counters = Object.values(w.residentCommerce?.offers ?? {}).filter(
          (o) =>
            o.active &&
            o.counter === true &&
            o.sellerAccount?.kind === 'enterprise' &&
            o.sellerAccount.id === e.enterpriseId,
        );
        const stateOwnedRec = stateOwnedRecordOf(w, e.enterpriseId);
        // The firm's own stock: a good not yet on its counter goes on it at a price; a good on
        // it is restocked from the firm's stock. Both only at the shop (the world's rule).
        if (atShop && w.residentCommerce !== undefined)
          for (const [commodity, held] of Object.entries(e.inventory ?? {}).sort(([x], [y]) =>
            x.localeCompare(y, 'zh'),
          )) {
            const units = Math.floor(held);
            if (units < 1) continue;
            const counter = counters.find((o) => o.commodity === commodity);
            if (counter !== undefined) {
              const maxShelf = w.residentCommerce.counter?.maxShelf ?? Infinity;
              const shelf = counter.shelf ?? 0;
              const room = Math.max(0, maxShelf - shelf);
              if (room < 1) continue;
              const restockable = Math.min(units, room);
              out.push({
                identity: ['restock', counter.id],
                snapshot: [units, shelf],
                availableQuantity: restockable,
                label: `把${e.name}的 ${goodLabelOf(c, commodity)} 补上柜台（店里有 ${units}，架上 ${shelf}/${maxShelf}，还能补 ${room}；数量写补几份）`,
                needs: 'quantity',
                call: ({ quantity }) => ({
                  name: 'offers.restock',
                  arguments: { id: counter.id, quantity: Math.min(quantity, units) },
                }),
              });
              continue;
            }
            const priceHint =
              stateOwnedRec !== undefined && stateOwnedRec.commodity === commodity
                ? `；镇定限价 ${yuanText(stateOwnedRec.minPrice)}～${yuanText(stateOwnedRec.maxPrice)}`
                : '';
            out.push({
              identity: ['shelve', e.enterpriseId, commodity],
              snapshot: [units],
              availableQuantity: units,
              label: `把${e.name}的 ${goodLabelOf(c, commodity)} 摆上柜台卖（库存 ${units}${priceHint}；amount=每份价格（元），quantity=摆几份，不写就全摆）`,
              needs: 'amount',
              call: ({ amountCents, newId, quantity }) => ({
                name: 'offers.publish',
                arguments: {
                  id: newId,
                  kind: 'goods',
                  commodity,
                  description: `${e.name}现货 ${goodLabelOf(c, commodity)}`,
                  unitPrice: amountCents / 100,
                  maxQuantity: units,
                  placeId: shop,
                  asEnterpriseId: e.enterpriseId,
                  counter: true,
                  shelf: shelfOf(quantity, units),
                },
              }),
            });
          }
        // Standing crops ready to harvest: owner can set the firm's line to harvest them (shifts harvest too).
        const dayMsForCrop = c.policies.calendar?.dayLengthMs ?? 86_400_000;
        for (const crop of Object.values(readStandingCrops(w) ?? {})
          .filter(
            (entry) =>
              entry.enterpriseId === e.enterpriseId &&
              entry.status === 'ready' &&
              entry.remainingQuantity > 0 &&
              standingCropRecipeId(entry.cropId) !== e.productionRecipeId,
          )
          .sort((a, b) => a.spoilAt - b.spoilAt || a.cropId.localeCompare(b.cropId, 'en'))) {
          const placeName = w.locations[crop.locationId]?.name ?? crop.locationId;
          out.push({
            identity: ['line-crop', e.enterpriseId, crop.cropId],
            snapshot: [Math.floor(crop.remainingQuantity)],
            label: `让${e.name}改做 收割在田${crop.commodity}（在 ${placeName}，待收 ${Math.floor(crop.remainingQuantity)} 公斤，${timeText(crop.spoilAt, dayMsForCrop)}后烂在地里）：雇工照班来上工就收割入库`,
            call: () => ({
              name: 'world.set_production_line',
              arguments: {
                enterpriseId: e.enterpriseId,
                recipeId: standingCropRecipeId(crop.cropId),
              },
            }),
          });
        }
        // The firm's line: what its people's work makes (the owner chalks it up on the board).
        for (const recipe of (c.policies.firmRecipes ?? []).filter(
          (r) => r.industryTag === e.industryTag && r.id !== e.productionRecipeId,
        ))
          out.push({
            identity: ['line', e.enterpriseId, recipe.id],
            snapshot: [],
            label: `让${e.name}${e.productionRecipeId === undefined ? '' : '改'}做 ${goodsText(recipe.outputs)}（每份要 ${goodsText(recipe.inputs)}；每份料本：${materialCostFacts(c, recipe.inputs, { asEnterpriseId: e.enterpriseId })}；店里的料够做 ${firmRecipeUnitsInStock(recipe, e.inventory, c.policies.useSpace)} 份）：雇工照班来上工就做这个`,
            call: () => ({
              name: 'world.set_production_line',
              arguments: { enterpriseId: e.enterpriseId, recipeId: recipe.id },
            }),
          });
        if (
          e.employeeAgentIds.length < e.maxEmployees &&
          postEnterpriseJobRefusal({
            projection: w,
            enterpriseId: e.enterpriseId,
            actorId: c.actorId,
            openSlots: slots,
          }) === undefined
        ) {
          out.push({
            identity: ['hire', e.enterpriseId],
            snapshot: [e.jobPosting?.wageOffer ?? 0, e.jobPosting?.openSlots ?? 0],
            label: `${e.name} 贴招工启事招一个${e.occupationName}（写工钱，元）`,
            needs: 'amount',
            call: ({ amountCents }) => ({
              name: 'world.post_job',
              arguments: {
                enterpriseId: e.enterpriseId,
                wageOffer: amountCents / 100,
                openSlots: slots,
              },
            }),
          });
        }
        // A counter's price changed (a new revision: buyers see the new price) or the counter
        // taken down (its shelf back into the firm's stock, at the shop).
        for (const counter of [...counters].sort((x, y) =>
          x.commodity.localeCompare(y.commodity, 'zh'),
        ))
          out.push(...counterUpkeep(counter, `${e.name}的`, `${e.name}的库存`, atShop));
        if (
          fundEnterpriseRefusal({
            projection: w,
            enterpriseId: e.enterpriseId,
            agentId: c.actorId,
          }) === undefined
        ) {
          out.push({
            identity: ['fund', e.enterpriseId],
            snapshot: [],
            label: `往${e.name}注资：从你自己账上拿钱放进店里（写金额，元）`,
            needs: 'amount',
            call: ({ amountCents }) => ({
              name: 'world.fund_enterprise',
              arguments: { enterpriseId: e.enterpriseId, amount: amountCents / 100 },
            }),
          });
        }
        if (
          payDividendRefusal({
            projection: w,
            enterpriseId: e.enterpriseId,
            actorId: c.actorId,
          }) === undefined
        ) {
          out.push({
            identity: ['draw', e.enterpriseId],
            snapshot: [Math.round(e.balance)],
            label: `从${e.name}提钱给自己（分红，按股份分；店里现金 ${yuanText(Math.round(e.balance))}，欠着工钱时不能提；写金额，元）`,
            needs: 'amount',
            call: ({ amountCents }) => ({
              name: 'world.pay_dividend',
              arguments: { enterpriseId: e.enterpriseId, amount: amountCents / 100 },
            }),
          });
        }
        if (
          counters.length === 0 &&
          closeEnterpriseRefusal({
            projection: w,
            enterpriseId: e.enterpriseId,
            actorId: c.actorId,
          }) === undefined
        )
          out.push({
            identity: ['close', e.enterpriseId],
            snapshot: [Math.round(e.balance)],
            label: `关掉${e.name}（不做了：现金 ${yuanText(Math.round(e.balance))} 和库存回到你手上，雇的人都散了；先把柜台都撤下）`,
            call: () => ({
              name: 'world.close_enterprise',
              arguments: { enterpriseId: e.enterpriseId },
            }),
          });
        for (const employee of [...e.employeeAgentIds].sort())
          out.push({
            identity: ['layoff', e.enterpriseId, employee],
            snapshot: [],
            label: `辞退${e.name}的 ${nameOf(c, employee)}（${employee}；对方挣到的工钱照付）`,
            call: () => ({
              name: 'world.layoff_employee',
              arguments: { enterpriseId: e.enterpriseId, employeeAgentId: employee },
            }),
          });
        // agreements-v1 from the menu: a hire with one person, and a shift for each employee.
        if (c.state.agreements !== undefined) {
          out.push({
            identity: ['hire-agreement', e.enterpriseId],
            snapshot: [],
            label: `请一个人来${e.name}干活：to=对方 ID，amount=工钱（元），when=干到什么时候（如 第 2 天 18:00）；对方答应就成约，到期镇上自动从你账上付工钱`,
            needs: 'amount',
            asks: ['to', 'when'],
            call: ({ amountCents, to, when }) => ({
              name: 'agreements.propose',
              arguments: {
                to,
                text: `请你来${e.name}做${e.occupationName}，${when} 前干完，工钱 ${amountCents / 100} 元`,
                template: 'hire',
                values: {
                  task: `在${e.name}做${e.occupationName}`,
                  wage: `${amountCents / 100} 元`,
                  due: when,
                },
              },
            }),
          });
          if (shop !== undefined)
            out.push({
              identity: ['employ-agreement', e.enterpriseId],
              snapshot: [],
              label: `长期雇一个人来${e.name}做${e.occupationName}：to=对方 ID，amount=日薪（元），when=雇到什么时候（如 第 90 天）；对方答应就进店里名册，每天 08:00-16:00 照班上工，工钱按上工时长算、店里有钱当天付，每 30 天镇上把欠的工钱结清`,
              needs: 'amount',
              asks: ['to', 'when'],
              call: ({ amountCents, to, when }) => ({
                name: 'agreements.propose',
                arguments: {
                  to,
                  text: `雇你来${e.name}做${e.occupationName}，每天 08:00 到 16:00，日薪 ${amountCents / 100} 元，每 30 天结一次，干到 ${when}`,
                  template: 'employ',
                  values: {
                    occupation: e.occupationName,
                    place: shop,
                    leaveAt: '08:00',
                    workUntil: '16:00',
                    wage: `${amountCents / 100} 元`,
                    payEvery: 30,
                    until: when,
                  },
                },
              }),
            });
          for (const employee of [...e.employeeAgentIds].sort()) {
            if (shop === undefined) continue;
            // An employee works in the job they hold (it can differ from the firm's opening
            // occupation: the supermarket's clerk), so the shift names their job.
            const job = w.agents[employee]?.job ?? e.occupationName;
            // A shift already offered and waiting is not offered again from the menu; one already
            // agreed is said on the line, as an order book shows what was ordered (live run 4: one
            // employer sent the same shift twice; 13 offers among 112 repeated an earlier one).
            const shifts = shiftsWith(c, employee, shop);
            if (shifts.waiting !== undefined) continue;
            out.push({
              identity: ['shift', e.enterpriseId, employee],
              snapshot: [shifts.agreed?.id ?? ''],
              label:
                shifts.agreed === undefined
                  ? `给 ${nameOf(c, employee)}（${employee}）排班：when=每天几点到几点（如 08:00-16:00），在${e.name}做${job}；对方答应后照班上工`
                  : `给 ${nameOf(c, employee)}（${employee}）改班：现在按 ${shifts.agreed.id} 每天 ${shifts.agreed.hours} 上工；when=新的钟点（如 09:00-17:00）`,
              asks: ['when'],
              call: ({ when }) => {
                const [leaveAt, workUntil] = clockSpan(when ?? '');
                return {
                  name: 'agreements.propose',
                  arguments: {
                    to: employee,
                    text: `请你每天 ${leaveAt} 到 ${workUntil} 来${e.name}做${job}`,
                    template: 'shift',
                    values: { occupation: job, place: shop, leaveAt, workUntil },
                  },
                };
              },
            });
          }
        }
      }
      out.push(...foundingHere(c));
      return out;
    },
  },
};

/** The shifts this resident offered an employee at a shop: one still waiting, the latest agreed. */
function shiftsWith(
  c: AffordanceContext,
  employee: string,
  shop: string,
): {
  readonly waiting?: { readonly id: string };
  readonly agreed?: { readonly id: string; readonly hours: string };
} {
  let waiting: { readonly id: string } | undefined;
  let agreed: { readonly id: string; readonly hours: string; readonly at: number } | undefined;
  for (const a of Object.values(c.state.agreements?.agreements ?? {})) {
    if (a.proposerId !== c.actorId || a.counterpartyId !== employee) continue;
    const leg = a.legs.find((l) => l.kind === 'habit' && l.spec.placeId === shop);
    if (leg?.kind !== 'habit') continue;
    if (a.status === 'open') waiting = { id: a.id };
    else if (a.status === 'accepted' && (agreed === undefined || (a.decidedAt ?? 0) >= agreed.at))
      agreed = {
        id: a.id,
        hours: `${String(leg.spec.leaveAt)}-${String(leg.spec.workUntil)}`,
        at: a.decidedAt ?? 0,
      };
  }
  return {
    ...(waiting === undefined ? {} : { waiting }),
    ...(agreed === undefined ? {} : { agreed: { id: agreed.id, hours: agreed.hours } }),
  };
}

/** How many go on a shelf: the quantity written (1 is `do`'s default: all), at most what is held. */
const shelfOf = (quantity: number, held: number) =>
  quantity > 1 ? Math.min(Math.floor(quantity), held) : held;

/**
 * Opening a firm where the resident stands: a workplace no firm holds, in one of the trades of the
 * town's production table (its recipes are what the firm can make). The firm's place is this place,
 * so its people work here and its counters stand here (live run 2: a firm founded through the
 * command tree had no place, so it could neither shelve nor be worked at).
 */
function foundingHere(c: AffordanceContext): Affordance[] {
  const w = c.state.world;
  const agent = w.agents[c.actorId];
  const place = placeOf(c);
  if (agent === undefined || place === undefined || c.policies.enterprise === undefined) return [];
  const location = w.locations[place];
  if (location === undefined || !location.activityAffinities.includes('work')) return [];
  if (w.residentLabor?.configuration.locationIds.includes(place) !== true) return [];
  if (Object.values(w.enterprises).some((e) => e.status !== 'closed' && e.placeId === place))
    return [];
  if (
    w.publicLabor?.configuration.occupationPlaces !== undefined &&
    Object.values(w.publicLabor.configuration.occupationPlaces).some((ids) => ids.includes(place))
  )
    return [];
  const minimum = c.policies.enterprise.minimumInitialCapital;
  const trades = new Map<string, Set<string>>();
  for (const recipe of c.policies.firmRecipes ?? []) {
    const goods = trades.get(recipe.industryTag) ?? new Set<string>();
    for (const good of Object.keys(recipe.outputs)) goods.add(good);
    trades.set(recipe.industryTag, goods);
  }
  const openings = [...trades]
    .sort(([a], [b]) => a.localeCompare(b, 'en'))
    .map(([tag, goods]) => ({
      identity: ['found', place, tag],
      snapshot: [],
      label: `在${location.name}开一家做 ${[...goods].slice(0, 4).join('、')}${goods.size > 4 ? ' 等' : ''} 的店（行当 ${tag}；写本钱，元，至少 ${yuanText(minimum)}，从你账上出）`,
      needs: 'amount' as const,
      call: ({ amountCents, newId }: { amountCents: number; newId: string }) => ({
        name: 'world.found_enterprise',
        arguments: {
          enterpriseId: `firm-${newId}`,
          name: `${nameOf(c, c.actorId)}的${location.name}`,
          occupationName: agent.job ?? '私营业主',
          initialCapital: amountCents / 100,
          maxEmployees: 5,
          placeId: place,
          industryTag: tag,
        },
      }),
    }));
  const onlineTerms = c.manifest.townDefinition?.gen2?.onlineTrade;
  if (
    onlineTerms !== undefined &&
    !openings.some((entry) => entry.identity[2] === onlineTerms.stationIndustryTag)
  )
    openings.push({
      identity: ['found', place, onlineTerms.stationIndustryTag],
      snapshot: [],
      label: `在${location.name}开一家${onlineTerms.stationBusinessName}（代收代发按件收费，要场地和人手；写本钱，元，至少 ${yuanText(minimum)}，从你账上出；开好后在「网购」里定每件收费、招${onlineTerms.courierOccupationName}）`,
      needs: 'amount' as const,
      call: ({ amountCents, newId }: { amountCents: number; newId: string }) => ({
        name: 'world.found_enterprise',
        arguments: {
          enterpriseId: `firm-${newId}`,
          name: `${nameOf(c, c.actorId)}的${onlineTerms.stationBusinessName}`,
          occupationName: onlineTerms.stationOccupationName,
          initialCapital: amountCents / 100,
          maxEmployees: 5,
          placeId: place,
          industryTag: onlineTerms.stationIndustryTag,
        },
      }),
    });
  return openings;
}

/**
 * A counter's own upkeep: a new price (anywhere: the price tag is the seller's word) and taking it
 * down (where the shelf is: its goods go back to the seller's stock). Live run 2: a supermarket
 * that priced above the noodle shop sold nothing all day and could neither reprice nor withdraw.
 */
function counterUpkeep(o: Offer, whose: string, backTo: string, atShelf: boolean): Affordance[] {
  const out: Affordance[] = [
    {
      identity: ['reprice', o.id],
      snapshot: [o.revision, o.unitPrice],
      label: `给${whose} ${o.commodity} 改价（现在每份 ${yuanText(Math.round(o.unitPrice))}，架上 ${o.shelf ?? 0}；写新的每份价格，元）`,
      needs: 'amount',
      call: ({ amountCents }) => ({
        name: 'offers.reprice',
        arguments: { id: o.id, expectedRevision: o.revision, unitPrice: amountCents / 100 },
      }),
    },
  ];
  if (atShelf || (o.shelf ?? 0) < 1)
    out.push({
      identity: ['withdraw', o.id],
      snapshot: [o.revision],
      label: `把${whose} ${o.commodity} 撤下柜台（架上 ${o.shelf ?? 0} 份回到${backTo}）`,
      call: () => ({
        name: 'offers.withdraw',
        arguments: { id: o.id, expectedRevision: o.revision },
      }),
    });
  return out;
}

/** "08:00-16:00", "8点到16点", "8:00—16:00" → ["08:00", "16:00"]; a refusal otherwise. */
function clockSpan(text: string): readonly [string, string] {
  const times = [...text.matchAll(/(\d{1,2})(?:[:：点](\d{2})?)?/gu)].map(
    (m) => `${m[1]!.padStart(2, '0')}:${m[2] ?? '00'}`,
  );
  if (times.length < 2) throw new ToolRefusal('when-hours-unreadable', { example: '08:00-16:00' });
  return [times[0]!, times[1]!];
}

/**
 * The resident's own goods onto a counter where they may sell (a firm they run, or home), from
 * 市集; and a counter of their own restocked. Live run 2: goods a resident held could only be sold
 * to the outside; a shop's owner who bought wholesale in town had no way to sell it on.
 */
const ownGoods: AffordanceProvider = {
  id: 'own-goods',
  apps: {
    市集: (c) => {
      const w = c.state.world;
      const agent = w.agents[c.actorId];
      const here = placeOf(c);
      if (agent === undefined || here === undefined || w.residentCommerce === undefined) return [];
      const stall = activeMarketStallAt(w, c.actorId, w.clock.now);
      const atStall = stall !== undefined && stall.placeId === here;
      const ownPlace =
        here === agent.residenceLocationId ||
        ownedFirms(c).some((e) => enterprisePlace(c, e.enterpriseId) === here) ||
        atStall;
      if (!ownPlace) return [];
      const mine = Object.values(w.residentCommerce.offers).filter(
        (o) =>
          o.active &&
          o.counter === true &&
          o.sellerId === c.actorId &&
          o.sellerAccount === undefined &&
          o.placeId === here,
      );
      const out: Affordance[] = [];
      for (const counter of [...mine].sort((x, y) => x.commodity.localeCompare(y.commodity, 'zh')))
        out.push(...counterUpkeep(counter, '你自己的', '你手上', true));
      for (const [commodity, held] of Object.entries(agent.inventory).sort(([x], [y]) =>
        x.localeCompare(y, 'zh'),
      )) {
        const units = Math.floor(held);
        if (units < 1) continue;
        const counter = mine.find((o) => o.commodity === commodity);
        const maxShelf = w.residentCommerce.counter?.maxShelf ?? Infinity;
        const shelf = counter?.shelf ?? 0;
        const room = Math.max(0, maxShelf - shelf);
        if (counter !== undefined && room < 1) continue;
        out.push(
          counter !== undefined
            ? {
                identity: ['restock-own', counter.id],
                snapshot: [units, shelf],
                availableQuantity: Math.min(units, room),
                label: `把你自己的 ${goodLabelOf(c, commodity)} 补上这里的柜台（你有 ${units}，架上 ${shelf}/${maxShelf}，还能补 ${room}；数量写补几份）`,
                needs: 'quantity',
                call: ({ quantity }) => ({
                  name: 'offers.restock',
                  arguments: { id: counter.id, quantity: Math.min(quantity, units) },
                }),
              }
            : {
                identity: ['shelve-own', here, commodity],
                snapshot: [units],
                availableQuantity: units,
                label: `在这里摆柜台卖你自己的 ${goodLabelOf(c, commodity)}（你有 ${units}；amount=每份价格（元），quantity=摆几份，不写就全摆${atStall ? '；这是集市临时摊位' : ''}）`,
                needs: 'amount',
                call: ({ amountCents, newId, quantity }) => ({
                  name: 'offers.publish',
                  arguments: {
                    id: newId,
                    kind: 'goods',
                    commodity,
                    description: `${nameOf(c, c.actorId)}的 ${goodLabelOf(c, commodity)}`,
                    unitPrice: amountCents / 100,
                    maxQuantity: units,
                    placeId: here,
                    counter: true,
                    shelf: shelfOf(quantity, units),
                  },
                }),
              },
        );
      }
      return out;
    },
  },
};

/**
 * agreements-v1 from the bank app: borrowing from or lending to one person, the money now and the
 * same sum back at a time both agree (a different sum: write the agreement with propose).
 */
const borrowing: AffordanceProvider = {
  id: 'borrowing',
  apps: {
    银行: (c) =>
      c.state.agreements === undefined
        ? []
        : [
            {
              identity: ['borrow-from'],
              snapshot: [],
              label:
                '向一个人借钱：to=对方 ID，amount=借多少（元），when=哪天还（如 7 天后）；对方答应就当场把钱给你，到期镇上自动从你账上还同样的数',
              needs: 'amount',
              asks: ['to', 'when'],
              call: ({ amountCents, to, when }) => ({
                name: 'agreements.propose',
                arguments: {
                  to,
                  text: `想向你借 ${amountCents / 100} 元，${when} 还`,
                  legs: [
                    { kind: 'pay', from: 'them', amount: `${amountCents / 100} 元` },
                    { kind: 'pay', from: 'me', amount: `${amountCents / 100} 元`, due: when },
                  ],
                },
              }),
            },
            {
              identity: ['lend-to'],
              snapshot: [],
              label:
                '借钱给一个人：to=对方 ID，amount=借出多少（元），when=哪天还；对方答应就从你账上付出，到期自动还你同样的数',
              needs: 'amount',
              asks: ['to', 'when'],
              call: ({ amountCents, to, when }) => ({
                name: 'agreements.propose',
                arguments: {
                  to,
                  text: `借给你 ${amountCents / 100} 元，${when} 还`,
                  template: 'loan',
                  values: {
                    amount: `${amountCents / 100} 元`,
                    repay: `${amountCents / 100} 元`,
                    due: when,
                  },
                },
              }),
            },
          ],
  },
};

const enabledW2b = (c: AffordanceContext, key: string) =>
  (c.manifest.enabledW2bFeatures ?? []).includes(key as never);
const feature = (operation: string, payload: Readonly<Record<string, unknown>>) => ({
  name: 'feature.invoke',
  arguments: { operation, payload: JSON.stringify(payload) },
});

/**
 * contact-book-v1 and introductions-v1, the way two people come to know each other: to someone in
 * front of you, your contact (one-sided, as telling a number is; they give theirs the same way),
 * after which either can message the other; two people you know, introduced to each other (both
 * accept, then each has the other's contact); an introduction of you, to accept. Live run 2: the
 * social graph was frozen at the opening's, strangers who met had no way to stay in touch.
 */
const contacts: AffordanceProvider = {
  id: 'contacts',
  here: (c) => {
    const out: Affordance[] = [];
    const w = c.state.world;
    const place = placeOf(c);
    const family = c.state.w2b?.families['contacts'] ?? {};
    const entries = (family['entries'] ?? {}) as Readonly<Record<string, unknown>>;
    const has = (owner: string, contact: string) => Object.hasOwn(entries, `${owner}/${contact}`);
    if (enabledW2b(c, 'contact-book-v1') && place !== undefined) {
      for (const other of Object.values(w.agents)
        .filter(
          (a) =>
            a.agentId !== c.actorId &&
            a.locationId === place &&
            c.state.residents[a.agentId] !== undefined &&
            !has(a.agentId, c.actorId),
        )
        .map((a) => a.agentId)
        .sort())
        out.push({
          identity: ['give-contact', other],
          snapshot: [],
          label: `把你的联系方式给 ${nameOf(c, other)}（${other}）：之后对方能私信你${has(c.actorId, other) ? '' : '（你要私信对方，得对方也把联系方式给你）'}`,
          call: () => feature('contacts.exchange', { otherId: other }),
        });
    }
    if (enabledW2b(c, 'introductions-v1')) {
      const known = Object.keys(entries)
        .filter((key) => key.startsWith(`${c.actorId}/`))
        .map((key) => key.slice(c.actorId.length + 1));
      if (known.length >= 2)
        out.push({
          identity: ['introduce'],
          snapshot: [],
          label: '介绍你认识的两个人互相认识：to=两人的 ID，用逗号隔开（两人都答应后互有联系方式）',
          asks: ['to'],
          call: ({ to }) =>
            feature('introduction.propose', {
              partyIds: (to ?? '')
                .split(/[\s,，、]+/u)
                .map((id) => id.trim())
                .filter(Boolean),
            }),
        });
      const intro = c.state.w2b?.families['introductions'] ?? {};
      const introductions = (intro['introductions'] ?? {}) as Readonly<
        Record<
          string,
          {
            readonly introducerId: string;
            readonly partyIds: readonly string[];
            readonly status: string;
          }
        >
      >;
      const acceptedBy = (intro['acceptedBy'] ?? {}) as Readonly<Record<string, readonly string[]>>;
      const asked = new Set(
        Object.values(c.state.agreements?.agreements ?? {})
          .filter((a) => a.proposerId === c.actorId && a.status === 'open')
          .flatMap((a) =>
            a.legs.flatMap((leg) =>
              leg.kind === 'act' && leg.operation === 'introduction.accept'
                ? [String((leg.payload as { introductionId?: unknown }).introductionId)]
                : [],
            ),
          ),
      );
      for (const [id, introduction] of Object.entries(introductions).sort(([a], [b]) =>
        a.localeCompare(b, 'en'),
      )) {
        if (
          introduction.status !== 'proposed' ||
          !introduction.partyIds.includes(c.actorId) ||
          (acceptedBy[id] ?? []).includes(c.actorId) ||
          asked.has(id)
        )
          continue;
        const other = introduction.partyIds.find((party) => party !== c.actorId)!;
        out.push({
          identity: ['accept-introduction', id],
          snapshot: [],
          label: `接受 ${nameOf(c, introduction.introducerId)} 的介绍，认识 ${nameOf(c, other)}（${other}）：对方也答应后互有联系方式`,
          call: () => feature('introduction.accept', { introductionId: id }),
        });
      }
    }
    return out;
  },
};

/**
 * place-notices-v1: a notice on the wall here, with your contact so whoever reads it can message
 * you (an offer of work, a room, goods); your own notice here taken down.
 */
const notices: AffordanceProvider = {
  id: 'notices',
  here: (c) => {
    const place = placeOf(c);
    if (place === undefined || !enabledW2b(c, 'place-notices-v1')) return [];
    const now = c.state.world.clock.now;
    const posted = (c.state.w2b?.families['placeNotices']?.['notices'] ?? {}) as Readonly<
      Record<
        string,
        {
          readonly noticeId: string;
          readonly placeId: string;
          readonly authorId: string;
          readonly body: string;
          readonly expiresAt: number;
          readonly withdrawnAt?: number;
          readonly contactId?: string;
        }
      >
    >;
    const out: Affordance[] = [
      {
        identity: ['post-notice', place],
        snapshot: [],
        label: '在这里贴一张告示：text=告示内容（附上你的联系方式，看到的人能私信你）',
        asks: ['text'],
        call: ({ text }) => feature('notice.post', { body: text ?? '', withContact: true }),
      },
    ];
    const family = c.state.w2b?.families['contacts'] ?? {};
    const entries = (family['entries'] ?? {}) as Readonly<Record<string, unknown>>;
    for (const notice of Object.values(posted)
      .filter(
        (n) =>
          n.placeId === place &&
          n.withdrawnAt === undefined &&
          n.expiresAt > now &&
          n.contactId !== undefined &&
          n.contactId !== c.actorId &&
          !Object.hasOwn(entries, `${c.actorId}/${n.contactId}`),
      )
      .sort((a, b) => a.noticeId.localeCompare(b.noticeId, 'en')))
      out.push({
        identity: ['take-notice-contact', notice.noticeId],
        snapshot: [],
        label: `记下告示「${notice.body.length > 20 ? `${notice.body.slice(0, 19)}…` : notice.body}」上 ${nameOf(c, notice.contactId!)}（${notice.contactId}）的联系方式，之后能私信对方`,
        call: () => feature('contacts.exchange', { noticeId: notice.noticeId }),
      });
    for (const notice of Object.values(posted)
      .filter(
        (n) =>
          n.authorId === c.actorId &&
          n.placeId === place &&
          n.withdrawnAt === undefined &&
          n.expiresAt > now,
      )
      .sort((a, b) => a.noticeId.localeCompare(b.noticeId, 'en')))
      out.push({
        identity: ['withdraw-notice', notice.noticeId],
        snapshot: [],
        label: `撤下你贴的告示「${notice.body.length > 20 ? `${notice.body.slice(0, 19)}…` : notice.body}」`,
        call: () => feature('notice.withdraw', { noticeId: notice.noticeId }),
      });
    return out;
  },
};

/**
 * household-registry-v1, a family's own matters, on the place menu (they need no app): money
 * advanced to a registered family member for their care or living, a cost share with one's partner
 * signed by both, the partnership or kinship proposed to someone here, and what waits for one's
 * answer (a proposal, an agreement to sign). The opening's families are registered at founding.
 */
const family: AffordanceProvider = {
  id: 'family',
  here: (c) => {
    const registry = c.state.households;
    if (registry === undefined) return [];
    const w = c.state.world;
    const me = c.actorId;
    const out: Affordance[] = [];
    const day = c.policies.calendar?.dayLengthMs ?? 86_400_000;
    const relatives = new Set<string>();
    const partnerships = Object.values(registry.partnerships)
      .filter((p) => p.status === 'active' && p.memberIds.includes(me))
      .sort((a, b) => a.id.localeCompare(b.id, 'en'));
    for (const p of partnerships) for (const id of p.memberIds) if (id !== me) relatives.add(id);
    for (const k of Object.values(registry.kin))
      if (k.status === 'active' && k.memberIds.includes(me))
        for (const id of k.memberIds) if (id !== me) relatives.add(id);
    if ((w.agents[me]?.balance ?? 0) >= 1)
      for (const id of [...relatives].sort()) {
        if (
          w.agents[id] === undefined ||
          c.state.residents[id] === undefined ||
          c.state.residents[id].deceased !== undefined ||
          (c.state.childhood !== undefined && c.state.lifeCourse?.residents[id]?.brain === 'none')
        )
          continue;
        out.push(
          renqingEnabled(c.manifest)
            ? {
                identity: ['family-care', id],
                snapshot: [],
                label: `给家里人 ${nameOf(c, id)}（${id}）垫钱看病或过日子（写金额，元；从你账上付到对方账上，用途家用/看病）`,
                needs: 'amount',
                call: ({ amountCents }) => ({
                  name: 'payments.transfer',
                  arguments: {
                    targetId: id,
                    amount: amountCents / 100,
                    purpose: 'family',
                    note: `家用/看病：${id}`,
                  },
                }),
              }
            : {
                identity: ['family-care', id],
                snapshot: [],
                label: `给家里人 ${nameOf(c, id)}（${id}）垫钱看病或过日子（写金额，元；从你账上付到对方账上）`,
                needs: 'amount',
                call: ({ amountCents }) => ({
                  name: 'household.care',
                  arguments: { patientId: id, amount: amountCents / 100 },
                }),
              },
        );
      }
    // life-course-v2's birth agreement (wiring audit P0-9: only feature.invoke reached it): partners
    // agree to have a child; the one who carries is the partner who can (the opening's record of
    // each person), and the other partner's acceptance starts the pregnancy.
    const ledger = c.state.lifeCourse;
    if (ledger !== undefined)
      for (const p of partnerships) {
        const partner = p.memberIds.find((id) => id !== me)!;
        if (
          c.state.residents[partner]?.deceased !== undefined ||
          legalCapacityOf(c.state, partner) !== 'full'
        )
          continue;
        if (legalCapacityOf(c.state, me) !== 'full') continue;
        const carriers = [me, partner].filter(
          (id) => openingGender(c.manifest.townDefinition, id) !== 'male',
        );
        for (const carrier of carriers) {
          if (
            Object.values(ledger.pregnancies).some(
              (pg) => pg.status === 'expecting' && pg.carryingPartnerId === carrier,
            )
          )
            continue;
          out.push({
            identity: ['birth-agree', p.id, carrier],
            snapshot: [],
            label: `和伴侣 ${nameOf(c, partner)}（${partner}）商量要个孩子（${carrier === me ? '你' : '对方'}怀孕；对方答应才算，怀孕期间每天多花些钱、干活慢些）`,
            call: () => feature('birth.agree', { partnerId: partner, carryingPartnerId: carrier }),
          });
        }
      }
    const recurring = g2Enabled(c.manifest, 'recurring-payments-v1');
    for (const p of partnerships) {
      const partner = p.memberIds.find((id) => id !== me)!;
      if (recurring) {
        out.push({
          identity: ['family-cost-share', p.id],
          snapshot: [],
          label: `和伴侣 ${nameOf(c, partner)}（${partner}）对半分摊家里的开销：amount=你每 7 天付给对方的自己那一半（元），when=第一期什么时候；对方答应才生效，到期自动从你账上付，付不出记违约、可起诉`,
          needs: 'amount',
          asks: ['when'],
          call: ({ amountCents, when }) => {
            const dueAt = readTime(when, w.clock.now, day);
            if (dueAt === undefined)
              throw new ToolRefusal('when-unreadable', { example: '3 天后' });
            return {
              name: 'agreements.propose',
              arguments: {
                to: partner,
                text: `和${nameOf(c, partner)}分摊家里的开销：从 ${timeText(dueAt, day)} 起每 7 天付给对方 ${amountCents / 100} 元`,
                legs: [
                  {
                    kind: 'pay-every',
                    from: 'me',
                    amount: `${amountCents / 100} 元`,
                    everyDays: 7,
                    start: dueAt,
                  },
                ],
              },
            };
          },
        });
      } else
        out.push({
          identity: ['family-cost-share', p.id],
          snapshot: [],
          label: `和伴侣 ${nameOf(c, partner)}（${partner}）对半分摊家里的开销：amount=每 7 天一期的总额（元），when=第一期什么时候；对方签了才生效，到期各从自己账上付一半`,
          needs: 'amount',
          asks: ['when'],
          call: ({ amountCents, when }) => {
            const dueAt = readTime(when, w.clock.now, day);
            if (dueAt === undefined)
              throw new ToolRefusal('when-unreadable', { example: '第 3 天 18:00' });
            return {
              name: 'household.agree',
              arguments: {
                householdId: p.id,
                kind: 'cost-share',
                amount: amountCents / 100,
                dueAt,
                intervalMs: 7 * day,
                share: 0.5,
              },
            };
          },
        });
    }
    // Becoming family is proposed at someone's home, face to face (not across a crowded market).
    const place = placeOf(c);
    const atHome = place !== undefined && w.locations[place]?.kind === 'residence';
    for (const other of Object.values(w.agents)
      .filter(
        (a) =>
          a.agentId !== me &&
          atHome &&
          a.locationId === place &&
          c.state.residents[a.agentId] !== undefined,
      )
      .map((a) => a.agentId)
      .sort()) {
      const pending = Object.values(registry.proposals).some(
        (p) =>
          p.status === 'pending' &&
          ((p.proposerId === me && p.counterpartId === other) ||
            (p.proposerId === other && p.counterpartId === me)),
      );
      if (pending) continue;
      if (householdProposeRefusal(c.state, me, 'partner', other) === undefined)
        out.push({
          identity: ['family-propose', 'partner', other],
          snapshot: [],
          label: `向 ${nameOf(c, other)}（${other}）提议结为伴侣，登记成一家（对方答应才算）`,
          call: () => ({
            name: 'household.propose',
            arguments: { kind: 'partner', counterpartId: other },
          }),
        });
      if (householdProposeRefusal(c.state, me, 'kin', other) === undefined)
        out.push({
          identity: ['family-propose', 'kin', other],
          snapshot: [],
          label: `向 ${nameOf(c, other)}（${other}）提议登记为亲属（对方答应才算；亲属能互相照护、继承）`,
          call: () => ({
            name: 'household.propose',
            arguments: { kind: 'kin', counterpartId: other },
          }),
        });
    }
    for (const p of Object.values(registry.proposals)
      .filter((p) => p.status === 'pending' && p.counterpartId === me)
      .sort((a, b) => a.id.localeCompare(b.id, 'en')))
      out.push({
        identity: ['family-accept', p.id],
        snapshot: [p.revision],
        label: `答应 ${nameOf(c, p.proposerId)}（${p.proposerId}）${p.kind === 'partnership' ? '结为伴侣' : '登记为亲属'}`,
        call: () => ({
          name: 'household.accept',
          arguments: { proposalId: p.id, expectedRevision: p.revision },
        }),
      });
    for (const a of Object.values(registry.agreements)
      .filter(
        (a) => a.status === 'proposed' && a.memberIds.includes(me) && !a.signedBy.includes(me),
      )
      .sort((x, y) => x.id.localeCompare(y.id, 'en')))
      out.push({
        identity: ['family-sign', a.id],
        snapshot: [a.revision],
        label: `签家庭约定（${a.kind === 'cost-share' ? `分摊开销，每期 ${yuanText(a.terms.amountCents ?? a.terms.amount ?? 0)}，你出 ${Math.round((a.terms[`share:${me}`] ?? 0) * 100)}%` : a.kind === 'payment-limit' ? '垫付上限' : '照护'}；${a.signedBy.map((id) => nameOf(c, id)).join('、')} 已签）`,
        call: () => ({
          name: 'household.sign',
          arguments: { agreementId: a.id, expectedRevision: a.revision },
        }),
      });
    out.push(...willAffordances(c));
    return out;
  },
};

/**
 * A will (resident-succession-arrangements-v1, personal cash): the owner names who receives up to
 * a sum of their cash at death and who carries it out; each of the two accepts on their own, and
 * only then does it stand. At death the will is paid first, the household order takes the rest.
 * Only a town whose bodies can die (vitality) with household settlement has wills.
 */
function willAffordances(c: AffordanceContext): Affordance[] {
  const w = c.state.world;
  if (w.residentVitality === undefined || c.state.household === undefined) return [];
  const day = c.policies.calendar?.dayLengthMs ?? 86_400_000;
  const now = w.clock.now;
  const me = c.actorId;
  const out: Affordance[] = [
    {
      identity: ['will-write'],
      snapshot: [],
      label:
        '立遗嘱：身后先从你的现金里拿出最多 amount 元给受益人，to=受益人 ID（再写一个 ID 就是替你办的执行人，不写就是受益人自己办）；两人各自答应后才生效，余下的照家里的继承顺序',
      needs: 'amount',
      asks: ['to'],
      call: ({ amountCents, to, newId }) => {
        const [beneficiaryId, executorId] = (to ?? '')
          .split(/[\s,，、]+/u)
          .map((id) => id.trim())
          .filter(Boolean);
        if (beneficiaryId === undefined) throw new ToolRefusal('will-needs-a-beneficiary');
        return {
          name: 'household.will',
          arguments: {
            command: {
              type: 'create',
              terms: {
                id: `will-${me}-${newId}`,
                ownerId: me,
                executorId: executorId ?? beneficiaryId,
                beneficiaryId,
                text: `${nameOf(c, me)} 的遗嘱：身后先从现金里给 ${nameOf(c, beneficiaryId)} 最多 ${amountCents / 100} 元`,
                acceptBy: now + 3 * day,
                expiresAt: now + 360 * day,
                executionWindowMs: 7 * day,
                bindings: [
                  {
                    kind: 'personal-cash',
                    id: me,
                    entitlementVersion: 1,
                    duty: 'cash-settlement',
                    maximumAmountCents: amountCents,
                  },
                ],
              },
            },
          },
        };
      },
    },
  ];
  // A home one holds, left to someone by name (it passes at death in the estate settlement).
  for (const record of Object.values(propertyRegistryOf(w).records)
    .filter((r) => r.holderId === me && r.rightKind === 'building-title')
    .sort((a, b) => a.propertyId.localeCompare(b.propertyId, 'en')))
    out.push({
      identity: ['will-home', record.propertyId],
      snapshot: [],
      label: `立遗嘱：身后把你的房子（产权 ${record.propertyId}）留给 to 的第一个人（再写一个 ID 是替你办的执行人）；两人各自答应后生效，没写进遗嘱的房子照家里的继承顺序`,
      asks: ['to'],
      call: ({ to, newId }) => {
        const [beneficiaryId, executorId] = (to ?? '')
          .split(/[\s,，、]+/u)
          .map((id) => id.trim())
          .filter(Boolean);
        if (beneficiaryId === undefined) throw new ToolRefusal('will-needs-a-beneficiary');
        return {
          name: 'household.will',
          arguments: {
            command: {
              type: 'create',
              terms: {
                id: `will-${me}-${newId}`,
                ownerId: me,
                executorId: executorId ?? beneficiaryId,
                beneficiaryId,
                text: `${nameOf(c, me)} 的遗嘱：身后把房子 ${record.propertyId} 留给 ${nameOf(c, beneficiaryId)}`,
                acceptBy: now + 3 * day,
                expiresAt: now + 360 * day,
                executionWindowMs: 7 * day,
                bindings: [
                  {
                    kind: 'property',
                    id: record.propertyId,
                    entitlementVersion: 1,
                    duty: 'title-transfer',
                  },
                ],
              },
            },
          },
        };
      },
    });
  for (const a of Object.values(w.residentExits?.arrangements?.arrangements ?? {})
    .filter((x) => x.status === 'offered' && x.acceptBy > now)
    .sort((x, y) => x.id.localeCompare(y.id, 'en')))
    for (const role of ['beneficiary', 'executor'] as const) {
      const party = role === 'beneficiary' ? a.beneficiaryId : a.executorId;
      if (party !== me || a.consents[role]?.accepted === true) continue;
      out.push({
        identity: ['will-accept', a.id, role],
        snapshot: [a.revision, a.termsRevision],
        label: `答应 ${nameOf(c, a.ownerId)} 的遗嘱，做${role === 'beneficiary' ? '受益人' : '执行人'}（${a.text.length > 30 ? `${a.text.slice(0, 29)}…` : a.text}）`,
        call: () => ({
          name: 'household.will',
          arguments: {
            command: {
              type: 'respond',
              id: a.id,
              expectedRevision: a.revision,
              termsRevision: a.termsRevision,
              role,
              accept: true,
            },
          },
        }),
      });
    }
  return out;
}

/**
 * migrant-labor-v1, the residents' side: whoever came to work in town (and is not yet a resident)
 * hired by a resident for a day wage (the migrant accepts in their own session; the wage is the
 * employer's own money), the days worked paid, and a room at one's home let to one. The migrant
 * accepts by making the same call; their own light session sees these offers in its brief.
 */
function migrantsInTown(c: AffordanceContext) {
  if (!(c.manifest.enabledW3Features ?? []).includes('migrant-labor-v1')) return [];
  return Object.values(readW3CityProjection(c.state.world)?.migrants ?? {})
    .filter((m) => m.residentId === undefined)
    .sort((a, b) => a.visitorId.localeCompare(b.visitorId, 'en'));
}
const offeredTo = (c: AffordanceContext, visitorId: string, operation: string) =>
  Object.values(c.state.agreements?.agreements ?? {}).some(
    (a) =>
      a.status === 'open' &&
      a.proposerId === c.actorId &&
      a.counterpartyId === visitorId &&
      a.legs.some((leg) => leg.kind === 'act' && leg.operation === operation),
  );

const migrantWork: AffordanceProvider = {
  id: 'migrant-labor',
  apps: {
    职场: (c) => {
      const out: Affordance[] = [];
      const recurring = g2Enabled(c.manifest, 'recurring-payments-v1');
      for (const m of migrantsInTown(c)) {
        const open = m.employments.filter((e) => e.to === undefined);
        const mine = open.find((e) => e.employerId === c.actorId);
        if (mine !== undefined) {
          // New g2 towns settle the day wage automatically as a pay-every agreement leg.
          if (!recurring)
            out.push({
              identity: ['migrant-pay', m.visitorId, mine.contractId],
              snapshot: [mine.wagePerDay],
              unitPriceCents: mine.wagePerDay,
              priceSide: 'pay',
              label: `给外来务工的 ${m.visitorId}（${m.occupation}）发工钱，每天 ${yuanText(mine.wagePerDay)}，从你账上付（数量写天数）`,
              needs: 'quantity',
              call: ({ quantity }) =>
                feature('migrant.pay', {
                  visitorId: m.visitorId,
                  days: Math.max(1, Math.floor(quantity)),
                }),
            });
          continue;
        }
        if (open.length > 0 || offeredTo(c, m.visitorId, 'migrant.hire')) continue;
        out.push({
          identity: ['migrant-hire', m.visitorId],
          snapshot: [],
          label: recurring
            ? `请外来务工的 ${m.visitorId}（${m.occupation}）给你干活：amount=每天工钱（元），从你自己账上付，每天自动结一期工钱；对方答应才算`
            : `请外来务工的 ${m.visitorId}（${m.occupation}）给你干活：amount=每天工钱（元），从你自己账上付；对方答应才算`,
          needs: 'amount',
          call: ({ amountCents }) =>
            feature('migrant.hire', {
              visitorId: m.visitorId,
              employerId: c.actorId,
              wagePerDay: amountCents / 100,
            }),
        });
      }
      return out;
    },
  },
  here: (c) => {
    const place = placeOf(c);
    const agent = c.state.world.agents[c.actorId];
    if (place === undefined || agent === undefined || place !== agent.residenceLocationId)
      return [];
    const now = c.state.world.clock.now;
    const monthMs = 30 * 86_400_000;
    // Each migrant's wallet/work state is personal fact; district rent facts (public listings and
    // committed deals) are shown as a status line by the affordance menu for the same place.
    return migrantsInTown(c)
      .filter(
        (m) =>
          (m.housing === undefined ||
            (m.housing.placeId === place && m.housing.paidThrough <= now + monthMs)) &&
          !offeredTo(c, m.visitorId, 'migrant.rent'),
      )
      .map((m): Affordance => {
        const activeJob = m.employments.find((e) => e.to === undefined);
        const migrantInfo = `对方手头最多能付约 ${yuanText(m.walletBalance)}/月${activeJob === undefined ? '，尚未务工' : `，已务工日薪 ${yuanText(activeJob.wagePerDay)}`}`;
        return {
          identity: ['migrant-rent', m.visitorId, place],
          snapshot: [m.housing?.paidThrough ?? 0],
          label:
            m.housing === undefined
              ? `把你家（这里）的一间屋租给外来务工的 ${m.visitorId}（${m.occupation}）住（${migrantInfo}）：amount=每月房租（元），由对方决定答应或还价`
              : `给住在这里的外来务工的 ${m.visitorId}（${m.occupation}）续租一个月（${migrantInfo}）：amount=每月房租（元），由对方决定答应或还价`,
          needs: 'amount',
          call: ({ amountCents }) =>
            feature('migrant.rent', {
              visitorId: m.visitorId,
              landlordId: c.actorId,
              placeId: place,
              monthlyRent: amountCents / 100,
              floorAreaM2: 12,
            }),
        };
      });
  },
};

/**
 * Where one lives, between residents (agreements-v1 `rent`): at home, a room let to someone for
 * rent paid now and a stay until a date; where one has a let room in force, or a registered family
 * member lives, moving in (the world's own change of residence). Before this no menu could let,
 * rent or move house (loop audit GAP-HOUSING-NO-LEASE-MENU).
 */
const housing: AffordanceProvider = {
  id: 'housing',
  here: (c) => {
    const w = c.state.world;
    const agent = w.agents[c.actorId];
    const place = placeOf(c);
    if (agent === undefined || place === undefined || w.locations[place]?.kind !== 'residence')
      return [];
    const out: Affordance[] = [];
    const s = c.state.agreements;
    const serviceOrders = (c.manifest.enabledIndustryFeatures ?? []).includes('service-orders-v1');
    const template = c.manifest.townDefinition?.gen2?.agreements?.templates.find(
      (t) => t.id === 'rent',
    );
    if (
      !serviceOrders &&
      place === agent.residenceLocationId &&
      s !== undefined &&
      template !== undefined
    )
      out.push({
        identity: ['let-room', place],
        snapshot: [],
        label: `把你住处（${w.locations[place]?.name ?? place}）的一间屋租给一个人：to=对方 ID，amount=房租（元，对方答应时付清），when=住到什么时候；对方答应后就能搬进来`,
        needs: 'amount',
        asks: ['to', 'when'],
        call: ({ amountCents, to, when }) => ({
          name: 'agreements.propose',
          arguments: {
            to,
            text: `把我在${w.locations[place]?.name ?? place}的一间屋租给你住到 ${when}，房租 ${amountCents / 100} 元`,
            template: 'rent',
            values: {
              rent: `${amountCents / 100} 元`,
              room: `让对方住在${w.locations[place]?.name ?? place}（${place}）到期满`,
              until: when,
            },
          },
        }),
      });
    const dayMs = c.policies.calendar?.dayLengthMs ?? 86_400_000;
    const monthlyTerms = c.policies.residentialAssignment?.permit;
    const ownsHere =
      monthlyTerms !== undefined &&
      homeTitlesOf(w, monthlyTerms, c.actorId).some((home) => home.locationId === place);
    if (
      g2Enabled(c.manifest, 'recurring-payments-v1') &&
      ownsHere &&
      place === agent.residenceLocationId &&
      s !== undefined
    )
      out.push({
        identity: ['let-room-monthly', place],
        snapshot: [],
        label: `按月出租你在这里的房子/房间（${w.locations[place]?.name ?? place}）给一个人：to=租客 ID，amount=每月房租（元），when=租到什么时候（如 90 天后）；租客答应后每 30 天自动付你一期，付不出记违约、可起诉`,
        needs: 'amount',
        asks: ['to', 'when'],
        call: ({ amountCents, to, when }) => {
          const leaseEnd = readTime(when, w.clock.now, dayMs);
          if (leaseEnd === undefined || leaseEnd <= w.clock.now)
            throw new ToolRefusal('when-unreadable', { example: '90 天后' });
          const firstDue = Math.min(w.clock.now + 30 * dayMs, leaseEnd);
          return {
            name: 'agreements.propose',
            arguments: {
              to,
              text: `把我在${w.locations[place]?.name ?? place}的一间屋租给你住到 ${when}，每月房租 ${amountCents / 100} 元，每 30 天付一期`,
              legs: [
                {
                  kind: 'deed',
                  from: 'me',
                  text: `让你住在${place}到 ${when}`,
                  due: leaseEnd,
                },
                {
                  kind: 'pay-every',
                  from: 'them',
                  amount: `${amountCents / 100} 元`,
                  everyDays: 30,
                  start: firstDue,
                  until: leaseEnd,
                },
              ],
            },
          };
        },
      });
    // opening-tenure-v1: one's own home here (a building title on a home in this residence) can
    // be sold (property-transfer-v1: money and title move together when the buyer accepts) or
    // pledged for a loan (the mortgage legs: the lender pays now, the borrower repays by the date,
    // the title carries a lien until then; past due, the lender may take the house).
    const terms = c.policies.residentialAssignment?.permit;
    const mine =
      terms === undefined
        ? []
        : homeTitlesOf(w, terms, c.actorId).filter((home) => home.locationId === place);
    for (const home of mine) {
      const record = propertyRegistryOf(w).records[home.propertyId];
      if (record === undefined) continue;
      const liened = record.liens.length > 0;
      // Held in shares (按份共有): my share to sell (to a co-owner buying me out, or to someone
      // new), the whole to sell once every co-owner has consented to the same terms, a co-owner's
      // consent to give (their terms seconded, or my own), my share to pledge.
      const co = record.shares;
      if (co !== undefined) {
        const mineBps = propertyShareOf(record, c.actorId);
        const pct = `${mineBps / 100}%`;
        const others = co.filter((x) => x.holderId !== c.actorId).map((x) => x.holderId);
        const consents = record.saleConsents ?? [];
        if (!record.liens.some((l) => l.shareOf === c.actorId || l.shareOf === undefined))
          out.push({
            identity: ['sell-share', home.propertyId],
            snapshot: [mineBps],
            label: `把你在这套共有房子（产权 ${home.propertyId}）里的份额（${pct}）卖给一个人：to=买的人 ID（可以是另一位共有人：他买断你的份额），amount=价钱（元）；对方答应时钱到你账上、份额过户`,
            needs: 'amount',
            asks: ['to'],
            call: ({ amountCents, to }) =>
              feature('property.sell', {
                propertyId: home.propertyId,
                counterpartyId: to,
                sellerId: c.actorId,
                price: amountCents / 100,
                share: true,
                note: `买我在${w.locations[place]?.name ?? place}这套共有房子里的份额（${pct}）：${amountCents / 100} 元`,
              }),
          });
        for (const consent of consents.filter(
          (x) =>
            x.holderId !== c.actorId &&
            !consents.some(
              (y) => y.holderId === c.actorId && y.buyerId === x.buyerId && y.price === x.price,
            ),
        ))
          out.push({
            identity: [
              'co-consent',
              home.propertyId,
              consent.holderId,
              consent.buyerId,
              consent.price,
            ],
            snapshot: [],
            label: `共有人 ${nameOf(c, consent.holderId)} 同意把这套房子按 ${yuanText(consent.price)} 整套卖给 ${nameOf(c, consent.buyerId)}（${consent.buyerId}）：你也同意（按份你分得约 ${yuanText(Math.floor((consent.price * mineBps) / 10_000))}，过户费按份摊）`,
            call: () =>
              feature('property.sell', {
                propertyId: home.propertyId,
                counterpartyId: consent.buyerId,
                price: consent.price / 100,
                coOwnerConsent: true,
              }),
          });
        out.push({
          identity: ['co-consent-own', home.propertyId],
          snapshot: [],
          label: `同意把你们共有的这套房子整套卖掉：to=买家 ID，amount=总价（元）；共有人 ${others.map((id) => nameOf(c, id)).join('、')} 都同意同样的条件后，任一位共有人就能卖，钱按份分`,
          needs: 'amount',
          asks: ['to'],
          call: ({ amountCents, to }) =>
            feature('property.sell', {
              propertyId: home.propertyId,
              counterpartyId: to,
              price: amountCents / 100,
              coOwnerConsent: true,
            }),
        });
        const agreed = consents.find(
          (x) =>
            x.holderId === c.actorId &&
            others.every((id) =>
              consents.some(
                (y) => y.holderId === id && y.buyerId === x.buyerId && y.price === x.price,
              ),
            ),
        );
        if (agreed !== undefined && !liened)
          out.push({
            identity: ['sell-co-owned', home.propertyId, agreed.buyerId, agreed.price],
            snapshot: [],
            label: `共有人都同意了：把这套房子按 ${yuanText(agreed.price)} 整套卖给 ${nameOf(c, agreed.buyerId)}（${agreed.buyerId}）：when=你们哪天前搬走交房；买家答应时过户，钱按份分给各共有人`,
            asks: ['when'],
            call: ({ when }) => {
              const vacateBy = readTime(
                when,
                w.clock.now,
                c.policies.calendar?.dayLengthMs ?? 86_400_000,
              );
              if (vacateBy === undefined || vacateBy <= w.clock.now)
                throw new ToolRefusal('when-unreadable', { example: '第 5 天 18:00 / 3 天后' });
              return feature('property.sell', {
                propertyId: home.propertyId,
                counterpartyId: agreed.buyerId,
                sellerId: c.actorId,
                price: agreed.price / 100,
                vacateBy,
                note: `买我们共有的房子（${w.locations[place]?.name ?? place}）：${agreed.price / 100} 元，你答应时付钱过户、钱按份分给共有人；${when} 前搬走交房`,
              });
            },
          });
        if (s !== undefined && !record.liens.some((l) => l.shareOf === c.actorId))
          out.push({
            identity: ['mortgage-share', home.propertyId],
            snapshot: [],
            label: `拿你在这套共有房子里的份额（${pct}）作抵押向一个人借钱：to=出借人 ID，amount=借多少（元），when=什么时候还清，text=到期一共还多少元；到期不还对方可以收走你的份额`,
            needs: 'amount',
            asks: ['to', 'when', 'text'],
            call: ({ amountCents, to, when, text }) => {
              const repay = readCents(text ?? '');
              if (repay === undefined)
                throw new ToolRefusal('mortgage-repay-in-yuan', { example: 'text=3300 元' });
              return {
                name: 'agreements.propose',
                arguments: {
                  to,
                  text: `份额抵押借钱：借我 ${amountCents / 100} 元，${when} 前还 ${repay / 100} 元，抵押我在 ${home.propertyId} 的份额（${pct}）`,
                  legs: [
                    { kind: 'pay', from: 'them', amount: `${amountCents / 100} 元` },
                    { kind: 'pay', from: 'me', amount: `${repay / 100} 元`, due: when },
                    { kind: 'pledge', from: 'me', property: home.propertyId },
                  ],
                },
              };
            },
          });
        continue;
      }
      if (!liened)
        out.push({
          identity: ['sell-home', home.propertyId],
          snapshot: [],
          label: `把你在这里的房子（产权 ${home.propertyId}）卖给一个人：to=买家 ID，amount=价钱（元），when=你们一家哪天前搬走交房；买家答应时钱和产权一起过户，到日子不搬买家可以起诉`,
          needs: 'amount',
          asks: ['to', 'when'],
          call: ({ amountCents, to, when }) => {
            const vacateBy = readTime(
              when,
              w.clock.now,
              c.policies.calendar?.dayLengthMs ?? 86_400_000,
            );
            if (vacateBy === undefined || vacateBy <= w.clock.now)
              throw new ToolRefusal('when-unreadable', { example: '第 5 天 18:00 / 3 天后' });
            return feature('property.sell', {
              propertyId: home.propertyId,
              counterpartyId: to,
              price: amountCents / 100,
              vacateBy,
              note: `买我在${w.locations[place]?.name ?? place}的房子：${amountCents / 100} 元，你答应时付钱过户；我们一家在 ${when} 前搬走交房`,
            });
          },
        });
      if (!liened && s !== undefined)
        out.push({
          identity: ['mortgage-home', home.propertyId],
          snapshot: [],
          label: `拿你在这里的房子（产权 ${home.propertyId}）作抵押向一个人借钱：to=出借人 ID，amount=借多少（元），when=什么时候还清，text=到期一共还多少元；对方答应时钱到你账上，到期不还对方可以收走房子`,
          needs: 'amount',
          asks: ['to', 'when', 'text'],
          call: ({ amountCents, to, when, text }) => {
            const repay = readCents(text ?? '');
            if (repay === undefined)
              throw new ToolRefusal('mortgage-repay-in-yuan', { example: 'text=3300 元' });
            return {
              name: 'agreements.propose',
              arguments: {
                to,
                text: `房产抵押借钱：借我 ${amountCents / 100} 元，${when} 前还 ${repay / 100} 元，抵押我的房子 ${home.propertyId}`,
                legs: [
                  { kind: 'pay', from: 'them', amount: `${amountCents / 100} 元` },
                  { kind: 'pay', from: 'me', amount: `${repay / 100} 元`, due: when },
                  { kind: 'pledge', from: 'me', property: home.propertyId },
                ],
              },
            };
          },
        });
    }
    if (place === agent.residenceLocationId) return out;
    // Moving in needs a right to live here, the same the world checks (residence-permit-v1): a
    // title here, a tenancy in force, or registered family living here. A town founded before the
    // rule reads tenancies at the landlord's home and family, as it did.
    const right = residenceRightAt(
      c.state,
      {
        residentialAssignment: { ...c.policies.residentialAssignment!, permit: terms ?? NO_HOMES },
      },
      c.actorId,
      place,
    );
    const why =
      right === undefined
        ? undefined
        : right.basis === 'title'
          ? `这里有你的房子（${right.ref}）`
          : right.basis === 'tenancy'
            ? `租 ${nameOf(c, right.through ?? '')} 的屋（${right.ref}）`
            : `和家里人 ${nameOf(c, right.through ?? '')} 一起住`;
    if (why !== undefined)
      out.push({
        identity: ['move-in', place],
        snapshot: [],
        label: `搬到这里住（${why}）：以后这里是你的家`,
        call: () => ({ name: 'world.choose_residence', arguments: { locationId: place } }),
      });
    return out;
  },
};
const NO_HOMES = { version: 'residence-permit-v1', homes: [] } as const;

/** The two answers to each offer waiting for this resident, `answerHandles` shows them. */
export function answerAffordances(c: AffordanceContext): readonly Affordance[] {
  const s = c.state.agreements;
  if (s === undefined) return [];
  return [
    ...renqingAnswerAffordances(c),
    ...s.openAgreements.flatMap((id) => {
      const a = s.agreements[id]!;
      if (a.counterpartyId !== c.actorId || a.status !== 'open') return [];
      if (a.expiresAt <= c.state.world.clock.now) return [];
      if (acceptRefusal(c.state, c.actorId, a.legs) !== undefined) return [];
      const blocked = agreementAcceptBlockedReason({
        state: c.state,
        manifest: c.manifest,
        policies: c.policies,
        actorId: c.actorId,
        agreement: a,
      });
      const answers =
        blocked === undefined ? (['accept', 'decline'] as const) : (['decline'] as const);
      return answers.map(
        (answer): Affordance => ({
          identity: ['answer', a.id, answer],
          snapshot: [],
          label: `${answer === 'accept' ? '答应' : '拒绝'} ${a.id}（${nameOf(c, a.proposerId)}：${a.text.length > 30 ? `${a.text.slice(0, 29)}…` : a.text}${blocked === undefined ? '' : `；现在先别答应：${blocked}`}）`,
          call: () => ({ name: 'agreements.respond', arguments: { ref: a.id, answer } }),
        }),
      );
    }),
  ];
}

const GENDERS = new WeakMap<object, ReadonlyMap<string, string>>();
/** A resident's gender as the county opening recorded it (undefined in other towns). */
function openingGender(definition: TownDefinition | undefined, id: string): string | undefined {
  if (definition === undefined) return undefined;
  let genders = GENDERS.get(definition);
  if (genders === undefined) {
    const opening = countyOpeningOfDefinition(definition);
    genders = new Map((opening?.residents ?? []).map((r) => [r.id, r.gender]));
    GENDERS.set(definition, genders);
  }
  return genders.get(id) || undefined;
}

/**
 * The town square (广场, wiring audit P1-8), coarse by the owner's ROI rule: the public boards
 * (city-channels-v1: post your words, read the newest) and reviews tied to a fact the resident was
 * party to (attested-reviews-v1). Following, group chats, paid columns and appointments are off
 * in a generation-2 town (registered as deferred by ROI in the wiring gate).
 */
const SQUARE_POSTS = 3;
const square: AffordanceProvider = {
  id: 'square',
  apps: {
    广场: (c) => {
      const out: Affordance[] = [];
      const s = c.state;
      const spaces = s.information?.spaces ?? {};
      // The public boards: post your own words, read the newest.
      for (const space of Object.values(spaces)
        .filter((sp) => sp.visibility === 'public' && sp.posting === 'everyone')
        .sort((a, b) => a.id.localeCompare(b.id, 'en'))) {
        out.push({
          identity: ['post', space.id],
          snapshot: [],
          label: `在「${space.title}」发帖：text=你要说的话（全镇都能看到）`,
          asks: ['text'],
          call: ({ text, newId }) => ({
            name: 'files.create',
            arguments: {
              spaceId: space.id,
              path: `${c.actorId}-${newId}.md`,
              title: (text ?? '').slice(0, 24),
              content: text ?? '',
            },
          }),
        });
        out.push({
          identity: ['read-board', space.id],
          snapshot: [],
          label: `看「${space.title}」最新的帖子`,
          call: () => ({ name: 'files.index', arguments: { spaceId: space.id, limit: 10 } }),
        });
      }
      // A review needs a fact you were party to: an order, a job, a visit to the clinic …
      if (s.reviewFacts !== undefined && s.reviews !== undefined)
        for (const fact of (
          reviewableFacts(s, c.actorId, { limit: 30 }).items as readonly {
            readonly kind: string;
            readonly sourceId: string;
            readonly parties: readonly { readonly residentId: string }[];
            readonly reviewedByYou: boolean;
          }[]
        )
          .filter((f) => !f.reviewedByYou)
          .slice(0, SQUARE_POSTS)) {
          const other = fact.parties.find((p) => p.residentId !== c.actorId)?.residentId;
          out.push({
            identity: ['review', fact.kind, fact.sourceId],
            snapshot: [],
            label: `评价你和 ${other === undefined ? '对方' : `${nameOf(c, other)}（${other}）`} 的这件事（${fact.kind} ${fact.sourceId}）：text=你的评价，附在这件事上，全镇可查`,
            asks: ['text'],
            call: ({ text }) => ({
              name: 'reviews.attach',
              arguments: { kind: fact.kind, sourceId: fact.sourceId, content: text ?? '' },
            }),
          });
        }
      return out;
    },
  },
};

/**
 * Every periodic payment on the resident's own agreements, in 银行: who pays whom, how much, when
 * the next period is due and how many remain. Facts only; clicking opens the agreement record.
 */
const recurringPayments: AffordanceProvider = {
  id: 'recurring-payments',
  apps: {
    银行: (c) => {
      if (!g2Enabled(c.manifest, 'recurring-payments-v1')) return [];
      const s = c.state.agreements;
      if (s === undefined) return [];
      const day = c.policies.calendar?.dayLengthMs ?? 86_400_000;
      const now = c.state.world.clock.now;
      const partyLabel = (id: string): string => {
        const enterpriseId = parseEnterprisePartyId(id);
        if (enterpriseId !== undefined) {
          const enterprise = c.state.world.enterprises[enterpriseId];
          return enterprise === undefined ? id : `${enterprise.name}（${id}）`;
        }
        if (id === PUBLIC_CREDITOR) return '镇公共账户（public）';
        return `${nameOf(c, id)}（${id}）`;
      };
      const seen = new Set<string>();
      const facts = partyIdsFor(c.state, c.actorId)
        .flatMap((partyId) => recurringPaymentsOf(s, partyId))
        .filter((fact) => {
          const key = `${fact.agreementId}:${fact.legIndex}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .sort(
          (a, b) =>
            a.nextDue - b.nextDue ||
            a.agreementId.localeCompare(b.agreementId, 'en') ||
            a.legIndex - b.legIndex,
        );
      return facts.map((fact): Affordance => {
        const everyDays = Math.round(fact.everyMs / day);
        const remaining = fact.remaining === undefined ? '长期（未定期）' : `${fact.remaining} 次`;
        const from = partyLabel(fact.from);
        const to = partyLabel(fact.to);
        return {
          identity: ['recurring-payment', fact.agreementId, fact.legIndex],
          snapshot: [fact.nextDue, fact.remaining ?? -1],
          label: `周期付款（约定 ${fact.agreementId}）：${from} 付给 ${to}，每 ${everyDays} 天 ${yuanText(fact.amountCents)}；下次 ${timeText(fact.nextDue, day)}；还剩 ${remaining}${fact.nextDue <= now ? '（已到期）' : ''}`,
          call: () => ({ name: 'agreements.read', arguments: { ref: fact.agreementId } }),
        };
      });
    },
  },
};

/**
 * The answers to what waits for the resident: `do` runs them from any menu; the waiting lines
 * name their handles. Listed after every place action (the brief shows them with the offer).
 */
const answers: AffordanceProvider = { id: 'answers', here: answerAffordances };

export const GEN2_AFFORDANCE_PROVIDERS: readonly AffordanceProvider[] = [
  counters,
  leisureProvider,
  body,
  workplace,
  commonsProvider,
  marketDayProvider,
  townRulesProvider,
  banking,
  borrowing,
  recurringPayments,
  market,
  ownGoods,
  jobs,
  government,
  fiscalGovernmentProvider,
  outworkProvider,
  onlineTradeProvider,
  interTownProvider,
  outside,
  w3LandAndBuildProvider,
  organisation,
  utilityAndEnvironmentProvider,
  insuranceProvider,
  contacts,
  notices,
  family,
  housing,
  migrantWork,
  w3InstitutionProvider,
  w3CommerceProvider,
  servicesProvider,
  renqingProvider,
  w3KnowledgeAndFranchiseProvider,
  demandCallProvider,
  industryFactoryProvider,
  answers,
  square,
];
/**
 * The apps of a generation-2 town: remote places, one provider each. In-person acts (going,
 * working, studying, seeing a doctor, riding) are on place menus only, never in an app.
 */
export const GEN2_APPS = ['市集', '银行', '职场', '政务', '外地', '组织', '广场', '网购'] as const;

/** An employee's own firm in the jobs app: where they work and what the firm makes. */
export function workLines(c: AffordanceContext): string[] {
  const w = c.state.world;
  return Object.values(w.enterprises)
    .filter(
      (e) => e.status === 'active' && (e.employeeAgentIds as readonly string[]).includes(c.actorId),
    )
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'))
    .map((e) => {
      const makes = recipeLines(c, e.industryTag ?? openingOf(c, e.enterpriseId)?.industryTag);
      const factoryLines = factoryLineSummaries(c, e);
      const place = enterprisePlace(c, e.enterpriseId);
      return `你受雇于${e.name}${place === undefined ? '' : `（${place}）`}做${e.occupationName}${makes.length === 0 ? '' : `；这家能做：${makes.join('；')}`}${factoryLines.length === 0 ? '' : `；产线：${factoryLines.join('；')}`}。`;
    });
}
