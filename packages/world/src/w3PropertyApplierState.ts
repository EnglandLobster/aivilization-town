/**
 * The optional block Ⅱ world-projection slice and its balanced money application.
 *
 * `projection.ts` is never edited (RFC W3 §8): the slice is an optional `w3Property` key attached
 * the first time a block Ⅱ fact applies, exactly like the W2b sidecars. A town with the six keys
 * off never carries it, so its bytes and replay digest are unchanged.
 *
 * Money moves only as balanced domestic transactions between accounts that already exist: agents,
 * enterprises, the treasury, and the dedicated land fund (a `public-service` account inside the
 * money supply whose balance lives in this slice). No branch mints or destroys money.
 */
import {
  calculateCirculatingMoneyDelta,
  normalizeInventoryQuantity,
  type AccountingTransaction,
} from '@aivilization/economy';
import type { CompositeRegistryState, FormatLedgerState } from '@aivilization/knowledge';
type PatentLedgerState = Readonly<
  {
    byArtifact: Readonly<Record<string, string>>;
    licenses: Readonly<Record<string, unknown>>;
  } & Record<string, unknown>
>;
type FranchiseSignBoard = Readonly<Record<string, unknown>>;
import type { ConstructionLedger } from '@aivilization/materials';
import type { DevelopmentPermit, LandGrant, PropertyRegistryState } from '@aivilization/premises';
import type { WorldProjection } from './projection';
import { cowSet } from './projectionDraft';
import type { CompositeProducedPayload, ConstructionStartedPayload } from './w3PropertyEvents';

export type W3ConstructionState = {
  readonly open: Readonly<Record<string, ConstructionStartedPayload>>;
  readonly completed: Readonly<Record<string, ConstructionLedger>>;
  /** Material that became waste on completion, by commodity: the "坏东西" ledger. */
  readonly waste: Readonly<Record<string, number>>;
  /** Permit id -> the process it started; a permit covers one construction. */
  readonly usedPermits?: Readonly<Record<string, string>>;
};

export type W3CompositeProductionState = {
  readonly runs: Readonly<Record<string, CompositeProducedPayload>>;
};

export type W3PropertyState = {
  readonly composites?: CompositeRegistryState;
  readonly production?: W3CompositeProductionState;
  readonly patents?: PatentLedgerState;
  readonly formats?: FormatLedgerState;
  readonly signs?: FranchiseSignBoard;
  readonly permits?: Readonly<Record<string, DevelopmentPermit>>;
  readonly construction?: W3ConstructionState;
  readonly landGrants?: Readonly<Record<string, LandGrant>>;
  /** Land fund balances by fund id (the `public-service` account owner). */
  readonly landFunds?: Readonly<Record<string, number>>;
  readonly property?: PropertyRegistryState;
};

type WorldProjectionWithW3Property = WorldProjection & { readonly w3Property?: W3PropertyState };

/** The slice, or undefined on every town that never applied a block Ⅱ fact. */
export function readW3PropertyProjection(projection: WorldProjection): W3PropertyState | undefined {
  return (projection as WorldProjectionWithW3Property).w3Property;
}

/** The slice, or an empty one for a decision on a town that has not applied a fact yet. */
export function w3PropertyStateOf(projection: WorldProjection): W3PropertyState {
  return readW3PropertyProjection(projection) ?? {};
}

export function writeW3PropertyProjection(
  projection: WorldProjection,
  state: W3PropertyState,
): WorldProjection {
  return { ...projection, w3Property: state } as WorldProjectionWithW3Property;
}

const nonEmpty = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

/** The land-fund account a definition names (or the default `land-fund`). */
export const landFundAccount = (fundId: string) =>
  ({ accountId: `public-service:${fundId}`, sector: 'public-service' }) as const;

/**
 * Applies one balanced domestic transaction; throws when it would mint, burn or overdraw. The land
 * fund is credited inside the slice; every other entry lands on the projection's own balances.
 */
export function applyW3PropertyTransfer(
  projection: WorldProjection,
  transaction: AccountingTransaction,
  eventType: string,
): WorldProjection {
  // A judicial sale's title fact moves no money: the price already went into custody (W3.F).
  if (transaction.entries.length === 0) return projection;
  const delta = calculateCirculatingMoneyDelta(transaction);
  if (Math.abs(delta) > 1e-9) throw new Error(`w3-property-transfer-moves-supply:${eventType}`);
  let next = projection;
  for (const entry of transaction.entries) {
    if (entry.amount === 0) continue;
    next = creditAccount(
      next,
      entry.account.sector,
      entry.account.accountId,
      entry.amount,
      eventType,
    );
  }
  return next;
}

function creditAccount(
  projection: WorldProjection,
  sector: string,
  accountId: string,
  amount: number,
  eventType: string,
): WorldProjection {
  const ownerId = accountId.slice(sector.length + 1);
  if (!nonEmpty(ownerId)) throw new Error(`w3-property-account-missing:${eventType}`);
  if (sector === 'public-service') {
    const state = w3PropertyStateOf(projection);
    const funds = state.landFunds ?? {};
    const balance = (funds[ownerId] ?? 0) + amount;
    if (balance < -1e-9) throw new Error(`w3-land-fund-overdrawn:${eventType}:${ownerId}`);
    return writeW3PropertyProjection(projection, {
      ...state,
      landFunds: { ...funds, [ownerId]: balance },
    });
  }
  if (sector === 'treasury') {
    const treasury = (projection.treasury ?? 0) + amount;
    if (treasury < -1e-9) throw new Error(`w3-property-treasury-overdrawn:${eventType}`);
    return { ...projection, treasury };
  }
  if (sector === 'agent') {
    const agent = projection.agents[ownerId];
    if (agent === undefined) throw new Error(`w3-property-unknown-agent:${eventType}:${ownerId}`);
    if (agent.balance + amount < -1e-9)
      throw new Error(`w3-property-agent-overdrawn:${eventType}:${ownerId}`);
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
    if (enterprise === undefined)
      throw new Error(`w3-property-unknown-enterprise:${eventType}:${ownerId}`);
    if (enterprise.balance + amount < -1e-9)
      throw new Error(`w3-property-enterprise-overdrawn:${eventType}:${ownerId}`);
    return {
      ...projection,
      enterprises: cowSet('enterprises', projection.enterprises, ownerId, {
        ...enterprise,
        balance: enterprise.balance + amount,
      }),
    };
  }
  throw new Error(`w3-property-unsupported-sector:${eventType}:${sector}`);
}

/** Moves goods between an agent's inventory and nowhere (consumed) or back (produced). */
export function adjustAgentInventory(
  projection: WorldProjection,
  agentId: string,
  changes: Readonly<Record<string, number>>,
  eventType: string,
): WorldProjection {
  const agent = projection.agents[agentId];
  if (agent === undefined) throw new Error(`w3-property-unknown-agent:${eventType}:${agentId}`);
  const inventory: Record<string, number> = { ...agent.inventory };
  for (const [commodity, change] of Object.entries(changes)) {
    const rawNext = (inventory[commodity] ?? 0) + change;
    if (rawNext < -1e-9)
      throw new Error(`w3-property-inventory-overdrawn:${eventType}:${agentId}:${commodity}`);
    const next = normalizeInventoryQuantity(rawNext);
    if (next === 0) delete inventory[commodity];
    else inventory[commodity] = next;
  }
  return {
    ...projection,
    agents: cowSet('agents', projection.agents, agentId, { ...agent, inventory }),
  };
}

/** The money every block Ⅱ account holds inside the slice (the land funds), for money checks. */
export function w3PropertyHeldMoney(projection: WorldProjection): number {
  const funds = readW3PropertyProjection(projection)?.landFunds ?? {};
  return Object.values(funds).reduce((sum, balance) => sum + balance, 0);
}
