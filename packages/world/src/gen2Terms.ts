import type { LandPriceTerms } from '@aivilization/premises';
import type { TrafficTerms } from '@aivilization/traffic';
import { assertRequirement, type Requirement } from '@aivilization/industry';
import { assertOutworkTerms, type OutworkTerms } from './outwork';
import { assertOnlineTradeTerms, type OnlineTradeTerms } from './onlineTrade';
import { assertStandingCropsTerms, type StandingCropsTerms } from './standingCrops';
import type { TownSettlementTerms } from './settlement';
import { assertStateOwnedTerms, type StateOwnedTerms } from './stateOwned';
import { assertGatheringTerms, type GatheringTerms } from '@aivilization/society';
import {
  assertMarketCalendarTerms,
  marketCalendarGoods,
  type MarketCalendarTerms,
} from './marketCalendar';
import { assertTownRulesTerms, type TownRulesTerms } from '@aivilization/governance';

/**
 * The generation-2 part of a town definition (`gen2`), owner decision 2026-12-12.
 *
 * Generation 1 (every definition up to `civilization-2024-v5`) is frozen at git tag `society-gen1`
 * and replays and continues there; the main line carries generation-2 contracts only. A definition
 * that carries `gen2` founds a generation-2 town: each clause below switches on one versioned
 * contract, read from the definition (data, never code). Every clause is optional, and a definition
 * without `gen2` serializes byte for byte as before.
 *
 * - `agreements` (`agreements-v1`): one Agreement / Obligation / Case context behind one addressed
 *   request port; two-party acts, loans, appointments and proposals are agreements.
 * - `habits` (`habit-v2`): the body, routines and standing orders as one habit with the
 *   resident's own written tolerance.
 * - `units` (`human-units-v1`): one boundary port where residents read and write 元, %, durations
 *   and "第 N 天 HH:MM"; inside, amounts keep their domain units.
 * - `overhearing` (`overhearing-v1`, track ②): words said face to face are heard by the others
 *   awake at the place; a whisper only by the named. Inert in a town without face-to-face talk.
 * - `stakesFeed` (`stakes-feed-v1`, track ②): the public facts about one's stake parties since one's
 *   last wake reach one's context, newest first and capped; parties by objective relation only.
 * - `scheduling` (`wake-window-v1`, the scheduling context): the clock may move while wakes run,
 *   at most `lookaheadMs` past the start of the oldest one still running; with `holdAtPlace` a
 *   resident due at a place where an earlier wake still runs waits for it; the first wakes are
 *   spread over `openingSpreadMs` after the opening by the town's seed; the same-instant order
 *   is `schedule-order-v1`'s. Spans are whole multiples of the town's wake grid (checked at
 *   founding). Without the clause the town keeps the barrier schedule.
 * - Track ④ (the experiment substrate):
 *   - `opening` (`county-opening-v1`): which opening transcript founds the town (the county opening
 *     or the 40-resident fishbowl), with its size and seed: the id stays, so a reader of the
 *     opening finds it here, never by guessing from the population.
 *   - `circumstances` (`opening-circumstances-v1`): each resident's situation when the town opens,
 *     as facts, never as traits: named obligations with amounts and due instants (booked as
 *     agreements-v1 obligations at founding, no money moving, settled at their due instant like
 *     any obligation), competitions over the same goods,
 *     place or post, each adult's own income in the month before (their reference point) and
 *     unsettled disputes with each side's own account. Nothing here says what anyone wants.
 *   - `stakes` (`stakes-v1`): each resident reads their own stakes ledger.
 *   - `mood` (`resident-mood-v3`, "mood v2" in the architecture text; the policy name
 *     `resident-mood-v2` was already the W1 meal-experience slice): mood and stress also feel debt
 *     pressure, the household's unmet obligations, isolation and loss against one's own reference.
 *
 * - `aging` (`life-course-aging-v2`): the daily age mortality hazard follows China's current life
 *   table (annual probabilities by age, converted to a day), replacing v1's Gompertz approximation.
 *   A definition without the clause keeps `life-course-aging-v1`; old towns replay unchanged.
 * - `memory` (`resident-memory-v2`): the resident memory read/write contract (scenario dossier,
 *   append-only remember/recall, sleep consolidation). A definition without the clause keeps the
 *   old notebook and memory-continuity-v1; old archives replay unchanged.
 * - `temperament` (`resident-temperament-v1`): deterministic natural-language founding tendencies
 *   from the town seed, read-only beside objective identity; never a numeric score or a behavior
 *   rule. The resident may slowly revise one dimension in their own words after major experience.
 * - `intentions` (`resident-intentions-v1`): four-horizon intentions kept in the resident's own
 *   memory log with clear cues (people, place, opportunity, time); only cued intentions surface
 *   on waking, and the resident alone continues, shelves, records failure or abandons them.
 */
export const GEN2_TERMS_VERSION = 'gen2-v1';

export const RENQING_CUSTOMS_VERSION = 'renqing-customs-v1' as const;
export const ASSOCIATIVE_RECALL_TERMS_VERSION = 'resident-associative-recall-v1' as const;
export const EXPERIENCE_GRAPH_TERMS_VERSION = 'resident-experience-graph-v1' as const;
export const SPONTANEOUS_RECALL_TERMS_VERSION = 'resident-spontaneous-recall-v1' as const;

/**
 * `resident-associative-recall-v1` (memory P1): a rebuildable read-only multi-entry experience
 * index and low-frequency voluntary associative recall at natural wakes, behind its own
 * default-off switch. It reuses the memory-v2 log and the existing perception attention/weather;
 * `variant` selects which of the two snippet wordings a real-model comparison runs (`facts` is
 * the default). It needs `resident-memory-v2` (its experience source).
 */
export type AssociativeRecallTerms = {
  readonly version: typeof ASSOCIATIVE_RECALL_TERMS_VERSION;
  readonly variant?: 'facts' | 'thought';
};

/**
 * `resident-experience-graph-v1` (memory architecture rework phase 1): the rebuildable private
 * experience graph and the extended active `recall` lookup fields (L3, used when the resident
 * calls recall). It needs `resident-memory-v2`. Spontaneous surfacing is a separate clause
 * (`spontaneousRecall`) so the graph can be on while spontaneous recall stays off.
 */
export type ExperienceGraphTerms = {
  readonly version: typeof EXPERIENCE_GRAPH_TERMS_VERSION;
};

/**
 * `resident-spontaneous-recall-v1`: low-frequency natural-wake surfacing (L1 familiarity / L2
 * snippet) over the experience graph; requires `experienceGraph`. Toggling it never changes the
 * resident's shared prompt prefix or tool table.
 */
export type SpontaneousRecallTerms = {
  readonly version: typeof SPONTANEOUS_RECALL_TERMS_VERSION;
  readonly variant?: 'facts' | 'thought';
};

/**
 * `renqing-customs-v1`: 人情往来与红白喜事. A household may host a banquet on a life occasion
 * (wedding, full-month, school, moving, milestone birthday, funeral), order a restaurant or cook
 * through the ordinary service orders, invite whom it chooses, and record every gift and return in
 * each resident's own favour ledger. The clause fixes only the structural bounds: how many guests
 * one banquet may invite and the default lead time when a host names no date. Prices and gift
 * amounts are chosen by residents, never by the engine.
 */
export type RenqingTerms = {
  readonly version: typeof RENQING_CUSTOMS_VERSION;
  readonly maxInvitees: number;
  readonly defaultCeremonyLeadMs: number;
};

/**
 * Who is on each side of a template's legs: relative to the proposal, or, in a template either may
 * propose (`eitherSide`), who provides the goods or the work and who pays for it.
 */
export type AgreementSide = 'proposer' | 'counterparty' | 'provider' | 'payer';

/** The leg is done over: every `everyDays` days, `count` times in all or up to `until`. */
export type AgreementLegRepeat = {
  readonly everyDays: string;
  readonly count: string;
  readonly until?: string;
};

/**
 * A leg pattern: what one side owes the other. `amount`, `quantity` and `due` name a template
 * parameter (`$name`) or give a literal. A leg with `due` is an obligation that falls due later;
 * one without settles on acceptance, atomically with every other immediate leg.
 */
export type AgreementTemplateLeg = {
  /** The leg is there only when this parameter is given (`if`), or only when it is not. */
  readonly if?: string;
  readonly unless?: string;
} & (
  | {
      readonly kind: 'pay';
      readonly from: AgreementSide;
      readonly amount: string;
      /** The amount is for one of these (a unit price and a quantity). */
      readonly per?: string;
      readonly due?: string;
      readonly repeat?: AgreementLegRepeat;
    }
  | {
      readonly kind: 'deliver';
      readonly from: AgreementSide;
      readonly commodity: string;
      readonly quantity: string;
      /** What the other side pays for one unit, as the goods change hands. */
      readonly unitPrice?: string;
      readonly stays?: string;
      readonly due?: string;
      readonly repeat?: AgreementLegRepeat;
    }
  | {
      /**
       * A promised act in words (show up, work a shift, teach); breach is for a judge to find.
       * `price` is what the other side pays for it, each time, once they confirm it was done.
       */
      readonly kind: 'deed';
      readonly from: AgreementSide;
      readonly text: string;
      readonly place?: string;
      readonly price?: string;
      readonly due: string;
      readonly repeat?: AgreementLegRepeat;
    }
  | {
      /**
       * A habit the `from` side takes on (a shift a manager proposes, an employee accepts): its
       * fields as `habits.set` takes them, each a literal or a `$name` parameter; `summary` is the
       * line both read (`$name` inside it is filled in).
       */
      readonly kind: 'habit';
      readonly from: AgreementSide;
      readonly spec: Readonly<Record<string, string | number | boolean>>;
      readonly summary: string;
    }
  | {
      /**
       * Continuing employment: the `from` side employs the other at its firm at `place`, doing
       * `occupation`, at a day wage (`wage`), the town settling what is owed every `everyDays`
       * until `until`. Each field a `$name` parameter or a literal.
       */
      readonly kind: 'employ';
      readonly from: AgreementSide;
      readonly place: string;
      readonly occupation: string;
      readonly wage: string;
      readonly everyDays: string;
      readonly until: string;
    }
  | {
      /**
       * A security right on goods (`commodity`, `quantity`) or a property (`property`) for what the
       * same side owes later; enforced only after a default on it.
       */
      readonly kind: 'pledge';
      readonly from: AgreementSide;
      readonly commodity?: string;
      readonly quantity?: string;
      readonly property?: string;
    }
);

/** A template parameter the proposer fills in: its unit decides how it is read and shown. */
export type AgreementTemplateParameter = {
  readonly name: string;
  readonly label: string;
  readonly unit: 'yuan' | 'quantity' | 'time' | 'text' | 'commodity' | 'property';
  readonly optional?: boolean;
  /** What it is when nobody says, in the unit it is written in. */
  readonly default?: string | number;
};

/** A starting form in the definition's data: a label, an example and leg patterns. */
export type AgreementTemplate = {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly example: string;
  readonly parameters: readonly AgreementTemplateParameter[];
  readonly legs: readonly AgreementTemplateLeg[];
  /** Either side may propose it and says which side they are; its legs name `provider`/`payer`. */
  readonly eitherSide?: true;
  /** Made between businesses: a party who runs a firm deals from its account, not their own. */
  readonly betweenFirms?: true;
};

/** The closed set of remedies a resident judge may order. */
export const CASE_REMEDY_KINDS = [
  'transfer',
  'fine',
  'judgment-obligation',
  'discharge',
  'dismiss',
  'foreclose',
] as const;
export type CaseRemedyKind = (typeof CASE_REMEDY_KINDS)[number];

export type AgreementTerms = {
  readonly version: 'agreements-v1';
  /** Open proposals one resident may have outstanding at once. */
  readonly maxOpenProposals: number;
  /** How long a proposal stays open when the proposer names no expiry, and the longest allowed. */
  readonly defaultProposalHours: number;
  readonly maxProposalHours: number;
  /** After an obligation falls due, how long until it is recorded as defaulted. */
  readonly defaultGraceHours: number;
  /** Paid by whoever files a case, into the public treasury when there is one (0: free). */
  readonly filingFee: number;
  /** The remedies judges may order; a subset of `CASE_REMEDY_KINDS`. */
  readonly remedies: readonly CaseRemedyKind[];
  readonly templates: readonly AgreementTemplate[];
  /**
   * `town-debt-v1`: what the town owes by a ruling it cannot pay at once is paid in installments:
   * every `installmentHours`, at most `treasuryShareBps` of what the treasury holds then, until
   * paid. Absent: a town debt is an ordinary obligation.
   */
  readonly townDebt?: {
    readonly version: 'town-debt-v1';
    readonly installmentHours: number;
    readonly treasuryShareBps: number;
  };
  /**
   * `court-sale-v1`: a house the court has put up for sale over an unpaid loan of the town's bank is
   * offered to anybody for so many hours at the first of these shares of what it was worth when it was
   * ruled, then for as long at the next; after the last somebody from outside the town takes it at
   * that price.
   */
  readonly courtSale?: {
    readonly version: 'court-sale-v1';
    readonly roundHours: number;
    readonly shareBpsByRound: readonly number[];
  };
};

/**
 * `town-voice-v1`: the town's mayor and judge are chosen by its households, one ballot each. A seat
 * runs a term; at the term's end the households vote again, and whoever stands (the sitting holder
 * too, if they want to continue) and has the most ballots takes it. Between votes a share of the
 * households (`petitionShare`) may petition to remove an official or to take back one of their
 * decisions, which asks every household to vote. A seat with no holder (a death, or the opening)
 * is filled by the county for the time being (`appointments`: whom it prefers). The code checks
 * the county's hard conditions and counts ballots; whether an official did well is the households'
 * judgment alone. Ordinary residents are asked to vote only inside `ballotWindowMs` before a
 * term ends, or once a petition has its share.
 */
export type TownVoiceTerms = {
  readonly version: 'town-voice-v1';
  readonly appointments: readonly {
    readonly officeId: string;
    readonly occupations: readonly string[];
  }[];
  /** The share of households whose backing opens a petition to a vote of all, in (0, 1]. */
  readonly petitionShare: number;
  /** The last stretch of a term in which candidates stand and households are asked to vote. */
  readonly ballotWindowMs: number;
};

export type HabitTerms = {
  readonly version: 'habit-v3';
  /** Habits one resident may keep at once. */
  readonly maxHabits: number;
  /** The highest price rise a habit's tolerance may accept, in percent. */
  readonly maxPriceRisePercent: number;
  /** The farthest "or nearby of the same kind" may reach, in walking minutes. */
  readonly maxNearbyWalkMinutes: number;
};

/** `wake-window-v1` founding terms (see the module comment). */
export type Gen2SchedulingTerms = {
  readonly wakeWindow: {
    readonly lookaheadMs: number;
    readonly holdAtPlace: boolean;
    readonly openingSpreadMs: number;
  };
};

/** The money name residents read is the definition's `currencyUnit`; this clause adds the port. */
export type HumanUnitsTerms = {
  readonly version: 'human-units-v1';
};

export type OverhearingTerms = {
  readonly version: 'overhearing-v1';
  /** Bystanders who hear one statement, in arrival order. */
  readonly maxOverhearers: number;
  /** Overheard statements one wake's context shows, newest first. */
  readonly maxShown: number;
};

export type StakesFeedTerms = {
  readonly version: 'stakes-feed-v1';
  /** Lines of the stakes ledger one context shows. */
  readonly maxLines: number;
  /** Feed items one context shows, newest first. */
  readonly maxItems: number;
};

export const OPENING_CIRCUMSTANCES_VERSION = 'opening-circumstances-v1';
export const STAKES_VERSION = 'stakes-v1';
export const RESIDENT_MOOD_V3_VERSION = 'resident-mood-v3';

export const OPENING_OBLIGATION_KINDS = [
  'family-loan',
  'private-loan',
  'trade-credit',
  'school-fee',
  'medicine',
  'rent-arrears',
] as const;
export type OpeningObligationKind = (typeof OPENING_OBLIGATION_KINDS)[number];

/**
 * An obligation that exists when the town opens: `debtorId` owes `creditorId` `principal` by
 * `dueAt`. It is booked at founding as a bilateral loan whose principal moved before the town's
 * records begin (no money moves at founding). `label` is the plain words both parties read.
 */
export type OpeningObligation = {
  readonly contractId: string;
  readonly kind: OpeningObligationKind;
  readonly debtorId: string;
  readonly creditorId: string;
  readonly principal: number;
  /** Annualised, in basis points; 0 for family loans and most trade credit. */
  readonly interestRateBps: number;
  readonly dueAt: number;
  readonly label: string;
};

export const COMPETITION_KINDS = ['same-goods', 'same-place', 'same-post'] as const;
export type CompetitionKind = (typeof COMPETITION_KINDS)[number];

/** Two or more residents after the same customers, place or post. */
export type OpeningCompetition = {
  readonly id: string;
  readonly kind: CompetitionKind;
  readonly contenderIds: readonly string[];
  readonly subject: string;
  readonly placeId?: string;
  /** `same-post`: the public post they are after. */
  readonly post?: string;
};

/** An unsettled matter from before the town's records: each side's own account, no verdict. */
export type OpeningDispute = {
  readonly id: string;
  readonly amount: number;
  readonly subject: string;
  readonly accounts: readonly { readonly residentId: string; readonly says: string }[];
};

export type OpeningCircumstancesTerms = {
  readonly version: typeof OPENING_CIRCUMSTANCES_VERSION;
  readonly obligations: readonly OpeningObligation[];
  readonly competitions: readonly OpeningCompetition[];
  /** Each adult's own earnings in the month before the town opened (their reference point). */
  readonly referenceIncomes: readonly {
    readonly residentId: string;
    readonly monthlyIncome: number;
  }[];
  readonly disputes: readonly OpeningDispute[];
};

export const OPENING_TENURE_VERSION = 'opening-tenure-v1';

/**
 * A tenancy between residents that exists when the town opens: the tenant lives in the landlord's
 * home (`parcelId` in `locationId`) until `until` and pays `monthlyRent` every 30 days from
 * `firstDueAt`. When the opening also lists rent the tenant already owes for it, that obligation is
 * named here, so the arrears and the lease are one tenancy.
 */
export type OpeningTenancy = {
  readonly id: string;
  readonly landlordId: string;
  readonly tenantId: string;
  readonly parcelId: string;
  readonly locationId: string;
  readonly monthlyRent: number;
  readonly firstDueAt: number;
  readonly until: number;
  readonly arrearsObligationId?: string;
};

/**
 * `opening-tenure-v1`: who holds each home when the town opens. A home parcel's building title is
 * registered to its holder (it can be sold and mortgaged); the tenancies between residents, and
 * those of the firms in the town's shops, are founded as rent agreements in force.
 */
export type OpeningTenureTerms = {
  readonly version: typeof OPENING_TENURE_VERSION;
  readonly titles: readonly { readonly parcelId: string; readonly holderId: string }[];
  readonly tenancies: readonly OpeningTenancy[];
  /** The town's shops that are let when it opens: until when, and when the next month is due. */
  readonly townLeases: readonly OpeningTownLease[];
};
export type OpeningTownLease = {
  readonly enterpriseId: string;
  readonly placeId: string;
  readonly firstDueAt: number;
  readonly until: number;
};

export const PASSERS_BY_VERSION = 'passers-by-v1';

/**
 * `passers-by-v1`: people passing through the town on the road, who stop to eat. Every day at each
 * meal's time `diners` of them look at the town's counters: each buys one portion of a dish on the
 * menu, at no more than its `maxUnitPrice`, from a counter with it on the shelf; half of them take
 * the cheapest such counter (relative to the price they would pay at most), the other half the
 * first one their road takes them past (a rotation over the counters that qualify). A counter that
 * is empty, overpriced or not open gets none of them; diners who find nothing drive on. The money
 * comes from outside the town; the dish leaves with them. Who passes is the road's, what is on
 * offer is the town's: the clause decides no price and no shop.
 */
export type PassersByTerms = {
  readonly version: typeof PASSERS_BY_VERSION;
  readonly meals: readonly {
    /** Town clock, HH:MM. */
    readonly at: string;
    /** People off the road at this time (0: only the town's staying visitors, if `visitors`). */
    readonly diners: number;
    /**
     * The seasonal visitors in town at this instant (`w2.visitors`, between their arrival and
     * departure) come too, one each: they eat and they need a bed for the night.
     */
    readonly visitors?: true;
    readonly menu: readonly { readonly commodity: string; readonly maxUnitPrice: number }[];
  }[];
};

export const LIVING_NEEDS_VERSION = 'living-needs-v2';

/**
 * `living-needs-v2`: what an adult's everyday life needs beyond food and a bed, as categories of
 * use requirements. A category is met while the person (or, for a household category, anyone
 * living in the same home) has an item in use whose use-space profile satisfies the category's
 * `Requirement` — not a hard-coded list of good names. Each unmet category weighs on mood and
 * stress (resident-mood-v3's `unmetNeeds`). The categories and requirements are town data; what
 * to buy, when and from whom is the resident's.
 */
export type LivingNeedsTerms = {
  readonly version: typeof LIVING_NEEDS_VERSION;
  readonly categories: readonly {
    readonly id: string;
    /** What a resident reads (衣着, 鞋, 家具 …). */
    readonly label: string;
    readonly requirement: Requirement;
    readonly scope: 'person' | 'household';
  }[];
};

export const PERISHABLE_LOSS_VERSION = 'perishable-loss-v1';

/**
 * `perishable-loss-v1`: goods that spoil lose a share of what is held each day, by kind of good
 * (a rate in 0..1 a day), in every holder's stock and on every counter (owner decision 2026-12-13:
 * by ROI, a daily loss rate, not lots).
 */
export type PerishableLossTerms = {
  readonly version: typeof PERISHABLE_LOSS_VERSION;
  readonly dailyLoss: Readonly<Record<string, number>>;
};

export const WORK_PROFICIENCY_VERSION = 'work-proficiency-v1';

/**
 * `work-proficiency-v1`: how practised a person is at a trade, from the hours they have worked in
 * it (`workPractice.ts`), and what that does: a newcomer makes less in an hour and,
 * where no wage was agreed, is paid less; an old hand makes and earns more. The steps are town data
 * (owner decision 2026-12-13, by ROI: one level, no apprenticeship templates or exams). The opening's
 * owners and hands start with `openingHours` in their firm's trade, and so does whoever moves here
 * in the trade they come from.
 */
export type WorkProficiencyTerms = {
  readonly version: typeof WORK_PROFICIENCY_VERSION;
  readonly steps: readonly {
    readonly fromHours: number;
    readonly label: string;
    readonly output: number;
    readonly wage: number;
  }[];
  readonly openingHours: number;
};

export const EQUIPMENT_DEPRECIATION_VERSION = 'equipment-depreciation-v1';

/**
 * `equipment-depreciation-v1`: each firm's equipment as one total value (owner decision
 * 2026-12-13, by ROI: no item-by-item equipment). The value wears straight-line by
 * `annualDepreciation` of the opening value a year, taken every town midnight as a cost in the
 * firm's books (retained earnings), no cash moving. The definition audit charges each recipe the
 * capital its firm ties up: depreciation plus `annualReturn` on the opening value, spread over
 * `operatingHoursPerYear` of the firm's work. `firms` are the opening firms: equipment value in
 * cents and the recipe the firm runs.
 */
export type EquipmentTerms = {
  readonly version: typeof EQUIPMENT_DEPRECIATION_VERSION;
  readonly annualDepreciation: number;
  readonly annualReturn: number;
  readonly operatingHoursPerYear: number;
  readonly firms: Readonly<Record<string, { readonly value: number; readonly recipeId?: string }>>;
};

export const EBIKE_TERMS_VERSION = 'ebike-mobility-v1';

/**
 * `ebike-mobility-v1`: household electric bikes on the town's road network.
 *
 * - Every household in `openingHouseholdShare` opens with one `commodity` in use (the opening
 *   default; a household without one may buy one at the shop counter, use it, and ride it).
 * - A resident with an active durable lot of `commodity` may ride (`TrafficTerms.pace.ebike`).
 * - The shop `shopEnterpriseId` at `shopPlaceId` opens with `openingShopStock` units and a
 *   counter shelf of `openingCounterShelf` at `retailPriceCents` cents each.
 * - Every active electric bike adds `chargeKwhPerDay` to its household's metered electricity
 *   usage each day (a coarse charging load, not a per-vehicle battery model).
 * The clause is optional; a definition without it has none of these goods, rules or counters.
 */
export type EbikeTerms = {
  readonly version: typeof EBIKE_TERMS_VERSION;
  readonly commodity: string;
  readonly chargeKwhPerDay: number;
  readonly openingHouseholdShare: number;
  readonly shopEnterpriseId: string;
  readonly shopPlaceId: string;
  readonly openingShopStock: number;
  readonly openingCounterShelf: number;
  readonly retailPriceCents: number;
};

export const COUNTY_OPENING_VERSION = 'county-opening-v1';
export type CountyOpeningTerms = {
  readonly version: typeof COUNTY_OPENING_VERSION;
  readonly size: number;
  readonly seed: string;
  /** What the town lives on, by its name in the content (its firms, posts and port). */
  readonly endowment: string;
  /** What the ids of its people and homes begin with. */
  readonly idPrefix: string;
  /** The surname somebody has from parents in another town, by their role in `households.ts`. */
  readonly surnames?: Readonly<Record<string, string>>;
  /** Which of so many towns it is: their people's names are shared out so that none is borne twice. */
  readonly namesShare?: { readonly share: number; readonly of: number };
  /** Names of shops that another town of the county has already. */
  readonly shopNamesTaken?: readonly string[];
  /**
   * What the terms came to: the people, families, firms and contracts the town opened with. Whoever
   * needs them reads them here and never draws them again: content changes, a founded town does not.
   */
  readonly record?: Readonly<Record<string, unknown>>;
};

export const CHILDHOOD_VERSION = 'childhood-v1';

/**
 * `childhood-v1`: how a child lives in the town, as in life.
 *
 * - `care` (`guardian-household-routine-v1`): a child without a simulated mind is fed by their
 *   guardian from the household's food (the guardian's own stock, else bought with the guardian's
 *   money at the outside market), in person: a guardian who is away or has neither food nor money
 *   leaves the child hungry, which the family is told and the people there see.
 * - `lightMind`: a child with a mind (`brain: 'light'`) wakes with a small dossier and few steps.
 * - `work`: nobody is employed below `minAgeDays` (劳动法 §15: 16 years); until `lightWorkUntilAgeDays`
 *   (18) only light work: at most `lightWorkMaxHoursPerDay` a town day and none of `heavyOccupations`
 *   (《未成年工特殊保护规定》).
 */
export type ChildhoodTerms = {
  readonly version: typeof CHILDHOOD_VERSION;
  /**
   * The one switch for dependents (children without a mind): `not-simulated` leaves their
   * satiety, energy and health out of time advancement and out of ageing mortality, so they grow up
   * and wake at the brain threshold but never starve, tire or fall ill (coarsened per ROI: it
   * changes no decision a resident makes). Absent keeps the item-by-item body (and its care code).
   */
  readonly dependentBodies?: 'not-simulated';
  readonly care: {
    readonly version: 'guardian-household-routine-v1';
    /** The guardian feeds the child when the child's satiety is below this (0–100). */
    readonly feedBelowSatiety: number;
    /** Portions one feeding gives at most. */
    readonly maxPortions: number;
    /** With no food at home, portions the guardian buys at the outside market. */
    readonly buyPortions: number;
    /** Below this a child is visibly hungry (crying), to the people there and their family. */
    readonly hungryBelowSatiety: number;
  };
  /**
   * `ward-support-v1` (抚养费): each day a child without a mind is kept by their guardian, who buys
   * that many portions at a local food counter (the shop is paid, money is conserved), by the
   * child's life stage. A guardian who cannot pay owes it (arrears), and the child comes to no harm.
   */
  readonly support?: {
    readonly version: 'ward-support-v1';
    readonly portionsByStage: Readonly<Record<string, number>>;
  };
  readonly lightMind: {
    readonly dossierTokens: number;
    readonly wakeTokens: number;
    readonly maxSteps: number;
  };
  readonly work: {
    readonly minAgeDays: number;
    readonly lightWorkUntilAgeDays: number;
    readonly lightWorkMaxHoursPerDay: number;
    readonly heavyOccupations: readonly string[];
  };
};

export type Gen2Terms = {
  readonly version: typeof GEN2_TERMS_VERSION;
  readonly agreements?: AgreementTerms;
  readonly habits?: HabitTerms;
  readonly units?: HumanUnitsTerms;
  readonly overhearing?: OverhearingTerms;
  readonly stakesFeed?: StakesFeedTerms;
  readonly scheduling?: Gen2SchedulingTerms;
  readonly opening?: CountyOpeningTerms;
  readonly circumstances?: OpeningCircumstancesTerms;
  readonly tenure?: OpeningTenureTerms;
  readonly passersBy?: PassersByTerms;
  /** Ordinary households: their houses, and what they buy of residents (`settlement.ts`). */
  readonly settlement?: TownSettlementTerms;
  /** How one gets about: paces, buses, what people go out for (`traffic.ts`). */
  readonly traffic?: TrafficTerms;
  /** What ground goes for, and why (`landPrices.ts`). */
  readonly landPrices?: LandPriceTerms;
  /** market-calendar-v1: lunar dates, market days, temporary stalls and festival demand facts. */
  readonly marketCalendar?: MarketCalendarTerms;
  /** town-rules-v1: generic town rule entries (market days, stall fee, later limits). */
  readonly townRules?: TownRulesTerms;
  readonly needs?: LivingNeedsTerms;
  readonly standingCrops?: StandingCropsTerms;
  readonly perishables?: PerishableLossTerms;
  /** What each good stands for, in examples: a town trades in kinds, people ask for things. */
  readonly goodsCover?: Readonly<Record<string, string>>;
  readonly proficiency?: WorkProficiencyTerms;
  readonly equipment?: EquipmentTerms;
  readonly ebikes?: EbikeTerms;
  readonly outwork?: OutworkTerms;
  readonly onlineTrade?: OnlineTradeTerms;
  readonly stakes?: { readonly version: typeof STAKES_VERSION };
  readonly mood?: { readonly version: typeof RESIDENT_MOOD_V3_VERSION };
  readonly childhood?: ChildhoodTerms;
  readonly aging?: { readonly version: 'life-course-aging-v2' };
  readonly memory?: { readonly version: 'resident-memory-v2' };
  readonly activities?: GatheringTerms;
  readonly stateOwned?: StateOwnedTerms;
  readonly governance?: TownVoiceTerms;
  /**
   * `resident-perception-v1`: the bounded, natural perception projection shown to a resident
   * before any deliberate inquiry. It reads only facts the resident may see (own body, weather,
   * who and what is here, own messages, own stakes and appointments); investigation stays an
   * explicit action and no secret of another resident enters it.
   */
  readonly perception?: { readonly version: 'resident-perception-v1' };
  /**
   * `life-scheduler-v1`: ordinary events merge into the regular wake windows, major events may
   * interrupt promptly, ordinary events never wake a sleeping resident, and a free wake states
   * objective facts without prescribing a task.
   */
  readonly lifeScheduler?: { readonly version: 'life-scheduler-v1' };
  /**
   * `resident-temperament-v1`: a resident's founding tendencies (risk, curiosity, material ease,
   * competitiveness) as gentle natural-language phrases derived only from the town seed and the
   * resident id. Never a score or a rule; objective identity stays untouched.
   */
  readonly temperament?: { readonly version: 'resident-temperament-v1' };
  /**
   * `resident-intentions-v1`: multi-horizon intentions (now, short, medium, long) in the same
   * memory log as wishes and prospective memory. Conflicts, shelving, failure and abandoning are
   * all allowed; cues (person, place, opportunity, time) decide what is recalled on a wake, never
   * an engine verdict.
   */
  readonly intentions?: { readonly version: 'resident-intentions-v1' };
  readonly renqing?: RenqingTerms;
  /**
   * `resident-associative-recall-v1` (memory P1): default-off voluntary associative recall over
   * a rebuildable multi-entry experience index; requires `resident-memory-v2`.
   */
  readonly associativeRecall?: AssociativeRecallTerms;
  /** `resident-experience-graph-v1`: private experience graph + extended active recall (L3). */
  readonly experienceGraph?: ExperienceGraphTerms;
  /**
   * `resident-spontaneous-recall-v1`: natural-wake familiarity/snippet over the experience graph;
   * requires `experienceGraph`. Toggling it does not change the prompt prefix or tool table.
   */
  readonly spontaneousRecall?: SpontaneousRecallTerms;
};

export const GEN2_TERM_CLAUSES = [
  'version',
  'agreements',
  'habits',
  'units',
  'overhearing',
  'stakesFeed',
  'scheduling',
  'opening',
  'circumstances',
  'tenure',
  'passersBy',
  'marketCalendar',
  'townRules',
  'needs',
  'standingCrops',
  'perishables',
  'goodsCover',
  'proficiency',
  'equipment',
  'ebikes',
  'outwork',
  'settlement',
  'traffic',
  'landPrices',
  'onlineTrade',
  'stakes',
  'mood',
  'childhood',
  'aging',
  'memory',
  'activities',
  'stateOwned',
  'governance',
  'perception',
  'lifeScheduler',
  'temperament',
  'intentions',
  'renqing',
  'associativeRecall',
  'experienceGraph',
  'spontaneousRecall',
] as const satisfies readonly (keyof Gen2Terms)[];

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const positiveInteger = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const nonNegative = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const name = (value: unknown) =>
  typeof value === 'string' && value.length > 0 && value.trim() === value;

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 120;
const isText = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.trim().length > 0 &&
  value.length <= 200 &&
  !/[\n\r]/u.test(value);
const isMoney = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1e11;
const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const versioned = (clause: unknown, version: string, clauseName: string) => {
  if (!isRecord(clause) || clause.version !== version) throw new Error(`${clauseName}:version`);
};

function assertTemplate(template: AgreementTemplate): void {
  if (!isRecord(template) || !/^[a-z][a-z0-9_]{0,47}$/u.test(String(template.id)))
    throw new Error('template-id');
  const at = (detail: string) => new Error(`template:${template.id}:${detail}`);
  for (const key of ['label', 'description', 'example'] as const)
    if (!name(template[key])) throw at(key);
  const parameters = new Set<string>();
  for (const parameter of template.parameters) {
    if (!/^[a-z][a-zA-Z0-9]{0,31}$/u.test(parameter.name) || parameters.has(parameter.name))
      throw at(`parameter:${parameter.name}`);
    if (!['yuan', 'quantity', 'time', 'text', 'commodity', 'property'].includes(parameter.unit))
      throw at(`parameter-unit:${parameter.name}`);
    if (!name(parameter.label)) throw at(`parameter-label:${parameter.name}`);
    parameters.add(parameter.name);
  }
  const reference = (value: string | undefined, field: string) => {
    if (value === undefined) return;
    if (value.startsWith('$')) {
      if (!parameters.has(value.slice(1))) throw at(`unknown-parameter:${field}:${value}`);
    } else if (!name(value)) throw at(`literal:${field}`);
  };
  for (const leg of template.legs) {
    const sides = template.eitherSide ? ['provider', 'payer'] : ['proposer', 'counterparty'];
    if (!sides.includes(leg.from)) throw at('leg-side');
    reference(leg.if, 'if');
    reference(leg.unless, 'unless');
    if ('repeat' in leg && leg.repeat !== undefined) {
      reference(leg.repeat.everyDays, 'everyDays');
      reference(leg.repeat.count, 'count');
      reference(leg.repeat.until, 'until');
      if (leg.due === undefined) throw at('repeat-needs-due');
    }
    if (leg.kind === 'pay') {
      reference(leg.amount, 'amount');
      reference(leg.per, 'per');
      reference(leg.due, 'due');
    } else if (leg.kind === 'deliver') {
      reference(leg.commodity, 'commodity');
      reference(leg.quantity, 'quantity');
      reference(leg.unitPrice, 'unitPrice');
      reference(leg.stays, 'stays');
      reference(leg.due, 'due');
    } else if (leg.kind === 'deed') {
      reference(leg.text, 'text');
      reference(leg.place, 'place');
      reference(leg.price, 'price');
      reference(leg.due, 'due');
    } else if (leg.kind === 'habit') {
      if (!isRecord(leg.spec) || typeof leg.spec['kind'] !== 'string') throw at('habit-spec');
      for (const [field, value] of Object.entries(leg.spec))
        if (typeof value === 'string') reference(value, field);
      if (!name(leg.summary)) throw at('habit-summary');
    } else if (leg.kind === 'employ') {
      for (const field of ['place', 'occupation', 'wage', 'everyDays', 'until'] as const)
        reference(leg[field], field);
    } else if (leg.kind === 'pledge') {
      if (leg.property !== undefined) reference(leg.property, 'property');
      else {
        if (leg.commodity === undefined || leg.quantity === undefined) throw at('pledge-asset');
        reference(leg.commodity, 'commodity');
        reference(leg.quantity, 'quantity');
      }
    } else throw at('leg-kind');
  }
}

/** Throws `<clause>:<detail>` (the definition adds `invalid-town-definition:gen2:`). */
export function assertGen2Terms(terms: Gen2Terms): void {
  if (!isRecord(terms)) throw new Error('shape');
  for (const key of Object.keys(terms))
    if (!(GEN2_TERM_CLAUSES as readonly string[]).includes(key))
      throw new Error(`unknown-clause:${key}`);
  if (terms.version !== GEN2_TERMS_VERSION) throw new Error('version');
  const a = terms.agreements;
  if (a !== undefined) {
    if (a.version !== 'agreements-v1') throw new Error('agreements:version');
    if (!positiveInteger(a.maxOpenProposals)) throw new Error('agreements:max-open-proposals');
    if (!positiveInteger(a.defaultProposalHours) || !positiveInteger(a.maxProposalHours))
      throw new Error('agreements:proposal-hours');
    if (a.defaultProposalHours > a.maxProposalHours)
      throw new Error('agreements:default-exceeds-max');
    if (!nonNegative(a.defaultGraceHours)) throw new Error('agreements:grace-hours');
    if (!nonNegative(a.filingFee)) throw new Error('agreements:filing-fee');
    if (
      a.remedies.length === 0 ||
      a.remedies.some((r) => !(CASE_REMEDY_KINDS as readonly string[]).includes(r)) ||
      new Set(a.remedies).size !== a.remedies.length
    )
      throw new Error('agreements:remedies');
    if (
      a.townDebt !== undefined &&
      (a.townDebt.version !== 'town-debt-v1' ||
        !positiveInteger(a.townDebt.installmentHours) ||
        !positiveInteger(a.townDebt.treasuryShareBps) ||
        a.townDebt.treasuryShareBps > 10_000)
    )
      throw new Error('agreements:town-debt');
    if (
      a.courtSale !== undefined &&
      (a.courtSale.version !== 'court-sale-v1' ||
        !positiveInteger(a.courtSale.roundHours) ||
        a.courtSale.shareBpsByRound.length === 0 ||
        a.courtSale.shareBpsByRound.some((bps) => !positiveInteger(bps) || bps > 10_000))
    )
      throw new Error('agreements:court-sale');
    const ids = new Set<string>();
    for (const template of a.templates) {
      try {
        assertTemplate(template);
      } catch (error) {
        throw new Error(`agreements:${error instanceof Error ? error.message : String(error)}`);
      }
      if (ids.has(template.id)) throw new Error(`agreements:duplicate-template:${template.id}`);
      ids.add(template.id);
    }
  }
  const h = terms.habits;
  if (h !== undefined) {
    if (h.version !== 'habit-v3') throw new Error('habits:version');
    if (!positiveInteger(h.maxHabits)) throw new Error('habits:max-habits');
    if (!nonNegative(h.maxPriceRisePercent) || h.maxPriceRisePercent > 100)
      throw new Error('habits:max-price-rise');
    if (!nonNegative(h.maxNearbyWalkMinutes)) throw new Error('habits:nearby-walk');
  }
  const u = terms.units;
  if (u !== undefined) {
    if (u.version !== 'human-units-v1') throw new Error('units:version');
  }
  const smallCount = (value: unknown) => positiveInteger(value) && (value as number) <= 100;
  const heard = terms.overhearing;
  if (heard !== undefined) {
    if (heard.version !== 'overhearing-v1') throw new Error('overhearing:version');
    if (!smallCount(heard.maxOverhearers) || !smallCount(heard.maxShown))
      throw new Error('overhearing:counts');
  }
  const s = terms.stakesFeed;
  if (s !== undefined) {
    if (s.version !== 'stakes-feed-v1') throw new Error('stakes-feed:version');
    if (!smallCount(s.maxLines) || !smallCount(s.maxItems)) throw new Error('stakes-feed:counts');
  }
  const sc = terms.scheduling;
  if (sc !== undefined) {
    const window = sc.wakeWindow;
    if (!isRecord(sc) || !isRecord(window)) throw new Error('scheduling:wake-window');
    const DAY_MS = 86_400_000;
    if (!positiveInteger(window.lookaheadMs) || window.lookaheadMs > DAY_MS)
      throw new Error('scheduling:lookahead');
    if (typeof window.holdAtPlace !== 'boolean') throw new Error('scheduling:hold-at-place');
    if (
      !Number.isSafeInteger(window.openingSpreadMs) ||
      window.openingSpreadMs < 0 ||
      window.openingSpreadMs > DAY_MS
    )
      throw new Error('scheduling:opening-spread');
  }
  const ch = terms.childhood;
  if (ch !== undefined) {
    if (!isRecord(ch) || ch.version !== CHILDHOOD_VERSION) throw new Error('childhood:version');
    if (ch.dependentBodies !== undefined && ch.dependentBodies !== 'not-simulated')
      throw new Error('childhood:dependentBodies');
    const c = ch.care;
    const percent = (value: unknown) => nonNegative(value) && (value as number) <= 100;
    if (
      !isRecord(c) ||
      c.version !== 'guardian-household-routine-v1' ||
      !percent(c.feedBelowSatiety) ||
      !percent(c.hungryBelowSatiety) ||
      c.hungryBelowSatiety > c.feedBelowSatiety ||
      !smallCount(c.maxPortions) ||
      !Number.isSafeInteger(c.buyPortions) ||
      c.buyPortions < 0 ||
      c.buyPortions > 100
    )
      throw new Error('childhood:care');
    const sup = ch.support;
    if (
      sup !== undefined &&
      (!isRecord(sup) ||
        sup.version !== 'ward-support-v1' ||
        !isRecord(sup.portionsByStage) ||
        !Object.values(sup.portionsByStage).every(
          (n) => Number.isSafeInteger(n) && n >= 0 && n <= 20,
        ))
    )
      throw new Error('childhood:support');
    const m = ch.lightMind;
    if (
      !isRecord(m) ||
      !positiveInteger(m.dossierTokens) ||
      !positiveInteger(m.wakeTokens) ||
      !smallCount(m.maxSteps)
    )
      throw new Error('childhood:light-mind');
    const w = ch.work;
    if (
      !isRecord(w) ||
      !positiveInteger(w.minAgeDays) ||
      !positiveInteger(w.lightWorkUntilAgeDays) ||
      w.lightWorkUntilAgeDays < w.minAgeDays ||
      !positiveInteger(w.lightWorkMaxHoursPerDay) ||
      w.lightWorkMaxHoursPerDay > 24 ||
      !Array.isArray(w.heavyOccupations) ||
      w.heavyOccupations.some((o) => !name(o))
    )
      throw new Error('childhood:work');
  }
  const aging = terms.aging;
  if (aging !== undefined) {
    if (!isRecord(aging) || aging.version !== 'life-course-aging-v2')
      throw new Error('aging:version');
  }
  if (terms.perception !== undefined) {
    if (!isRecord(terms.perception) || terms.perception.version !== 'resident-perception-v1')
      throw new Error('perception:version');
  }
  if (terms.lifeScheduler !== undefined) {
    if (!isRecord(terms.lifeScheduler) || terms.lifeScheduler.version !== 'life-scheduler-v1')
      throw new Error('lifeScheduler:version');
  }
  if (terms.temperament !== undefined) {
    if (!isRecord(terms.temperament) || terms.temperament.version !== 'resident-temperament-v1')
      throw new Error('temperament:version');
  }
  if (terms.intentions !== undefined) {
    if (!isRecord(terms.intentions) || terms.intentions.version !== 'resident-intentions-v1')
      throw new Error('intentions:version');
    if (terms.memory === undefined) throw new Error('intentions:needs-memory');
  }
  const o = terms.opening;
  if (o !== undefined) {
    if (!isRecord(o) || o.version !== COUNTY_OPENING_VERSION) throw new Error('opening:version');
    if (!positiveInteger(o.size) || !name(o.seed)) throw new Error('opening:size-or-seed');
    if (!name(o.endowment) || !name(o.idPrefix)) throw new Error('opening:endowment-or-prefix');
    const names = o.namesShare;
    if (
      (names !== undefined &&
        !(positiveInteger(names.of) && Number.isInteger(names.share) && names.share >= 0)) ||
      (names !== undefined && names.share >= names.of)
    )
      throw new Error('opening:names-share');
  }
  if (terms.stakes !== undefined) versioned(terms.stakes, STAKES_VERSION, 'stakes');
  if (terms.mood !== undefined) versioned(terms.mood, RESIDENT_MOOD_V3_VERSION, 'mood');
  if (terms.memory !== undefined) versioned(terms.memory, 'resident-memory-v2', 'memory');
  if (terms.circumstances !== undefined) assertOpeningCircumstances(terms.circumstances);
  if (terms.tenure !== undefined) assertOpeningTenure(terms.tenure);
  if (terms.passersBy !== undefined) assertPassersBy(terms.passersBy);
  if (terms.marketCalendar !== undefined) assertMarketCalendarTerms(terms.marketCalendar);
  if (terms.townRules !== undefined) assertTownRulesTerms(terms.townRules);
  if (terms.needs !== undefined) assertLivingNeeds(terms.needs);
  if (terms.standingCrops !== undefined) assertStandingCropsTerms(terms.standingCrops);
  if (terms.activities !== undefined) assertGatheringTerms(terms.activities);
  if (terms.stateOwned !== undefined) assertStateOwnedTerms(terms.stateOwned);
  if (terms.governance !== undefined) {
    const g = terms.governance;
    if (!isRecord(g) || g.version !== 'town-voice-v1') throw new Error('governance:version');
    if (
      !Array.isArray(g.appointments) ||
      g.appointments.length === 0 ||
      !g.appointments.every(
        (a) =>
          isRecord(a) &&
          name(a.officeId) &&
          Array.isArray(a.occupations) &&
          a.occupations.every(name),
      ) ||
      new Set(terms.governance.appointments.map((a) => a.officeId)).size !==
        terms.governance.appointments.length
    )
      throw new Error('governance:appointments');
    if (
      typeof g.petitionShare !== 'number' ||
      !(g.petitionShare > 0 && g.petitionShare <= 1) ||
      !positiveInteger(g.ballotWindowMs) ||
      g.ballotWindowMs > 7 * 86_400_000
    )
      throw new Error('governance:voice');
  }
  if (terms.perishables !== undefined) {
    const p = terms.perishables;
    if (!isRecord(p) || p.version !== PERISHABLE_LOSS_VERSION)
      throw new Error('perishables:version');
    if (
      !isRecord(p.dailyLoss) ||
      Object.entries(p.dailyLoss).some(
        ([good, rate]) => !name(good) || typeof rate !== 'number' || !(rate > 0 && rate <= 1),
      )
    )
      throw new Error('perishables:daily-loss');
  }
  if (terms.proficiency !== undefined) {
    const p = terms.proficiency;
    if (!isRecord(p) || p.version !== WORK_PROFICIENCY_VERSION)
      throw new Error('proficiency:version');
    const listed: unknown = terms.proficiency.steps;
    if (!Array.isArray(listed)) throw new Error('proficiency:steps');
    const steps: WorkProficiencyTerms['steps'] = terms.proficiency.steps;
    if (
      steps.length === 0 ||
      steps[0]!.fromHours !== 0 ||
      steps.some(
        (step, i) =>
          !nonNegative(step.fromHours) ||
          !name(step.label) ||
          !(step.output > 0) ||
          !(step.wage > 0) ||
          (i > 0 && step.fromHours <= steps[i - 1]!.fromHours),
      ) ||
      !nonNegative(p.openingHours)
    )
      throw new Error('proficiency:steps');
  }
  if (terms.equipment !== undefined) {
    const e = terms.equipment;
    if (!isRecord(e) || e.version !== EQUIPMENT_DEPRECIATION_VERSION)
      throw new Error('equipment:version');
    if (
      !(e.annualDepreciation > 0 && e.annualDepreciation <= 1) ||
      !nonNegative(e.annualReturn) ||
      !(e.operatingHoursPerYear > 0) ||
      !isRecord(e.firms) ||
      Object.entries(e.firms).some(
        ([id, firm]) =>
          !name(id) ||
          !isRecord(firm) ||
          !Number.isSafeInteger(firm.value) ||
          firm.value < 0 ||
          (firm.recipeId !== undefined && !name(firm.recipeId)),
      )
    )
      throw new Error('equipment:terms');
  }
  if (terms.ebikes !== undefined) {
    const e = terms.ebikes;
    if (!isRecord(e) || e.version !== EBIKE_TERMS_VERSION) throw new Error('ebikes:version');
    if (!name(e.commodity)) throw new Error('ebikes:commodity');
    if (!(typeof e.chargeKwhPerDay === 'number' && e.chargeKwhPerDay >= 0))
      throw new Error('ebikes:charge');
    if (
      !(
        typeof e.openingHouseholdShare === 'number' &&
        e.openingHouseholdShare >= 0 &&
        e.openingHouseholdShare <= 1
      )
    )
      throw new Error('ebikes:opening-share');
    if (!name(e.shopEnterpriseId) || !name(e.shopPlaceId)) throw new Error('ebikes:shop');
    if (
      !positiveInteger(e.openingShopStock) ||
      !Number.isSafeInteger(e.openingCounterShelf) ||
      e.openingCounterShelf < 0
    )
      throw new Error('ebikes:opening-stock');
    if (!positiveInteger(e.retailPriceCents)) throw new Error('ebikes:retail-price');
  }
  if (terms.renqing !== undefined) {
    const r = terms.renqing;
    if (!isRecord(r) || r.version !== RENQING_CUSTOMS_VERSION) throw new Error('renqing:version');
    if (!smallCount(r.maxInvitees)) throw new Error('renqing:max-invitees');
    if (!positiveInteger(r.defaultCeremonyLeadMs)) throw new Error('renqing:default-lead');
  }
  if (terms.associativeRecall !== undefined) {
    const a = terms.associativeRecall;
    if (!isRecord(a) || a.version !== ASSOCIATIVE_RECALL_TERMS_VERSION)
      throw new Error('associativeRecall:version');
    if (a.variant !== undefined && a.variant !== 'facts' && a.variant !== 'thought')
      throw new Error('associativeRecall:variant');
    if (terms.memory === undefined) throw new Error('associativeRecall:needs-memory');
  }
  if (terms.experienceGraph !== undefined) {
    const g = terms.experienceGraph;
    if (!isRecord(g) || g.version !== EXPERIENCE_GRAPH_TERMS_VERSION)
      throw new Error('experienceGraph:version');
    if (terms.memory === undefined) throw new Error('experienceGraph:needs-memory');
  }
  if (terms.spontaneousRecall !== undefined) {
    const s = terms.spontaneousRecall;
    if (!isRecord(s) || s.version !== SPONTANEOUS_RECALL_TERMS_VERSION)
      throw new Error('spontaneousRecall:version');
    if (s.variant !== undefined && s.variant !== 'facts' && s.variant !== 'thought')
      throw new Error('spontaneousRecall:variant');
    if (terms.memory === undefined) throw new Error('spontaneousRecall:needs-memory');
    if (terms.experienceGraph === undefined)
      throw new Error('spontaneousRecall:needs-experience-graph');
  }
  if (terms.outwork !== undefined) assertOutworkTerms(terms.outwork);
  if (terms.onlineTrade !== undefined) assertOnlineTradeTerms(terms.onlineTrade);
  if (terms.habits !== undefined && terms.units === undefined)
    throw new Error('habits:needs-units');
}

function assertPassersBy(terms: PassersByTerms): void {
  const fail = (detail: string): never => {
    throw new Error(`passersBy:${detail}`);
  };
  if (!isRecord(terms) || terms.version !== PASSERS_BY_VERSION) fail('version');
  if (!Array.isArray(terms.meals) || terms.meals.length === 0) fail('meals');
  const times = new Set<string>();
  for (const meal of terms.meals) {
    if (typeof meal.at !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/u.test(meal.at)) fail('at');
    if (times.has(meal.at)) fail(`duplicate-meal:${meal.at}`);
    times.add(meal.at);
    if (
      !Number.isSafeInteger(meal.diners) ||
      meal.diners < 0 ||
      meal.diners > 1000 ||
      (meal.diners === 0 && meal.visitors !== true)
    )
      fail(`diners:${meal.at}`);
    if (meal.visitors !== undefined && meal.visitors !== true) fail(`visitors:${meal.at}`);
    if (!Array.isArray(meal.menu) || meal.menu.length === 0) fail(`menu:${meal.at}`);
    for (const dish of meal.menu)
      if (!name(dish.commodity) || !positiveInteger(dish.maxUnitPrice))
        fail(`dish:${meal.at}:${String(dish.commodity)}`);
  }
}

/** Goods the passers-by clause names (for the definition's cross-part check). */
export function passersByGoods(terms: Gen2Terms | undefined): string[] {
  return [
    ...new Set([
      ...(terms?.passersBy?.meals ?? []).flatMap((meal) => meal.menu.map((d) => d.commodity)),
      ...marketCalendarGoods(terms?.marketCalendar),
      ...(terms?.needs?.categories ?? []).flatMap((category) =>
        category.requirement.preferredDefinitionId === undefined
          ? []
          : [category.requirement.preferredDefinitionId],
      ),
      ...(terms?.standingCrops?.crops ?? []).map((crop) => crop.commodity),
      ...Object.keys(terms?.perishables?.dailyLoss ?? {}),
      ...Object.keys(terms?.goodsCover ?? {}),
      ...(terms?.ebikes === undefined ? [] : [terms.ebikes.commodity]),
    ]),
  ];
}

function assertLivingNeeds(terms: LivingNeedsTerms): void {
  const fail = (detail: string): never => {
    throw new Error(`needs:${detail}`);
  };
  if (!isRecord(terms) || terms.version !== LIVING_NEEDS_VERSION) fail('version');
  if (!Array.isArray(terms.categories) || terms.categories.length === 0) fail('categories');
  const ids = new Set<string>();
  for (const category of terms.categories) {
    if (!name(category.id) || ids.has(category.id)) fail(`id:${String(category.id)}`);
    ids.add(category.id);
    if (!name(category.label)) fail(`label:${category.id}`);
    try {
      assertRequirement(category.requirement);
    } catch (error) {
      fail(`requirement:${category.id}:${error instanceof Error ? error.message : String(error)}`);
    }
    if (category.scope !== 'person' && category.scope !== 'household') fail(`scope:${category.id}`);
  }
}

function assertOpeningTenure(terms: OpeningTenureTerms): void {
  const fail = (detail: string): never => {
    throw new Error(`tenure:${detail}`);
  };
  if (!isRecord(terms) || terms.version !== OPENING_TENURE_VERSION) fail('version');
  const parcels = new Set<string>();
  for (const title of terms.titles) {
    if (!isName(title.parcelId) || !isName(title.holderId)) fail('title');
    if (parcels.has(title.parcelId)) fail(`duplicate-title:${title.parcelId}`);
    parcels.add(title.parcelId);
  }
  const let_ = new Set<string>();
  for (const { enterpriseId, placeId, firstDueAt, until } of terms.townLeases) {
    if (!isName(enterpriseId) || !isName(placeId) || let_.has(placeId)) fail('town-lease');
    let_.add(placeId);
    if (!nonNegative(firstDueAt) || !(until >= firstDueAt && until > 0))
      fail(`town-lease-term:${placeId}`);
  }
  const ids = new Set<string>();
  for (const t of terms.tenancies) {
    if (!isName(t.id) || ids.has(t.id)) fail('tenancy-id');
    ids.add(t.id);
    if (!isName(t.landlordId) || !isName(t.tenantId) || t.landlordId === t.tenantId)
      fail(`tenancy-parties:${t.id}`);
    if (!isName(t.parcelId) || !isName(t.locationId)) fail(`tenancy-home:${t.id}`);
    if (!terms.titles.some((x) => x.parcelId === t.parcelId && x.holderId === t.landlordId))
      fail(`tenancy-landlord-holds-no-title:${t.id}`);
    if (!positiveInteger(t.monthlyRent)) fail(`tenancy-rent:${t.id}`);
    if (!nonNegative(t.firstDueAt) || !(t.until > t.firstDueAt)) fail(`tenancy-term:${t.id}`);
    if (t.arrearsObligationId !== undefined && !isName(t.arrearsObligationId))
      fail(`tenancy-arrears:${t.id}`);
  }
}

function assertOpeningCircumstances(terms: OpeningCircumstancesTerms): void {
  const fail = (detail: string): never => {
    throw new Error(`circumstances:${detail}`);
  };
  versioned(terms, OPENING_CIRCUMSTANCES_VERSION, 'circumstances');
  const ids = new Set<string>();
  for (const obligation of terms.obligations) {
    if (!isName(obligation.contractId) || ids.has(obligation.contractId)) fail('obligation-id');
    ids.add(obligation.contractId);
    if (!(OPENING_OBLIGATION_KINDS as readonly string[]).includes(obligation.kind))
      fail(`obligation-kind:${obligation.contractId}`);
    if (!isName(obligation.debtorId) || !isName(obligation.creditorId))
      fail(`obligation-parties:${obligation.contractId}`);
    if (obligation.debtorId === obligation.creditorId)
      fail(`obligation-self:${obligation.contractId}`);
    if (!isMoney(obligation.principal)) fail(`obligation-principal:${obligation.contractId}`);
    if (
      !Number.isSafeInteger(obligation.interestRateBps) ||
      obligation.interestRateBps < 0 ||
      obligation.interestRateBps > 100_000
    )
      fail(`obligation-rate:${obligation.contractId}`);
    if (!isTime(obligation.dueAt) || obligation.dueAt === 0)
      fail(`obligation-due:${obligation.contractId}`);
    if (!isText(obligation.label)) fail(`obligation-label:${obligation.contractId}`);
  }
  for (const competition of terms.competitions) {
    if (!isName(competition.id) || ids.has(competition.id)) fail('competition-id');
    ids.add(competition.id);
    if (!(COMPETITION_KINDS as readonly string[]).includes(competition.kind))
      fail(`competition-kind:${competition.id}`);
    if (
      competition.contenderIds.length < 2 ||
      !competition.contenderIds.every(isName) ||
      new Set(competition.contenderIds).size !== competition.contenderIds.length
    )
      fail(`competition-contenders:${competition.id}`);
    if (!isText(competition.subject)) fail(`competition-subject:${competition.id}`);
    if (competition.placeId !== undefined && !isName(competition.placeId))
      fail(`competition-place:${competition.id}`);
  }
  const referenced = new Set<string>();
  for (const entry of terms.referenceIncomes) {
    if (!isName(entry.residentId) || referenced.has(entry.residentId)) fail('reference-resident');
    referenced.add(entry.residentId);
    if (typeof entry.monthlyIncome !== 'number' || !(entry.monthlyIncome >= 0))
      fail(`reference-income:${entry.residentId}`);
  }
  for (const dispute of terms.disputes) {
    if (!isName(dispute.id) || ids.has(dispute.id)) fail('dispute-id');
    ids.add(dispute.id);
    if (!isMoney(dispute.amount) || !isText(dispute.subject)) fail(`dispute-terms:${dispute.id}`);
    if (
      dispute.accounts.length < 2 ||
      !dispute.accounts.every((account) => isName(account.residentId) && isText(account.says))
    )
      fail(`dispute-accounts:${dispute.id}`);
  }
}

/** Every resident a gen2 part names (the definition checks they are founded). */
export function gen2ResidentReferences(terms: Gen2Terms): readonly string[] {
  const circumstances = terms.circumstances;
  if (circumstances === undefined) return [];
  return [
    ...circumstances.obligations.flatMap((entry) => [entry.debtorId, entry.creditorId]),
    ...circumstances.competitions.flatMap((entry) => entry.contenderIds),
    ...circumstances.referenceIncomes.map((entry) => entry.residentId),
    ...circumstances.disputes.flatMap((entry) =>
      entry.accounts.map((account) => account.residentId),
    ),
  ];
}

/** The proficiency step a person is at with `hours` of practice in a trade. */
export function proficiencyStep(
  terms: WorkProficiencyTerms,
  hours: number,
): WorkProficiencyTerms['steps'][number] {
  let step = terms.steps[0]!;
  for (const candidate of terms.steps) if (hours >= candidate.fromHours) step = candidate;
  return step;
}
