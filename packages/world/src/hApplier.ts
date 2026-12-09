/**
 * The Track H world-event appliers (`skill-tiers-v2`, `partnership-v1`, `credit-guarantee-v1`
 * and the enterprise `remind-only` lifecycle mode).
 *
 * Four optional slices are created only by their own facts, so a town with the features off — and
 * every v0/county-v1 journal — serializes byte-for-byte as before. The applier validates what it
 * records and folds it; it never decides who earns a tier, who may act for a firm or whether a firm
 * should close (AGENTS.md §1, §2).
 *
 * Money: partnership contributions and distributions are balanced domestic transfers (the event
 * carries the transaction); guarantee recourse moves the same amount from the guarantor's existing
 * balance to the creditor. Every move is checked to keep circulating money unchanged.
 *
 * `projection.ts` is not edited: this family registers itself in the central registry through
 * `worldAppliers.ts` (RFC §8).
 */
import {
  calculateCirculatingMoneyDelta,
  type AccountingTransaction,
  type EconomicAccountSector,
} from '@aivilization/economy';
import type { ApprenticeshipTerms, SkillTierV2QualificationFact } from '@aivilization/society';
import {
  apprenticeshipKey,
  assertApprenticeshipTermsV2,
  assertSkillTierV2Evidence,
  assertSkillTierV2QualificationFact,
  practiceKeyV2,
  type VocationalTrainingSession,
} from '@aivilization/society';
import type { PartnershipTerms } from '@aivilization/enterprise';
import { assertPartnershipTerms } from '@aivilization/enterprise';
import type { GuaranteeTerms } from '@aivilization/credit';
import { assertGuaranteeTerms, canViewGuarantee } from '@aivilization/credit';
import { registerWorldEventApplier } from './applierRegistry';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { cowSet } from './projectionDraft';

const EPSILON = 1e-9;

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/** Committed five-tier certificates, practice ledgers and vocational sessions. */
export type SkillTierV2ProjectionState = {
  readonly qualifications: Readonly<Record<string, SkillTierV2QualificationFact>>;
  readonly practiceHours: Readonly<Record<string, number>>;
  readonly trainingHours: Readonly<Record<string, number>>;
  readonly apprenticeships: Readonly<Record<string, ApprenticeshipTerms>>;
  readonly vocationalSessions: Readonly<Record<string, VocationalTrainingSession>>;
};

/** Committed partnership charters and distributions. */
export type PartnershipProjectionState = {
  readonly partnerships: Readonly<
    Record<
      string,
      {
        readonly enterpriseId: string;
        readonly members: readonly { readonly memberId: string; readonly profitShareBps: number }[];
        readonly terms?: PartnershipTerms;
      }
    >
  >;
  readonly distributions: readonly {
    readonly partnershipId: string;
    readonly enterpriseId: string;
    readonly total: number;
    readonly shares: readonly { readonly memberId: string; readonly amount: number }[];
    readonly at: number;
  }[];
};

/** Committed guarantees and their recourse facts. */
export type GuaranteeProjectionState = {
  readonly guarantees: Readonly<Record<string, GuaranteeTerms>>;
  readonly recourses: readonly {
    readonly guaranteeId: string;
    readonly contractId: string;
    readonly debtorId: string;
    readonly guarantorId: string;
    readonly creditorId: string;
    readonly amount: number;
    readonly at: number;
  }[];
};

/** Private low-cash reminders and the last instant each firm was reminded. */
export type LowCashReminderProjectionState = {
  readonly reminders: Readonly<
    Record<
      string,
      {
        readonly enterpriseId: string;
        readonly ownerAgentId: string;
        readonly at: number;
        readonly balance: number;
        readonly threshold: number;
      }
    >
  >;
  readonly lastRemindedAt: Readonly<Record<string, number>>;
};

/** The optional Track H slices; absence is the feature-off state. */
export type HProjectionSlice = {
  readonly w2aSkillTiersV2?: SkillTierV2ProjectionState;
  readonly w2aPartnerships?: PartnershipProjectionState;
  readonly w2aGuarantees?: GuaranteeProjectionState;
  readonly w2aLowCashReminders?: LowCashReminderProjectionState;
};

export type HProjection = WorldProjection & HProjectionSlice;

const asH = (projection: WorldProjection): HProjection => projection;

const emptySkillTiersV2 = (): SkillTierV2ProjectionState => ({
  qualifications: {},
  practiceHours: {},
  trainingHours: {},
  apprenticeships: {},
  vocationalSessions: {},
});

const emptyPartnerships = (): PartnershipProjectionState => ({
  partnerships: {},
  distributions: [],
});

const emptyGuarantees = (): GuaranteeProjectionState => ({ guarantees: {}, recourses: [] });

const emptyReminders = (): LowCashReminderProjectionState => ({
  reminders: {},
  lastRemindedAt: {},
});

/** The committed five-tier slice, or `undefined` while the feature has produced no fact. */
export function skillTierV2ProjectionOf(
  projection: WorldProjection,
): SkillTierV2ProjectionState | undefined {
  return asH(projection).w2aSkillTiersV2;
}

/** The committed partnership slice, or `undefined` while the feature has produced no fact. */
export function partnershipProjectionOf(
  projection: WorldProjection,
): PartnershipProjectionState | undefined {
  return asH(projection).w2aPartnerships;
}

/** The committed guarantee slice, or `undefined` while the feature has produced no fact. */
export function guaranteeProjectionOf(
  projection: WorldProjection,
): GuaranteeProjectionState | undefined {
  return asH(projection).w2aGuarantees;
}

/** The committed reminder slice, or `undefined` while the feature has produced no fact. */
export function lowCashReminderProjectionOf(
  projection: WorldProjection,
): LowCashReminderProjectionState | undefined {
  return asH(projection).w2aLowCashReminders;
}

/** Every guarantee visible to one viewer: only contracts that viewer is a party to. */
export function guaranteesVisibleTo(
  projection: WorldProjection,
  viewerId: string,
): readonly GuaranteeTerms[] {
  const state = guaranteeProjectionOf(projection);
  if (state === undefined) return [];
  return Object.values(state.guarantees)
    .filter((terms) => canViewGuarantee(terms, viewerId))
    .sort((left, right) =>
      left.guaranteeId < right.guaranteeId ? -1 : left.guaranteeId > right.guaranteeId ? 1 : 0,
    );
}

/** Every low-cash reminder visible to one viewer: only reminders for firms that viewer owns. */
export function lowCashRemindersVisibleTo(
  projection: WorldProjection,
  viewerId: string,
): readonly LowCashReminderProjectionState['reminders'][string][] {
  const state = lowCashReminderProjectionOf(projection);
  if (state === undefined) return [];
  return Object.values(state.reminders).filter((reminder) => reminder.ownerAgentId === viewerId);
}

function qualificationKey(fact: SkillTierV2QualificationFact): string {
  return JSON.stringify([fact.residentId, fact.industryTag, fact.tier, fact.earnedAt, fact.origin]);
}

function applyApprenticeshipAgreed(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'ApprenticeshipAgreed' }>,
): WorldProjection {
  const payload = event.payload;
  assertApprenticeshipTermsV2(payload.terms);
  if (!isName(payload.apprenticeshipId)) throw new Error('h-apprenticeship:id');
  if (!isTime(payload.at)) throw new Error('h-apprenticeship:at');
  if (payload.apprenticeshipId !== apprenticeshipKey(payload.terms))
    throw new Error('h-apprenticeship:id-mismatch');
  const state = skillTierV2ProjectionOf(projection) ?? emptySkillTiersV2();
  if (state.apprenticeships[payload.apprenticeshipId] !== undefined)
    throw new Error(`h-apprenticeship:duplicate:${payload.apprenticeshipId}`);
  const next: HProjection = {
    ...projection,
    w2aSkillTiersV2: {
      ...state,
      apprenticeships: {
        ...state.apprenticeships,
        [payload.apprenticeshipId]: structuredClone(payload.terms),
      },
    },
  };
  return next;
}

function applyPracticeV2(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'SkillTierPracticeV2Recorded' }>,
): WorldProjection {
  const payload = event.payload;
  if (!isName(payload.residentId) || !isName(payload.industryTag))
    throw new Error('h-skill-tier:practice-identity');
  if (!isFinite(payload.hours) || payload.hours <= 0)
    throw new Error('h-skill-tier:practice-hours');
  if (!isTime(payload.at) || !isFinite(payload.accumulatedHours) || payload.accumulatedHours <= 0)
    throw new Error('h-skill-tier:practice-time');
  const state = skillTierV2ProjectionOf(projection) ?? emptySkillTiersV2();
  const key = practiceKeyV2(payload.residentId, payload.industryTag);
  const previous = state.practiceHours[key] ?? 0;
  if (Math.abs(previous + payload.hours - payload.accumulatedHours) > EPSILON)
    throw new Error('h-skill-tier:practice-total');
  let trainingHours = state.trainingHours;
  if (payload.apprenticeshipId !== undefined) {
    if (!isName(payload.apprenticeshipId)) throw new Error('h-skill-tier:apprenticeship-id');
    const counted = payload.countedTrainingHours;
    if (counted === undefined || !isFinite(counted) || counted < 0)
      throw new Error('h-skill-tier:counted-hours');
    if (payload.masterPresent === false && counted !== 0)
      throw new Error('h-skill-tier:absent-master-counted');
    if (payload.masterPresent !== true && payload.masterPresent !== false)
      throw new Error('h-skill-tier:master-present');
    const previousTraining = state.trainingHours[payload.apprenticeshipId] ?? 0;
    const accumulated = payload.accumulatedTrainingHours;
    if (accumulated === undefined || !isFinite(accumulated) || accumulated < 0)
      throw new Error('h-skill-tier:training-total');
    if (Math.abs(previousTraining + counted - accumulated) > EPSILON)
      throw new Error('h-skill-tier:training-total-mismatch');
    trainingHours = { ...state.trainingHours, [payload.apprenticeshipId]: accumulated };
  }
  const next: HProjection = {
    ...projection,
    w2aSkillTiersV2: {
      ...state,
      practiceHours: { ...state.practiceHours, [key]: payload.accumulatedHours },
      trainingHours,
    },
  };
  return next;
}

function addQualification(
  state: SkillTierV2ProjectionState,
  fact: SkillTierV2QualificationFact,
): SkillTierV2ProjectionState {
  assertSkillTierV2QualificationFact(fact);
  const key = qualificationKey(fact);
  if (state.qualifications[key] !== undefined)
    throw new Error(`h-skill-tier:duplicate-qualification:${key}`);
  return {
    ...state,
    qualifications: { ...state.qualifications, [key]: structuredClone(fact) },
  };
}

function applyCertificateV2(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'SkillTierCertificateV2Granted' }>,
): WorldProjection {
  const payload = event.payload;
  assertSkillTierV2Evidence(payload.evidence);
  if (payload.evidence.kind !== payload.qualification.origin)
    throw new Error('h-skill-tier:evidence-mismatch');
  const state = skillTierV2ProjectionOf(projection) ?? emptySkillTiersV2();
  const next: HProjection = {
    ...projection,
    w2aSkillTiersV2: addQualification(state, payload.qualification),
  };
  return next;
}

function applyVocationalTraining(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'VocationalTrainingCompleted' }>,
): WorldProjection {
  const payload = event.payload;
  const session = payload;
  if (
    !isName(session.sessionId) ||
    !isName(session.classroomId) ||
    !isName(session.traineeId) ||
    !isName(session.industryTag) ||
    !isFinite(session.hours) ||
    session.hours <= 0 ||
    !isFinite(session.fee) ||
    session.fee < 0 ||
    !isTime(session.at)
  )
    throw new Error('h-skill-tier:vocational-session');
  let state = skillTierV2ProjectionOf(projection) ?? emptySkillTiersV2();
  if (state.vocationalSessions[session.sessionId] !== undefined)
    throw new Error(`h-skill-tier:duplicate-session:${session.sessionId}`);
  let next = projection;
  if (payload.transaction !== undefined) {
    if (
      Math.abs(payload.transaction.entries.reduce((sum, entry) => sum + entry.amount, 0)) > EPSILON
    )
      throw new Error('h-skill-tier:vocational-fee-unbalanced');
    next = applyBalancedTransactionH(next, payload.transaction, 'vocational-training-fee');
  }
  const record: VocationalTrainingSession = {
    sessionId: session.sessionId,
    classroomId: session.classroomId,
    traineeId: session.traineeId,
    industryTag: session.industryTag,
    tier: session.tier,
    hours: session.hours,
    fee: session.fee,
    at: session.at,
  };
  state = {
    ...state,
    vocationalSessions: { ...state.vocationalSessions, [record.sessionId]: record },
  };
  if (payload.qualification !== undefined) {
    if (payload.qualification.origin !== 'vocational')
      throw new Error('h-skill-tier:vocational-origin');
    state = addQualification(state, payload.qualification);
  }
  const completed: HProjection = { ...next, w2aSkillTiersV2: state };
  return completed;
}

function applySkillTierV2Event(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type === 'ApprenticeshipAgreed') return applyApprenticeshipAgreed(projection, event);
  if (event.type === 'SkillTierPracticeV2Recorded') return applyPracticeV2(projection, event);
  if (event.type === 'SkillTierCertificateV2Granted') return applyCertificateV2(projection, event);
  if (event.type === 'VocationalTrainingCompleted')
    return applyVocationalTraining(projection, event);
  return undefined;
}

function creditAccountH(
  projection: WorldProjection,
  sector: EconomicAccountSector,
  ownerId: string,
  amount: number,
  where: string,
): WorldProjection {
  if (Math.abs(amount) <= EPSILON) return projection;
  if (sector === 'agent') {
    const agent = projection.agents[ownerId];
    if (agent === undefined) throw new Error(`h-unknown-agent:${where}:${ownerId}`);
    if (agent.balance + amount < -EPSILON) throw new Error(`h-agent-overdrawn:${where}:${ownerId}`);
    return {
      ...projection,
      agents: cowSet('agents', projection.agents, ownerId, {
        ...agent,
        balance: agent.balance + amount,
      }),
    };
  }
  if (sector === 'enterprise') {
    const enterprise = projection.enterprises[ownerId];
    if (enterprise === undefined) throw new Error(`h-unknown-enterprise:${where}:${ownerId}`);
    if (enterprise.balance + amount < -EPSILON)
      throw new Error(`h-enterprise-overdrawn:${where}:${ownerId}`);
    return {
      ...projection,
      enterprises: cowSet('enterprises', projection.enterprises, ownerId, {
        ...enterprise,
        balance: enterprise.balance + amount,
      }),
    };
  }
  if (sector === 'treasury') {
    const treasury = (projection.treasury ?? 0) + amount;
    if (treasury < -EPSILON) throw new Error(`h-treasury-overdrawn:${where}`);
    return { ...projection, treasury };
  }
  throw new Error(`h-unsupported-account:${where}:${sector}`);
}

function applyBalancedTransactionH(
  projection: WorldProjection,
  transaction: AccountingTransaction,
  where: string,
): WorldProjection {
  if (Math.abs(calculateCirculatingMoneyDelta(transaction)) > EPSILON)
    throw new Error(`h-transaction-moves-supply:${where}`);
  let next = projection;
  for (const entry of transaction.entries) {
    const sector = entry.account.sector;
    const prefix = `${sector}:`;
    if (!entry.account.accountId.startsWith(prefix))
      throw new Error(`h-account-prefix:${where}:${entry.account.accountId}`);
    const ownerId = entry.account.accountId.slice(prefix.length);
    if (!isName(ownerId)) throw new Error(`h-account-owner:${where}`);
    next = creditAccountH(next, sector, ownerId, entry.amount, where);
  }
  return next;
}

function applyPartnershipFormed(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'PartnershipFormed' }>,
): WorldProjection {
  const payload = event.payload;
  if (!isName(payload.enterpriseId) || !isName(payload.partnershipId))
    throw new Error('h-partnership:identity');
  if (!isTime(payload.at)) throw new Error('h-partnership:at');
  if (payload.members.length < 2) throw new Error('h-partnership:members');
  if (payload.terms !== undefined) assertPartnershipTerms(payload.terms);
  const state = partnershipProjectionOf(projection) ?? emptyPartnerships();
  if (state.partnerships[payload.partnershipId] !== undefined)
    throw new Error(`h-partnership:duplicate:${payload.partnershipId}`);
  const mappedMembers = payload.members.map((member) => ({
    memberId: member.memberId,
    profitShareBps: member.profitShareBps,
  }));
  const next: HProjection = {
    ...projection,
    w2aPartnerships: {
      ...state,
      partnerships: {
        ...state.partnerships,
        [payload.partnershipId]: {
          enterpriseId: payload.enterpriseId,
          members: mappedMembers,
          ...(payload.terms === undefined ? {} : { terms: structuredClone(payload.terms) }),
        },
      },
    },
  };
  return next;
}

function applyPartnershipContribution(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'PartnershipContributionTransferred' }>,
): WorldProjection {
  const payload = event.payload;
  if (!isName(payload.enterpriseId) || !isName(payload.partnershipId))
    throw new Error('h-partnership:contribution-identity');
  if (!isTime(payload.at)) throw new Error('h-partnership:contribution-at');
  if (partnershipProjectionOf(projection)?.partnerships[payload.partnershipId] === undefined)
    throw new Error(`h-partnership:unknown:${payload.partnershipId}`);
  return applyBalancedTransactionH(projection, payload.transaction, 'partnership-contribution');
}

function applyPartnershipDistribution(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'PartnershipProfitDistributed' }>,
): WorldProjection {
  const payload = event.payload;
  if (!isName(payload.enterpriseId) || !isName(payload.partnershipId))
    throw new Error('h-partnership:distribution-identity');
  if (!isTime(payload.at)) throw new Error('h-partnership:distribution-at');
  if (!isFinite(payload.total) || payload.total <= 0)
    throw new Error('h-partnership:distribution-total');
  const shares = payload.shares;
  if (shares.length === 0) throw new Error('h-partnership:distribution-shares');
  const sum = shares.reduce((total, share) => total + share.amount, 0);
  if (Math.abs(sum - payload.total) > EPSILON) throw new Error('h-partnership:shares-do-not-sum');
  for (const share of shares)
    if (!isName(share.memberId) || !isFinite(share.amount) || share.amount < 0)
      throw new Error('h-partnership:distribution-share');
  const state = partnershipProjectionOf(projection) ?? emptyPartnerships();
  const partnership = state.partnerships[payload.partnershipId];
  if (partnership === undefined) throw new Error(`h-partnership:unknown:${payload.partnershipId}`);
  for (const share of shares)
    if (!partnership.members.some((member) => member.memberId === share.memberId))
      throw new Error(`h-partnership:unknown-member:${share.memberId}`);
  const paid = applyBalancedTransactionH(
    projection,
    payload.transaction,
    'partnership-distribution',
  );
  const nextState = partnershipProjectionOf(paid) ?? emptyPartnerships();
  const distributed: HProjection = {
    ...paid,
    w2aPartnerships: {
      ...nextState,
      distributions: [
        ...nextState.distributions,
        {
          partnershipId: payload.partnershipId,
          enterpriseId: payload.enterpriseId,
          total: payload.total,
          shares: shares.map((share) => ({ ...share })),
          at: payload.at,
        },
      ],
    },
  };
  return distributed;
}

function applyPartnershipEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type === 'PartnershipFormed') return applyPartnershipFormed(projection, event);
  if (event.type === 'PartnershipContributionTransferred')
    return applyPartnershipContribution(projection, event);
  if (event.type === 'PartnershipProfitDistributed')
    return applyPartnershipDistribution(projection, event);
  return undefined;
}

function applyGuaranteeGiven(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'GuaranteeGiven' }>,
): WorldProjection {
  const payload = event.payload;
  if (payload.change !== 'given') throw new Error('h-guarantee:given-change');
  if (payload.terms === undefined) throw new Error('h-guarantee:given-terms-missing');
  assertGuaranteeTerms(payload.terms);
  if (payload.guaranteeId !== payload.terms.guaranteeId) throw new Error('h-guarantee:id-mismatch');
  if (payload.contractId !== payload.terms.contractId)
    throw new Error('h-guarantee:contract-mismatch');
  const state = guaranteeProjectionOf(projection) ?? emptyGuarantees();
  if (state.guarantees[payload.guaranteeId] !== undefined)
    throw new Error(`h-guarantee:duplicate:${payload.guaranteeId}`);
  const next: HProjection = {
    ...projection,
    w2aGuarantees: {
      ...state,
      guarantees: {
        ...state.guarantees,
        [payload.guaranteeId]: structuredClone(payload.terms),
      },
    },
  };
  return next;
}

function applyGuaranteeRecourse(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'GuaranteeRecourseTaken' }>,
): WorldProjection {
  const payload = event.payload;
  if (payload.change !== 'recourse') throw new Error('h-guarantee:recourse-change');
  if (!isFinite(payload.amount) || payload.amount <= 0)
    throw new Error('h-guarantee:recourse-amount');
  if (!isTime(payload.at)) throw new Error('h-guarantee:recourse-at');
  const state = guaranteeProjectionOf(projection) ?? emptyGuarantees();
  const terms = state.guarantees[payload.guaranteeId];
  if (terms === undefined) throw new Error(`h-guarantee:unknown:${payload.guaranteeId}`);
  if (payload.contractId !== terms.contractId) throw new Error('h-guarantee:contract-mismatch');
  const taken = state.recourses
    .filter((record) => record.guaranteeId === payload.guaranteeId)
    .reduce((sum, record) => sum + record.amount, 0);
  if (taken + payload.amount - terms.maxAmount > EPSILON)
    throw new Error('h-guarantee:recourse-above-cap');
  const moved = applyBalancedTransactionH(
    projection,
    {
      transactionId: `${payload.guaranteeId}:recourse:${payload.at}`,
      reason: 'guarantee-recourse',
      entries: [
        {
          account: accountForH(projection, terms.guarantorId),
          amount: -payload.amount,
        },
        {
          account: accountForH(projection, terms.creditorId),
          amount: payload.amount,
        },
      ],
    },
    'guarantee-recourse',
  );
  const nextState = guaranteeProjectionOf(moved) ?? emptyGuarantees();
  const recorded: HProjection = {
    ...moved,
    w2aGuarantees: {
      ...nextState,
      recourses: [
        ...nextState.recourses,
        {
          guaranteeId: payload.guaranteeId,
          contractId: payload.contractId,
          debtorId: terms.debtorId,
          guarantorId: terms.guarantorId,
          creditorId: terms.creditorId,
          amount: payload.amount,
          at: payload.at,
        },
      ],
    },
  };
  return recorded;
}

function accountForH(
  projection: WorldProjection,
  ownerId: string,
): { readonly accountId: string; readonly sector: EconomicAccountSector } {
  if (projection.agents[ownerId] !== undefined)
    return { accountId: `agent:${ownerId}`, sector: 'agent' };
  if (projection.enterprises[ownerId] !== undefined)
    return { accountId: `enterprise:${ownerId}`, sector: 'enterprise' };
  if (ownerId === 'treasury') return { accountId: 'treasury:treasury', sector: 'treasury' };
  throw new Error(`h-guarantee-creditor-unknown:${ownerId}`);
}

function applyGuaranteeEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type === 'GuaranteeGiven') return applyGuaranteeGiven(projection, event);
  if (event.type === 'GuaranteeRecourseTaken') return applyGuaranteeRecourse(projection, event);
  return undefined;
}

function applyLowCashReminder(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'LowCashReminded' }>,
): WorldProjection {
  const payload = event.payload;
  if (!isName(payload.enterpriseId)) throw new Error('h-reminder:enterprise');
  if (!isTime(payload.at)) throw new Error('h-reminder:at');
  if (!isFinite(payload.balance) || !isFinite(payload.threshold))
    throw new Error('h-reminder:amounts');
  const enterprise = projection.enterprises[payload.enterpriseId];
  if (enterprise === undefined)
    throw new Error(`h-reminder:unknown-enterprise:${payload.enterpriseId}`);
  const state = lowCashReminderProjectionOf(projection) ?? emptyReminders();
  const next: HProjection = {
    ...projection,
    w2aLowCashReminders: {
      reminders: {
        ...state.reminders,
        [payload.enterpriseId]: {
          enterpriseId: payload.enterpriseId,
          ownerAgentId: enterprise.ownerAgentId,
          at: payload.at,
          balance: payload.balance,
          threshold: payload.threshold,
        },
      },
      lastRemindedAt: {
        ...state.lastRemindedAt,
        [payload.enterpriseId]: payload.at,
      },
    },
  };
  return next;
}

function applyLowCashEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type === 'LowCashReminded') return applyLowCashReminder(projection, event);
  return undefined;
}

/** The one Track H applier: returns `undefined` for every event another family owns. */
export function applyHProjectionEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  const skill = applySkillTierV2Event(projection, event);
  if (skill !== undefined) return skill;
  const partnership = applyPartnershipEvent(projection, event);
  if (partnership !== undefined) return partnership;
  const guarantee = applyGuaranteeEvent(projection, event);
  if (guarantee !== undefined) return guarantee;
  return applyLowCashEvent(projection, event);
}

// Registration is a side effect of importing this module; `worldAppliers.ts` imports it.
registerWorldEventApplier(applyHProjectionEvent);
