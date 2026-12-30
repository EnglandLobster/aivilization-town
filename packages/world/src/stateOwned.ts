/**
 * `state-owned-v1`: town-owned public-utility enterprises (power, water, etc.).
 *
 * Separation of ownership and management:
 * - Ownership belongs to the town (`EnterpriseState.ownership === 'state-owned'`), not a private
 *   individual. The enterprise cannot be closed by its manager, cannot distribute private
 *   dividends, and is never liquidated or burned when its manager dies or emigrates.
 * - Daily operations (hiring, procurement, production line, counter pricing within the town's
 *   regulated band) remain with the town-appointed resident manager (`ownerAgentId`).
 * - Town governance (`set-state-owned`, via direct referendum or elected mayor) sets the
 *   appointed manager, the daily fiscal loss-coverage cap & cash floor, and the regulated retail
 *   price band `[minPrice, maxPrice]` for the enterprise's utility commodity.
 * - Daily fiscal loss coverage transfers real money (`treasury -> enterprise`) via a balanced
 *   domestic `AccountingTransaction` (zero change to `moneySupply`). When the treasury is
 *   insufficient, it pays what is available without overdraft or minting and records the unpaid
 *   shortfall (`unpaidSubsidyCents`) visibly for residents and town officials.
 */
import {
  assertMoneySupplyDelta,
  createMoneyTransfer,
  economicAccount,
  getSpotPrice,
  type AccountingTransaction,
} from '@aivilization/economy';
import {
  applyEnterpriseDomainEvent,
  DEFAULT_KEPT_UNITS,
  firmInherited,
  ENTERPRISE_OPERATING_POLICY_VERSION,
  isStateOwnedEnterprise,
  normalizeEnterpriseOperatingPolicy,
  type BuyFrom,
  type EnterpriseOperatingPolicy,
  type EnterpriseSkuPolicy,
} from '@aivilization/enterprise';
import {
  assertPublicStateOwnedTerms,
  PUBLIC_STATE_OWNED_PARAMETER_VERSION,
  PUBLIC_STATE_OWNED_BOUNDS,
  publicEqual,
  publicParameterRevision,
  type PublicParameterDecision,
  type PublicProposal,
  type PublicStateOwnedEnterpriseTerms,
  type PublicStateOwnedTerms,
} from '@aivilization/governance';
import {
  asAgentId,
  reasonOfError,
  refusalCodeOf,
  refusal,
  type RefusalReason,
} from '@aivilization/sim-core';
import type { EnterprisePartnersChangedPayload, WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { cowSet } from './projectionDraft';

export const STATE_OWNED_VERSION = 'state-owned-v1' as const;
export type StateOwnedVersion = typeof STATE_OWNED_VERSION;

export type HouseholdUtilityUsageTerms = {
  /** Daily units per home-size tier (`residentialTier >= 1`, coarse home baseline). */
  readonly baseDailyPerSize: number;
  /** Daily units per living occupant in the household. */
  readonly perOccupantDaily: number;
};

/** Default coarse daily household consumption rates when a town uses metered home utilities. */
export const DEFAULT_HOUSEHOLD_UTILITY_USAGE: Readonly<Record<string, HouseholdUtilityUsageTerms>> =
  {
    电: { baseDailyPerSize: 4, perOccupantDaily: 3 },
    水: { baseDailyPerSize: 0.5, perOccupantDaily: 0.5 },
  };

export type StateOwnedEnterpriseTerms = {
  readonly enterpriseId: string;
  readonly commodity: string;
  /** Regulated retail price range (cents/unit). */
  readonly minPrice: number;
  readonly maxPrice: number;
  /** Initial counter opening price (cents/unit), within `[minPrice, maxPrice]`. */
  readonly defaultPrice: number;
  /** Daily fiscal loss-coverage ceiling (cents/day) from town treasury. */
  readonly dailySubsidyCap: number;
  /** Operating cash floor (cents) the daily fiscal backstop restores up to. */
  readonly cashFloor: number;
  /** Minimum town continuity reserve (units across warehouse + shelf). */
  readonly minShelfTarget: number;
  /** Optional initial shelf units moved from opening inventory at founding. */
  readonly openingShelf?: number;
  /** Coarse daily household usage rates scaled to home size & living occupants. */
  readonly householdUsage?: HouseholdUtilityUsageTerms;
};

export type StateOwnedTerms = {
  readonly version: StateOwnedVersion;
  readonly enterprises: readonly StateOwnedEnterpriseTerms[];
};

export type StateOwnedEnterpriseRecord = {
  readonly enterpriseId: string;
  readonly commodity: string;
  readonly minPrice: number;
  readonly maxPrice: number;
  readonly defaultPrice: number;
  readonly dailySubsidyCap: number;
  readonly cashFloor: number;
  readonly minShelfTarget: number;
  readonly householdUsage?: HouseholdUtilityUsageTerms;
  readonly cumulativeSubsidyCents: number;
  readonly unpaidSubsidyCents: number;
  readonly lastSettledAt?: number;
  readonly lastChangedAt?: number;
  readonly lastChangedBy?: string;
};

export type StateOwnedWorldState = {
  readonly version: StateOwnedVersion;
  readonly enterprises: Readonly<Record<string, StateOwnedEnterpriseRecord>>;
};

export type StateOwnedSubsidySettledPayload = {
  readonly version: StateOwnedVersion;
  readonly enterpriseId: string;
  readonly at: number;
  readonly cashFloor: number;
  readonly dailySubsidyCap: number;
  readonly needed: number;
  readonly paid: number;
  readonly shortfall: number;
  readonly enterprisePreviousBalance: number;
  readonly enterpriseNextBalance: number;
  readonly treasuryPreviousBalance: number;
  readonly treasuryNextBalance: number;
  readonly transaction?: AccountingTransaction;
};

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isWhole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value);

/** Throws `state-owned:<detail>`. */
export function assertStateOwnedTerms(terms: StateOwnedTerms): void {
  const fail = (detail: string): never => {
    throw new Error(`state-owned:${detail}`);
  };
  if (terms === null || typeof terms !== 'object' || Array.isArray(terms)) fail('shape');
  if (terms.version !== STATE_OWNED_VERSION) fail('version');
  if (!Array.isArray(terms.enterprises) || terms.enterprises.length === 0) fail('enterprises');
  const seen = new Set<string>();
  for (const entry of terms.enterprises) {
    if (!isName(entry.enterpriseId) || seen.has(entry.enterpriseId))
      fail(`enterprise:${String(entry.enterpriseId)}`);
    seen.add(entry.enterpriseId);
    if (!isName(entry.commodity)) fail(`commodity:${entry.enterpriseId}`);
    if (
      !isWhole(entry.minPrice) ||
      entry.minPrice < 1 ||
      entry.minPrice > PUBLIC_STATE_OWNED_BOUNDS.maximumPrice
    )
      fail(`min-price:${entry.enterpriseId}`);
    if (
      !isWhole(entry.maxPrice) ||
      entry.maxPrice < entry.minPrice ||
      entry.maxPrice > PUBLIC_STATE_OWNED_BOUNDS.maximumPrice
    )
      fail(`max-price:${entry.enterpriseId}`);
    if (
      !isWhole(entry.defaultPrice) ||
      entry.defaultPrice < entry.minPrice ||
      entry.defaultPrice > entry.maxPrice
    )
      fail(`default-price:${entry.enterpriseId}`);
    if (
      !isWhole(entry.dailySubsidyCap) ||
      entry.dailySubsidyCap < 0 ||
      entry.dailySubsidyCap > PUBLIC_STATE_OWNED_BOUNDS.maximumDailySubsidyCap
    )
      fail(`subsidy-cap:${entry.enterpriseId}`);
    if (
      !isWhole(entry.cashFloor) ||
      entry.cashFloor < 0 ||
      entry.cashFloor > PUBLIC_STATE_OWNED_BOUNDS.maximumCashFloor
    )
      fail(`cash-floor:${entry.enterpriseId}`);
    if (!isWhole(entry.minShelfTarget) || entry.minShelfTarget < 0)
      fail(`min-shelf:${entry.enterpriseId}`);
    if (
      entry.openingShelf !== undefined &&
      (!isWhole(entry.openingShelf) || entry.openingShelf < 0)
    )
      fail(`opening-shelf:${entry.enterpriseId}`);
    if (entry.householdUsage !== undefined) {
      const { baseDailyPerSize, perOccupantDaily } = entry.householdUsage;
      if (
        typeof baseDailyPerSize !== 'number' ||
        !Number.isFinite(baseDailyPerSize) ||
        baseDailyPerSize < 0 ||
        typeof perOccupantDaily !== 'number' ||
        !Number.isFinite(perOccupantDaily) ||
        perOccupantDaily < 0
      ) {
        fail(`household-usage:${entry.enterpriseId}`);
      }
    }
  }
}

export function createInitialStateOwnedState(terms: StateOwnedTerms): StateOwnedWorldState {
  assertStateOwnedTerms(terms);
  return {
    version: STATE_OWNED_VERSION,
    enterprises: Object.fromEntries(
      terms.enterprises.map((entry) => [
        entry.enterpriseId,
        {
          enterpriseId: entry.enterpriseId,
          commodity: entry.commodity,
          minPrice: entry.minPrice,
          maxPrice: entry.maxPrice,
          defaultPrice: entry.defaultPrice,
          dailySubsidyCap: entry.dailySubsidyCap,
          cashFloor: entry.cashFloor,
          minShelfTarget: entry.minShelfTarget,
          ...(entry.householdUsage === undefined ? {} : { householdUsage: entry.householdUsage }),
          cumulativeSubsidyCents: 0,
          unpaidSubsidyCents: 0,
        } satisfies StateOwnedEnterpriseRecord,
      ]),
    ),
  };
}

type WorldProjectionWithStateOwned = WorldProjection & {
  readonly stateOwned?: StateOwnedWorldState;
};

/** Sidecar read of `state-owned-v1` state on `WorldProjection` (keeps `projection.ts` frozen). */
export function readStateOwnedState(projection: WorldProjection): StateOwnedWorldState | undefined {
  return (projection as WorldProjectionWithStateOwned).stateOwned;
}

/** Sidecar write of `state-owned-v1` state on `WorldProjection` (keeps `projection.ts` frozen). */
export function writeStateOwnedState(
  projection: WorldProjection,
  stateOwned: StateOwnedWorldState,
): WorldProjection {
  return { ...projection, stateOwned } as WorldProjectionWithStateOwned;
}

export function stateOwnedRecordOf(
  projection: WorldProjection,
  enterpriseId: string,
): StateOwnedEnterpriseRecord | undefined {
  return readStateOwnedState(projection)?.enterprises[enterpriseId];
}

/** Active state-owned utility enterprise supplying `carrier` (e.g. `power-station` for `电`), if any. */
export function stateOwnedSupplierForCarrier(
  projection: WorldProjection,
  carrier: string,
):
  | {
      readonly enterpriseId: string;
      readonly record: StateOwnedEnterpriseRecord;
      readonly enterprise: WorldProjection['enterprises'][string];
    }
  | undefined {
  const entries = Object.values(readStateOwnedState(projection)?.enterprises ?? {}).sort((a, b) =>
    a.enterpriseId.localeCompare(b.enterpriseId, 'en'),
  );
  for (const record of entries) {
    if (record.commodity !== carrier) continue;
    const enterprise = projection.enterprises[record.enterpriseId];
    if (
      enterprise !== undefined &&
      enterprise.status !== 'closed' &&
      isStateOwnedEnterprise(enterprise)
    ) {
      return { enterpriseId: record.enterpriseId, record, enterprise };
    }
  }
  return undefined;
}

/**
 * What a state-owned utility asks for a unit of what it supplies, over its counter and by the meter
 * alike: the price its manager set (else its counter's, else the opening one), within the band the
 * town sets.
 */
export function stateOwnedUnitPrice(
  projection: WorldProjection,
  record: StateOwnedEnterpriseRecord,
): number {
  const { enterpriseId, commodity, minPrice, maxPrice, defaultPrice } = record;
  const asked =
    projection.enterprises[enterpriseId]?.operatingPolicy?.skus[commodity]?.retailPriceCents ??
    Object.values(projection.residentCommerce?.offers ?? {}).find(
      (offer) =>
        offer.active &&
        offer.counter === true &&
        offer.sellerAccount?.kind === 'enterprise' &&
        offer.sellerAccount.id === enterpriseId &&
        offer.commodity === commodity,
    )?.unitPrice ??
    defaultPrice;
  return Math.min(maxPrice, Math.max(minPrice, asked));
}

/**
 * Regulated retail price enforcement for state-owned public utilities.
 * Returns a refusal reason when `unitPrice` (cents) falls outside `[minPrice, maxPrice]`.
 */
export function stateOwnedPriceRefusal(
  projection: WorldProjection,
  enterpriseId: string,
  commodity: string,
  unitPrice: number,
): RefusalReason | undefined {
  const enterprise = projection.enterprises[enterpriseId];
  if (enterprise === undefined || !isStateOwnedEnterprise(enterprise)) return undefined;
  const record = stateOwnedRecordOf(projection, enterpriseId);
  if (record === undefined || record.commodity !== commodity) return undefined;
  if (unitPrice < record.minPrice || unitPrice > record.maxPrice) {
    return refusal('state-owned-price-out-of-range', {
      minCents: record.minPrice,
      maxCents: record.maxPrice,
    });
  }
  return undefined;
}

/**
 * Who may be in charge of a firm of the town's: its grown-up staff, who took the work on themselves,
 * and the mayor, who answers for what the town owns.
 */
export function stateOwnedManagers(w: WorldProjection, enterpriseId: string): readonly string[] {
  const mayor = w.publicGovernance?.authority.offices?.seats['mayor']?.holder?.residentId;
  const staff = w.enterprises[enterpriseId]?.employeeAgentIds.map(String) ?? [];
  return [...new Set([...staff, ...(mayor === undefined ? [] : [mayor])])].filter(
    (id) =>
      w.agents[id] !== undefined && !['child', 'teen'].includes(w.agents[id].lifeStage ?? 'adult'),
  );
}

/**
 * Who runs a firm of the town's once whoever did has left it: one of its staff, else the mayor.
 * Undefined: there is nobody to leave it to.
 */
export function stateOwnedPassedOn(
  w: WorldProjection,
  enterpriseId: string,
): EnterprisePartnersChangedPayload | undefined {
  const now = String(w.enterprises[enterpriseId]!.ownerAgentId);
  const next = stateOwnedManagers(w, enterpriseId).find((id) => id !== now);
  if (next === undefined) return undefined;
  const { type: _type, ...change } = firmInherited([next]);
  void _type;
  return { enterpriseId, ...change };
}

/**
 * Protect a state-owned utility's continuity stock from being drained to the outside market.
 */
export function stateOwnedExportRefusal(
  projection: WorldProjection,
  enterpriseId: string,
  commodity: string,
  quantityToExport: number,
): RefusalReason | undefined {
  const enterprise = projection.enterprises[enterpriseId];
  if (enterprise === undefined || !isStateOwnedEnterprise(enterprise)) return undefined;
  const record = stateOwnedRecordOf(projection, enterpriseId);
  if (record === undefined || record.commodity !== commodity) return undefined;
  const shelf = Object.values(projection.residentCommerce?.offers ?? {})
    .filter(
      (offer) =>
        offer.active &&
        offer.counter === true &&
        offer.sellerAccount?.kind === 'enterprise' &&
        offer.sellerAccount.id === enterpriseId &&
        offer.commodity === commodity,
    )
    .reduce((sum, offer) => sum + (offer.shelf ?? 0), 0);
  const warehouse = enterprise.inventory[commodity] ?? 0;
  const remainingTotal = warehouse - quantityToExport + shelf;
  if (remainingTotal < record.minShelfTarget) {
    return refusal('state-owned-utility-reserve-protected', {
      minimum: record.minShelfTarget,
      commodity,
    });
  }
  return undefined;
}

/**
 * Validate a `set-state-owned` governance action (referendum or mayor act).
 */
export function decideStateOwnedAction(
  projection: WorldProjection,
  proposal: PublicProposal,
): PublicParameterDecision<PublicProposal['action']> {
  const action = proposal.action;
  if (action.kind !== 'set-state-owned') return { accepted: false, reason: 'state-owned:kind' };
  const proposals = projection.publicGovernance?.authority.proposals ?? {};
  const acts = projection.publicGovernance?.authority.offices?.acts;
  const expected = publicParameterRevision(proposals, 'set-state-owned', acts);
  if (action.expectedRevision !== expected)
    return { accepted: false, reason: 'state-owned:revision-mismatch' };
  try {
    assertPublicStateOwnedTerms(action.terms);
  } catch (error) {
    return {
      accepted: false,
      reason: refusalCodeOf(reasonOfError(error)),
    };
  }
  for (const [enterpriseId, terms] of Object.entries(action.terms.enterprises)) {
    const enterprise = projection.enterprises[enterpriseId];
    if (
      enterprise === undefined ||
      enterprise.status === 'closed' ||
      stateOwnedRecordOf(projection, enterpriseId) === undefined
    )
      return { accepted: false, reason: 'state-owned:not-registered' };
    if (
      terms.managerAgentId !== String(enterprise.ownerAgentId) &&
      !stateOwnedManagers(projection, enterpriseId).includes(terms.managerAgentId)
    )
      return { accepted: false, reason: refusal('state-owned:manager-from-outside') };
  }
  return { accepted: true, action };
}

/** What the town has set for each of its enterprises, as they stand now. */
export function standingStateOwnedTerms(w: WorldProjection): PublicStateOwnedTerms | undefined {
  const records = Object.values(readStateOwnedState(w)?.enterprises ?? {}).filter(
    ({ enterpriseId }) => w.enterprises[enterpriseId] !== undefined,
  );
  if (records.length === 0) return undefined;
  return {
    version: PUBLIC_STATE_OWNED_PARAMETER_VERSION,
    enterprises: Object.fromEntries(
      records.map(({ enterpriseId, dailySubsidyCap, cashFloor, minPrice, maxPrice }) => [
        enterpriseId,
        {
          managerAgentId: String(w.enterprises[enterpriseId]!.ownerAgentId),
          dailySubsidyCap,
          cashFloor,
          minPrice,
          maxPrice,
        },
      ]),
    ),
  };
}

/** Puts enacted `set-state-owned` terms into force: the band, the subsidy and who is in charge. */
export function applyStateOwnedGovernanceTerms(
  world: WorldProjection,
  { enterprises }: PublicStateOwnedTerms,
  at: number,
  actorId: string,
): WorldProjection {
  const before = standingStateOwnedTerms(world)?.enterprises;
  return Object.entries(enterprises)
    .filter(([enterpriseId, terms]) => !publicEqual(terms, before?.[enterpriseId]))
    .reduce((w, [enterpriseId, terms]) => withTermsOf(w, enterpriseId, terms, at, actorId), world);
}

function withTermsOf(
  world: WorldProjection,
  enterpriseId: string,
  terms: PublicStateOwnedEnterpriseTerms,
  at: number,
  actorId: string,
): WorldProjection {
  const state = readStateOwnedState(world);
  const existing = state?.enterprises[enterpriseId];
  if (state === undefined || existing === undefined) return world;
  const { managerAgentId, dailySubsidyCap, cashFloor, minPrice, maxPrice } = terms;
  const clamped = (price: number) => Math.min(maxPrice, Math.max(minPrice, price));
  let next = writeStateOwnedState(world, {
    ...state,
    enterprises: {
      ...state.enterprises,
      [enterpriseId]: {
        ...existing,
        dailySubsidyCap,
        cashFloor,
        minPrice,
        maxPrice,
        defaultPrice: clamped(existing.defaultPrice),
        lastChangedAt: at,
        lastChangedBy: actorId,
      },
    },
  });
  const enterprise = next.enterprises[enterpriseId];
  if (enterprise !== undefined && String(enterprise.ownerAgentId) !== managerAgentId)
    next = {
      ...next,
      enterprises: cowSet(
        'enterprises',
        next.enterprises,
        enterpriseId,
        applyEnterpriseDomainEvent(enterprise, firmInherited([managerAgentId])),
      ),
    };
  const commerce = next.residentCommerce;
  if (commerce === undefined) return next;
  // What is on its counter now is sold within the new band.
  const moved = Object.values(commerce.offers).filter(
    (offer) =>
      offer.active &&
      offer.sellerAccount?.kind === 'enterprise' &&
      offer.sellerAccount.id === enterpriseId &&
      offer.commodity === existing.commodity &&
      clamped(offer.unitPrice) !== offer.unitPrice,
  );
  return moved.length === 0
    ? next
    : {
        ...next,
        residentCommerce: {
          ...commerce,
          offers: {
            ...commerce.offers,
            ...Object.fromEntries(
              moved.map((offer) => [
                offer.id,
                { ...offer, unitPrice: clamped(offer.unitPrice), revision: offer.revision + 1 },
              ]),
            ),
          },
        },
      };
}

/**
 * Pure daily fiscal backstop calculation for one state-owned enterprise.
 * Returns `undefined` when no subsidy is due and no previous shortfall needs clearing.
 */
export function planStateOwnedDailySubsidy(input: {
  readonly projection: WorldProjection;
  readonly enterpriseId: string;
  readonly at: number;
  readonly transactionId: string;
}): StateOwnedSubsidySettledPayload | undefined {
  const record = stateOwnedRecordOf(input.projection, input.enterpriseId);
  const enterprise = input.projection.enterprises[input.enterpriseId];
  if (
    record === undefined ||
    enterprise === undefined ||
    enterprise.status === 'closed' ||
    !isStateOwnedEnterprise(enterprise)
  )
    return undefined;
  const currentBalance = Math.floor(enterprise.balance);
  const deficit = Math.max(0, record.cashFloor - currentBalance);
  const needed = Math.min(deficit, record.dailySubsidyCap);
  if (needed <= 0 && record.unpaidSubsidyCents <= 0) return undefined;
  const treasuryBefore = input.projection.treasury ?? 0;
  const availableTreasury = Math.floor(Math.max(0, treasuryBefore));
  const paid = Math.min(needed, availableTreasury);
  const shortfall = needed - paid;
  const transaction =
    paid > 0
      ? createMoneyTransfer({
          transactionId: input.transactionId,
          reason: `state-owned-subsidy:${input.enterpriseId}`,
          from: economicAccount('treasury', 'public-treasury'),
          to: economicAccount('enterprise', input.enterpriseId),
          amount: paid,
        })
      : undefined;
  return {
    version: STATE_OWNED_VERSION,
    enterpriseId: input.enterpriseId,
    at: input.at,
    cashFloor: record.cashFloor,
    dailySubsidyCap: record.dailySubsidyCap,
    needed,
    paid,
    shortfall,
    enterprisePreviousBalance: enterprise.balance,
    enterpriseNextBalance: enterprise.balance + paid,
    treasuryPreviousBalance: treasuryBefore,
    treasuryNextBalance: treasuryBefore - paid,
    ...(transaction === undefined ? {} : { transaction }),
  };
}

/** Projection applier for `StateOwnedSubsidySettled` (registered from `gen2DomainApplier.ts`). */
export function applyStateOwnedProjectionEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type !== 'StateOwnedSubsidySettled') return undefined;
  const p = event.payload;
  const state = readStateOwnedState(projection);
  if (state === undefined) throw new Error('state-owned-not-enabled');
  const record = state.enterprises[p.enterpriseId];
  const enterprise = projection.enterprises[p.enterpriseId];
  if (record === undefined || enterprise === undefined || !isStateOwnedEnterprise(enterprise)) {
    throw new Error(`state-owned-subsidy-unknown-enterprise:${p.enterpriseId}`);
  }
  if (p.paid < 0 || p.shortfall < 0 || p.paid + p.shortfall !== p.needed) {
    throw new Error('state-owned-subsidy-invalid-amounts');
  }
  let nextTreasury = projection.treasury ?? 0;
  let nextEnterprise = enterprise;
  if (p.paid > 0) {
    if (p.transaction === undefined) throw new Error('state-owned-subsidy-missing-transaction');
    assertMoneySupplyDelta({ transaction: p.transaction, moneySupplyDelta: 0 });
    if (nextTreasury + 1e-9 < p.paid) throw new Error('state-owned-subsidy-treasury-short');
    nextTreasury -= p.paid;
    nextEnterprise = applyEnterpriseDomainEvent(enterprise, {
      type: 'EnterpriseFunded',
      amount: p.paid,
    });
  }
  return writeStateOwnedState(
    {
      ...projection,
      ...(projection.treasury === undefined ? {} : { treasury: nextTreasury }),
      enterprises: cowSet('enterprises', projection.enterprises, p.enterpriseId, nextEnterprise),
    },
    {
      ...state,
      enterprises: {
        ...state.enterprises,
        [p.enterpriseId]: {
          ...record,
          cumulativeSubsidyCents: record.cumulativeSubsidyCents + p.paid,
          unpaidSubsidyCents: p.shortfall,
          lastSettledAt: p.at,
        },
      },
    },
  );
}

/**
 * Pure helper (`enterprise-policy-v1` + `state-owned-v1`): builds the default declarative
 * operating policy for a state-owned utility enterprise (e.g. water-works, power-station),
 * so Line 2 (`manifest.ts` and `restockCadence.ts`) can run state-owned supply continuity through
 * the exact same auto-restock engine as private firms.
 */
export function defaultStateOwnedOperatingPolicy(input: {
  readonly record: Pick<
    StateOwnedEnterpriseRecord,
    'commodity' | 'minPrice' | 'maxPrice' | 'defaultPrice' | 'minShelfTarget'
  >;
  readonly actorId: string;
  readonly at: number;
  readonly cashReserveCents?: number;
  readonly buyFrom?: BuyFrom;
  readonly maxBuyPriceCents?: number;
  readonly extraSkus?: Readonly<Record<string, EnterpriseSkuPolicy>>;
}): EnterpriseOperatingPolicy {
  const { record } = input;
  const clampedRetail = Math.min(record.maxPrice, Math.max(record.minPrice, record.defaultPrice));
  const primary: EnterpriseSkuPolicy = {
    commodity: record.commodity,
    retailPriceCents: clampedRetail,
    targetShelf: record.minShelfTarget,
    targetStock: record.minShelfTarget,
    ...(input.maxBuyPriceCents === undefined ? {} : { maxBuyPriceCents: input.maxBuyPriceCents }),
  };
  return normalizeEnterpriseOperatingPolicy({
    version: ENTERPRISE_OPERATING_POLICY_VERSION,
    updatedAt: input.at,
    updatedBy: asAgentId(input.actorId),
    cashReserveCents: input.cashReserveCents ?? 0,
    autoRestock: true,
    buyFrom: input.buyFrom ?? 'port-only',
    skus: {
      ...(input.extraSkus ?? {}),
      [record.commodity]: primary,
    },
  });
}

/**
 * Pure helper: installs default `EnterpriseOperatingPolicy` on every active state-owned utility
 * enterprise that does not yet have one (or overwrites when `replace: true`).
 */
export function withStateOwnedOperatingPolicies(
  projection: WorldProjection,
  at: number,
  options: { readonly replace?: boolean; readonly cashReserveCents?: number } = {},
): WorldProjection {
  const state = readStateOwnedState(projection);
  if (state === undefined) return projection;
  let next = projection;
  for (const [enterpriseId, record] of Object.entries(state.enterprises).sort(([a], [b]) =>
    a.localeCompare(b, 'en'),
  )) {
    const enterprise = next.enterprises[enterpriseId];
    if (enterprise === undefined || enterprise.status === 'closed') continue;
    if (enterprise.operatingPolicy !== undefined && options.replace !== true) continue;
    const policy = defaultStateOwnedOperatingPolicy({
      record,
      actorId: enterprise.ownerAgentId,
      at,
      ...(options.cashReserveCents === undefined
        ? {}
        : { cashReserveCents: options.cashReserveCents }),
    });
    const updated = applyEnterpriseDomainEvent(enterprise, {
      type: 'EnterpriseOperatingPolicyUpdated',
      policy,
    });
    next = {
      ...next,
      enterprises: cowSet('enterprises', next.enterprises, enterpriseId, updated),
    };
  }
  return next;
}

/**
 * Pure helper (`enterprise-policy-v1`): ensures every active opening enterprise with a bound
 * `productionRecipeId` (such as `timber-farm` or other private producers) starts with a valid
 * `operatingPolicy` covering its primary output SKU at reference price, to keep in all as much
 * of it as it opens with (none: what its counter holds), and `targetShelf` set so produced stock
 * automatically reaches its counter shelf. Owners/managers remain free to override anytime.
 */
export function withOpeningEnterpriseOperatingPolicies(
  projection: WorldProjection,
  at: number,
  options: {
    readonly recipes?: readonly {
      readonly id: string;
      readonly inputs?: Readonly<Record<string, number>>;
      readonly outputs: Readonly<Record<string, number>>;
    }[];
    readonly referencePricesCents?: Readonly<Record<string, number>>;
    readonly defaultTargetShelf?: number;
    readonly fallbackMarkup?: number;
  } = {},
): WorldProjection {
  const recipeById = new Map<
    string,
    {
      readonly id: string;
      readonly inputs?: Readonly<Record<string, number>>;
      readonly outputs: Readonly<Record<string, number>>;
    }
  >();
  for (const recipe of options.recipes ?? []) {
    recipeById.set(recipe.id, recipe);
  }
  const recipes = [...recipeById.values()];
  if (recipes.length === 0) return projection;
  const knownPrices = new Map<string, number>();
  for (const pool of Object.values(projection.marketPools)) {
    const spot = Math.round(getSpotPrice(pool));
    if (spot > 0 && !knownPrices.has(pool.commodity)) {
      knownPrices.set(pool.commodity, spot);
    }
  }
  for (const record of Object.values(readStateOwnedState(projection)?.enterprises ?? {})) {
    if (record.defaultPrice > 0 && !knownPrices.has(record.commodity)) {
      knownPrices.set(record.commodity, Math.round(record.defaultPrice));
    }
  }
  for (const enterprise of Object.values(projection.enterprises)) {
    for (const sku of Object.values(enterprise.operatingPolicy?.skus ?? {})) {
      if (
        sku.retailPriceCents !== undefined &&
        sku.retailPriceCents > 0 &&
        !knownPrices.has(sku.commodity)
      ) {
        knownPrices.set(sku.commodity, Math.round(sku.retailPriceCents));
      }
    }
  }
  for (const offer of Object.values(projection.residentCommerce?.offers ?? {})) {
    if (offer.kind === 'goods' && offer.commodity !== undefined && offer.unitPrice > 0) {
      if (!knownPrices.has(offer.commodity)) {
        knownPrices.set(offer.commodity, Math.round(offer.unitPrice));
      }
    }
  }
  for (const [commodity, explicitPrice] of Object.entries(options.referencePricesCents ?? {})) {
    if (Number.isFinite(explicitPrice) && explicitPrice > 0) {
      knownPrices.set(commodity, Math.round(explicitPrice));
    }
  }
  const fallbackMarkup =
    options.fallbackMarkup !== undefined &&
    Number.isFinite(options.fallbackMarkup) &&
    options.fallbackMarkup >= 0
      ? options.fallbackMarkup
      : 0.25;
  // Pass 1: derive missing output prices from recipes whose inputs are all priced.
  for (let pass = 0; pass <= recipes.length; pass += 1) {
    let changed = false;
    for (const recipe of recipes) {
      const inputEntries = Object.entries(recipe.inputs ?? {});
      if (inputEntries.length === 0) continue;
      if (inputEntries.some(([good]) => !knownPrices.has(good))) continue;
      const outputEntries = Object.entries(recipe.outputs);
      const outputUnits = outputEntries.reduce((sum, [, qty]) => sum + qty, 0);
      if (!(outputUnits > 0)) continue;
      const cost = inputEntries.reduce((sum, [good, qty]) => sum + knownPrices.get(good)! * qty, 0);
      const derived = Math.max(1, Math.round((cost * (1 + fallbackMarkup)) / outputUnits));
      for (const [outputGood] of outputEntries) {
        if (!knownPrices.has(outputGood)) {
          knownPrices.set(outputGood, derived);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  // Pass 2: if any output still lacks a price, derive a floor from whatever inputs are priced.
  for (const recipe of recipes) {
    const inputEntries = Object.entries(recipe.inputs ?? {});
    const outputEntries = Object.entries(recipe.outputs);
    if (outputEntries.every(([outputGood]) => knownPrices.has(outputGood))) continue;
    const outputUnits = outputEntries.reduce((sum, [, qty]) => sum + qty, 0);
    if (!(outputUnits > 0)) continue;
    const pricedCost = inputEntries.reduce((sum, [good, qty]) => {
      const price = knownPrices.get(good);
      return price === undefined ? sum : sum + price * qty;
    }, 0);
    if (!(pricedCost > 0)) continue;
    const derived = Math.max(1, Math.round((pricedCost * (1 + fallbackMarkup)) / outputUnits));
    for (const [outputGood] of outputEntries) {
      if (!knownPrices.has(outputGood)) {
        knownPrices.set(outputGood, derived);
      }
    }
  }
  const targetShelf = Math.max(1, Math.floor(options.defaultTargetShelf ?? DEFAULT_KEPT_UNITS));
  let next = projection;
  for (const enterpriseId of Object.keys(next.enterprises).sort((a, b) =>
    a.localeCompare(b, 'en'),
  )) {
    const enterprise = next.enterprises[enterpriseId];
    if (enterprise === undefined || enterprise.status !== 'active') continue;
    if (enterprise.productionRecipeId === undefined) continue;
    const recipe = recipeById.get(enterprise.productionRecipeId);
    const primaryOutput = recipe === undefined ? undefined : Object.keys(recipe.outputs)[0];
    if (primaryOutput === undefined) continue;
    const existing = enterprise.operatingPolicy;
    if (existing?.skus[primaryOutput] !== undefined) continue;
    const refPriceCents = knownPrices.get(primaryOutput);
    if (refPriceCents === undefined || refPriceCents <= 0) continue;
    const opened = Math.floor(enterprise.inventory[primaryOutput] ?? 0);
    const nextPolicy = normalizeEnterpriseOperatingPolicy({
      version: ENTERPRISE_OPERATING_POLICY_VERSION,
      updatedAt: existing?.updatedAt ?? at,
      updatedBy: existing?.updatedBy ?? enterprise.ownerAgentId,
      cashReserveCents: existing?.cashReserveCents ?? 0,
      autoRestock: existing?.autoRestock ?? true,
      buyFrom: existing?.buyFrom ?? 'town-first',
      ...(existing?.managerIds === undefined ? {} : { managerIds: existing.managerIds }),
      ...(existing?.pieceBonusPerBatchCents === undefined
        ? {}
        : { pieceBonusPerBatchCents: existing.pieceBonusPerBatchCents }),
      skus: {
        ...(existing?.skus ?? {}),
        [primaryOutput]: {
          commodity: primaryOutput,
          retailPriceCents: refPriceCents,
          targetShelf,
          ...(opened > 0 ? { targetStock: opened } : {}),
        },
      },
    });
    const updated = applyEnterpriseDomainEvent(enterprise, {
      type: 'EnterpriseOperatingPolicyUpdated',
      policy: nextPolicy,
    });
    next = {
      ...next,
      enterprises: cowSet('enterprises', next.enterprises, enterpriseId, updated),
    };
  }
  return next;
}
