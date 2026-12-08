/**
 * The five-sector money map, folded from committed money movements.
 *
 * The write side records money two ways: double-entry accounting transactions nested in event
 * payloads, and a few events that change the money supply directly (an AMM trade, an external
 * trade, a minted wage). This module knows neither: the ACL hands it `MoneyMovement` values it has
 * already extracted. Here they are only classified, netted and reconciled.
 *
 * The accounting identity is structural and checked, not asserted:
 *
 *   moneySupply(end) − moneySupply(start)
 *     = boundary net inflow (outside) + monetary-authority net injection
 *
 * `residual` names the domestic accounts the five sectors do not cover (public services,
 * collectives, estates); it is reported on its own and never folded into a neighbour.
 */
import type {
  BopFlowCategory,
  BopFlowDirection,
  ObservationSector,
  SocietyMoneyFlow,
  SocietyMoneyFlowMatrix,
  SocietySectorBalance,
} from '@aivilization/observability';
import { OBSERVATION_FLOW_SECTORS } from '@aivilization/observability';

/** One money movement as the ACL extracted it, in the observer's sector vocabulary. */
export type MoneyMovement = {
  readonly from: ObservationSector | 'residual';
  readonly to: ObservationSector | 'residual';
  readonly amount: number;
  /** Set when the movement crosses the circulating set boundary. */
  readonly boundary?: {
    readonly direction: BopFlowDirection;
    readonly category: BopFlowCategory;
    readonly counterparty: 'outside' | 'monetary-authority';
    readonly commodity?: string;
    readonly accountId?: string;
    readonly reason?: string;
  };
};

/** The domestic balances the map needs; every number is already a committed-state value. */
export type MoneyComposition = {
  readonly household: number;
  readonly enterprise: number;
  readonly treasury: number;
  readonly bank: number;
  readonly publicService: number;
  readonly collective: number;
  readonly estate: number;
  readonly outside: number;
};

export type MoneyFlowInput = {
  readonly currency: string;
  readonly window: { readonly from: number; readonly to: number };
  readonly openingMoneySupply: number;
  readonly closingMoneySupply: number;
  readonly composition: MoneyComposition;
  readonly movements: readonly MoneyMovement[];
};

const EPSILON = 1e-6;

/** Map an economy account sector to the observer's sector. */
export function observationSectorOf(sector: string): ObservationSector {
  switch (sector) {
    case 'agent':
      return 'household';
    case 'enterprise':
      return 'enterprise';
    case 'treasury':
      return 'treasury';
    case 'bank':
      return 'bank';
    case 'public-service':
      return 'public-service';
    case 'collective':
      return 'collective';
    case 'estate':
      return 'estate';
    case 'market':
    case 'external':
      return 'outside';
    case 'monetary-authority':
      return 'monetary-authority';
    default:
      return 'unknown';
  }
}

const FLOW_SECTORS = new Set<string>(OBSERVATION_FLOW_SECTORS);

/** The five-sector column a movement is booked under; unnamed domestic accounts are `residual`. */
function flowColumn(sector: ObservationSector | 'residual'): SocietyMoneyFlow['from'] {
  return FLOW_SECTORS.has(sector) ? (sector as SocietyMoneyFlow['from']) : 'residual';
}

function round(value: number, digits = 6): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

const sectorBalance = (
  sector: SocietySectorBalance['sector'],
  balance: number,
  inflow: number,
  outflow: number,
): SocietySectorBalance => ({
  sector,
  balance: round(balance),
  inflow: round(inflow),
  outflow: round(outflow),
});

/**
 * Fold movements into the published five-sector matrix.
 *
 * A movement whose side is `monetary-authority` is mint/burn and goes to the named authority line,
 * never into a trade flow. A movement between two domestic sectors is a transfer; one with
 * `outside` is a boundary flow. A nonzero reconciliation residual is reported as
 * `reconciled: false` rather than hidden.
 */
export function createMoneyFlowMatrix(input: MoneyFlowInput): SocietyMoneyFlowMatrix {
  const inflow: Record<string, number> = {
    household: 0,
    enterprise: 0,
    treasury: 0,
    bank: 0,
    outside: 0,
  };
  const outflow: Record<string, number> = { ...inflow };
  const flows = new Map<
    string,
    { from: SocietyMoneyFlow['from']; to: SocietyMoneyFlow['to']; amount: number; count: number }
  >();
  let injections = 0;
  let withdrawals = 0;
  let boundaryNet = 0;
  for (const movement of input.movements) {
    if (!(movement.amount > EPSILON)) continue;
    const authority =
      movement.from === 'monetary-authority' || movement.to === 'monetary-authority';
    if (movement.from === 'monetary-authority') injections += movement.amount;
    if (movement.to === 'monetary-authority') withdrawals += movement.amount;
    const from = flowColumn(movement.from);
    const to = flowColumn(movement.to);
    if (!authority) {
      if (from in inflow) outflow[from] = (outflow[from] ?? 0) + movement.amount;
      if (to in inflow) inflow[to] = (inflow[to] ?? 0) + movement.amount;
    }
    if (authority) continue;
    if (from === 'outside' && to !== 'outside') boundaryNet += movement.amount;
    else if (to === 'outside' && from !== 'outside') boundaryNet -= movement.amount;
    const key = `${from}>${to}`;
    const row = flows.get(key) ?? { from, to, amount: 0, count: 0 };
    row.amount += movement.amount;
    row.count += 1;
    flows.set(key, row);
  }
  const composition = input.composition;
  const residual = composition.publicService + composition.collective + composition.estate;
  const circulatingAccounts =
    composition.household +
    composition.enterprise +
    composition.treasury +
    composition.bank +
    residual;
  const authorityNet = injections - withdrawals;
  const change = input.closingMoneySupply - input.openingMoneySupply;
  return {
    currency: input.currency,
    window: input.window,
    sectors: [
      sectorBalance(
        'household',
        composition.household,
        inflow.household ?? 0,
        outflow.household ?? 0,
      ),
      sectorBalance(
        'enterprise',
        composition.enterprise,
        inflow.enterprise ?? 0,
        outflow.enterprise ?? 0,
      ),
      sectorBalance('treasury', composition.treasury, inflow.treasury ?? 0, outflow.treasury ?? 0),
      sectorBalance('bank', composition.bank, inflow.bank ?? 0, outflow.bank ?? 0),
      sectorBalance('outside', composition.outside, inflow.outside ?? 0, outflow.outside ?? 0),
    ],
    flows: [...flows.values()]
      .sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to))
      .map((flow) => ({ ...flow, amount: round(flow.amount) })),
    monetaryAuthority: {
      injections: round(injections),
      withdrawals: round(withdrawals),
      net: round(authorityNet),
    },
    residual: {
      amount: round(residual),
      accounts: [
        {
          sector: 'collective',
          accountId: 'collective:*',
          balance: round(composition.collective),
        },
        { sector: 'estate', accountId: 'estate:*', balance: round(composition.estate) },
        {
          sector: 'public-service',
          accountId: 'public-service:*',
          balance: round(composition.publicService),
        },
      ],
    },
    conservation: {
      moneySupply: round(input.closingMoneySupply),
      circulatingAccounts: round(circulatingAccounts),
      boundaryNet: round(boundaryNet),
      monetaryAuthorityNet: round(authorityNet),
      reconciled: Math.abs(change - boundaryNet - authorityNet) < EPSILON,
    },
  };
}

/** Map a composition payload's fields onto the map's domestic balances. */
export function compositionOf(payload: {
  readonly composition: {
    readonly agents: number;
    readonly enterprises: number;
    readonly treasury: number;
    readonly bank: number;
    readonly publicServices?: number;
    readonly collectives?: number;
    readonly estates?: number;
    readonly ammPoolCurrency: number;
  };
}): MoneyComposition {
  return {
    household: payload.composition.agents,
    enterprise: payload.composition.enterprises,
    treasury: payload.composition.treasury,
    bank: payload.composition.bank,
    publicService: payload.composition.publicServices ?? 0,
    collective: payload.composition.collectives ?? 0,
    estate: payload.composition.estates ?? 0,
    outside: payload.composition.ammPoolCurrency,
  };
}
