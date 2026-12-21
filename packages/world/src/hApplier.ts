/**
 * The Track H world-event appliers (`skill-tiers-v2`, `partnership-v1` and the enterprise
 * `remind-only` lifecycle mode).
 *
 * Three optional slices are created only by their own facts, so a town with the features off — and
 * every v0/county-v1 journal — serializes byte-for-byte as before. The applier validates what it
 * records and folds it; it never decides who earns a tier, who may act for a firm or whether a firm
 * should close (AGENTS.md §1, §2).
 *
 * Money: partnership contributions and distributions are balanced domestic transfers (the event
 * carries the transaction). Every move is checked to keep circulating money unchanged.
 *
 * `projection.ts` is not edited: this family registers itself in the central registry through
 * `worldAppliers.ts` (RFC §8).
 */
import {
  calculateCirculatingMoneyDelta,
  type AccountingTransaction,
  type EconomicAccountSector,
} from '@aivilization/economy';
import type { PartnershipTerms } from '@aivilization/enterprise';
type ApprenticeshipTerms = Readonly<Record<string, unknown>>;
type SkillTierV2QualificationFact = Readonly<Record<string, unknown>>;
type VocationalTrainingSession = Readonly<Record<string, unknown>>;
import { assertPartnershipTerms } from '@aivilization/enterprise';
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
        readonly dissolvedAt?: number;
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

/** The committed reminder slice, or `undefined` while the feature has produced no fact. */
export function lowCashReminderProjectionOf(
  projection: WorldProjection,
): LowCashReminderProjectionState | undefined {
  return asH(projection).w2aLowCashReminders;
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

function applyPartnershipDissolved(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'PartnershipDissolved' }>,
): WorldProjection {
  const payload = event.payload;
  if (!isName(payload.enterpriseId) || !isName(payload.partnershipId))
    throw new Error('h-partnership:dissolve-identity');
  if (!isTime(payload.at)) throw new Error('h-partnership:dissolve-at');
  if (!isFinite(payload.total) || payload.total < 0)
    throw new Error('h-partnership:dissolve-total');
  const state = partnershipProjectionOf(projection) ?? emptyPartnerships();
  const partnership = state.partnerships[payload.partnershipId];
  if (partnership === undefined) throw new Error(`h-partnership:unknown:${payload.partnershipId}`);
  if (partnership.dissolvedAt !== undefined)
    throw new Error(`h-partnership:already-dissolved:${payload.partnershipId}`);
  const paid =
    payload.transaction === undefined
      ? projection
      : applyBalancedTransactionH(projection, payload.transaction, 'partnership-dissolution');
  const nextState = partnershipProjectionOf(paid) ?? emptyPartnerships();
  const next: HProjection = {
    ...paid,
    w2aPartnerships: {
      ...nextState,
      partnerships: {
        ...nextState.partnerships,
        [payload.partnershipId]: {
          ...partnership,
          dissolvedAt: payload.at,
        },
      },
    },
  };
  return next;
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
  if (event.type === 'PartnershipDissolved') return applyPartnershipDissolved(projection, event);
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
  const partnership = applyPartnershipEvent(projection, event);
  if (partnership !== undefined) return partnership;
  return applyLowCashEvent(projection, event);
}
