/**
 * The `utility-network-v1`, `waste-stock-v1` and `environment-field-v1` world-event applier
 * (Track U).
 *
 * It binds the frozen and additive W2a facts to three premises slices and to the two money paths:
 * a domestic bill is a balanced transfer (supply unchanged), while an outside purchase is a
 * balanced boundary transfer (circulating supply falls by exactly its amount; AGENTS.md §5). The
 * exposure fact applies the society-computed health delta to the body. Every other event is left to
 * the next registered family, so a town with the features off is byte-for-byte unchanged.
 */
import { assertMoneySupplyDelta } from '@aivilization/economy';
import { applyEnterpriseCommerceCash } from '@aivilization/enterprise';
import {
  applyEnvironmentFieldFact,
  applyUtilityNetworkFact,
  applyWasteFact,
  type EnvironmentFieldFact,
  type UtilityNetworkFact,
  type WasteFact,
} from '@aivilization/premises';
import type { WorldProjection } from './projection';
import type { WorldEvent } from './events';
import { registerWorldEventApplier } from './applierRegistry';
import { cowSet } from './projectionDraft';

const U_EVENT_TYPES = new Set<string>([
  'NetworkConnectionOpened',
  'NetworkUsageBilled',
  'NetworkRationed',
  'NetworkPeriodSettled',
  'NetworkOutsidePurchased',
  'NetworkAssetChanged',
  'MeterReadingRecorded',
  'WasteGenerated',
  'WasteCollected',
  'WasteProcessed',
  'EnvironmentFieldSourceRecorded',
  'EnvironmentFieldSettled',
  'EnvironmentExposureRecorded',
]);

/**
 * Pay an amount from a domestic account to either the town treasury (default) or a supplying
 * state-owned utility enterprise (`payeeEnterpriseId`); circulating money supply never moves.
 */
function payDomestic(
  projection: WorldProjection,
  accountId: string,
  amount: number,
  reason: string,
  payeeEnterpriseId?: string,
): WorldProjection {
  if (amount < 0) throw new Error(`utility-event-negative-amount:${reason}`);
  if (amount === 0) return projection;
  if (payeeEnterpriseId !== undefined && accountId === payeeEnterpriseId) return projection;

  let next = projection;
  const agent = next.agents[accountId];
  if (agent !== undefined) {
    if (agent.balance + 1e-9 < amount) throw new Error(`utility-agent-overdrawn:${accountId}`);
    next = {
      ...next,
      agents: cowSet('agents', next.agents, accountId, {
        ...agent,
        balance: agent.balance - amount,
      }),
    };
  } else {
    const enterprise = next.enterprises[accountId];
    if (enterprise !== undefined) {
      if (enterprise.balance + 1e-9 < amount)
        throw new Error(`utility-enterprise-overdrawn:${accountId}`);
      next = {
        ...next,
        enterprises: cowSet('enterprises', next.enterprises, accountId, {
          ...enterprise,
          balance: enterprise.balance - amount,
        }),
      };
    } else {
      const collective = next.commonAccounts?.accounts[accountId];
      if (collective !== undefined && next.commonAccounts !== undefined) {
        if (collective.balance + 1e-9 < amount)
          throw new Error(`utility-collective-overdrawn:${accountId}`);
        next = {
          ...next,
          commonAccounts: {
            ...next.commonAccounts,
            accounts: {
              ...next.commonAccounts.accounts,
              [accountId]: {
                ...collective,
                balance: collective.balance - amount,
                revision: collective.revision + 1,
              },
            },
          },
        };
      } else {
        throw new Error(`utility-unknown-payer:${accountId}`);
      }
    }
  }

  if (payeeEnterpriseId !== undefined) {
    const payee = next.enterprises[payeeEnterpriseId];
    if (payee === undefined || payee.status === 'closed') {
      throw new Error(`utility-unknown-payee:${payeeEnterpriseId}`);
    }
    return {
      ...next,
      enterprises: cowSet(
        'enterprises',
        next.enterprises,
        payeeEnterpriseId,
        applyEnterpriseCommerceCash(payee, amount, 'sale'),
      ),
    };
  }
  return {
    ...next,
    treasury: (next.treasury ?? 0) + amount,
  };
}

/** `undefined` means "not a Track U fact"; a Track U fact without its slice throws. */
export function applyUtilityProjectionEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (!U_EVENT_TYPES.has(event.type)) return undefined;
  const premises = projection.premises;
  if (premises === undefined) throw new Error(`track-u-not-enabled:${event.type}`);

  switch (event.type) {
    case 'NetworkConnectionOpened':
    case 'NetworkRationed':
    case 'NetworkPeriodSettled':
    case 'NetworkOutsidePurchased':
    case 'NetworkAssetChanged':
    case 'MeterReadingRecorded': {
      if (premises.utilityNetwork === undefined)
        throw new Error(`utility-network-not-enabled:${event.type}`);
      const fact = utilityFactOf(event);
      const ledger = applyUtilityNetworkFact(premises.utilityNetwork, fact);
      let next: WorldProjection = {
        ...projection,
        premises: { ...premises, utilityNetwork: ledger },
      };
      if (event.type === 'NetworkPeriodSettled') {
        const supplierId = event.payload.supplierEnterpriseId;
        const drawn = event.payload.suppliedFromStock ?? 0;
        if (supplierId !== undefined && drawn > 0) {
          const supplier = next.enterprises[supplierId];
          if (supplier === undefined) throw new Error(`utility-unknown-supplier:${supplierId}`);
          const held = supplier.inventory[event.payload.carrier] ?? 0;
          if (held + 1e-9 < drawn) throw new Error(`utility-supplier-stock-short:${supplierId}`);
          const remaining = held - drawn;
          const nextInventory = { ...supplier.inventory };
          if (remaining <= 1e-9) delete nextInventory[event.payload.carrier];
          else nextInventory[event.payload.carrier] = remaining;
          next = {
            ...next,
            enterprises: cowSet('enterprises', next.enterprises, supplierId, {
              ...supplier,
              inventory: nextInventory,
            }),
          };
        }
      }
      if (event.type === 'NetworkOutsidePurchased') {
        const amount = event.payload.amount;
        if ((next.treasury ?? 0) + 1e-9 < amount)
          throw new Error('utility-outside-purchase-treasury-short');
        next = {
          ...next,
          treasury: (next.treasury ?? 0) - amount,
          moneySupply: next.moneySupply - amount,
        };
      }
      return next;
    }
    case 'NetworkUsageBilled': {
      if (premises.utilityNetwork === undefined)
        throw new Error('utility-network-not-enabled:NetworkUsageBilled');
      const connection = premises.utilityNetwork.connections[event.payload.connectionId];
      if (connection === undefined) throw new Error('utility-unknown-connection');
      const amount = event.payload.amount ?? 0;
      const ledger = applyUtilityNetworkFact(premises.utilityNetwork, utilityFactOf(event));
      const withLedger: WorldProjection = {
        ...projection,
        premises: { ...premises, utilityNetwork: ledger },
      };
      if (event.payload.unpaid === true) return withLedger;
      if (event.payload.transaction !== undefined) {
        assertMoneySupplyDelta({ transaction: event.payload.transaction, moneySupplyDelta: 0 });
      }
      return payDomestic(
        withLedger,
        event.payload.payerAccountId ?? connection.accountId,
        amount,
        'utility-bill',
        event.payload.payeeEnterpriseId,
      );
    }
    case 'WasteGenerated':
    case 'WasteCollected':
    case 'WasteProcessed': {
      if (premises.wasteStock === undefined)
        throw new Error(`waste-stock-not-enabled:${event.type}`);
      const ledger = applyWasteFact(premises.wasteStock, wasteFactOf(event));
      return { ...projection, premises: { ...premises, wasteStock: ledger } };
    }
    case 'EnvironmentFieldSourceRecorded':
    case 'EnvironmentFieldSettled':
    case 'EnvironmentExposureRecorded': {
      if (premises.environmentFields === undefined)
        throw new Error(`environment-field-not-enabled:${event.type}`);
      const fact = fieldFactOf(event);
      const ledger = applyEnvironmentFieldFact(premises.environmentFields, fact);
      let next: WorldProjection = {
        ...projection,
        premises: { ...premises, environmentFields: ledger },
      };
      if (
        fact.type === 'EnvironmentExposureRecorded' &&
        !(
          event.type === 'EnvironmentExposureRecorded' &&
          event.payload.physiologyEventEmitted === true
        )
      ) {
        const agent = next.agents[fact.residentId];
        if (agent !== undefined && fact.healthDelta > 0) {
          next = {
            ...next,
            agents: cowSet('agents', next.agents, fact.residentId, {
              ...agent,
              physiology: {
                ...agent.physiology,
                health: Math.max(0, agent.physiology.health - fact.healthDelta),
              },
            }),
          };
        }
      }
      return next;
    }
    default:
      return undefined;
  }
}

function utilityFactOf(event: WorldEvent): UtilityNetworkFact {
  switch (event.type) {
    case 'NetworkConnectionOpened':
      return {
        type: 'NetworkConnectionOpened',
        connectionId: event.payload.connectionId,
        at: event.payload.at,
        ...(event.payload.carrier === undefined ? {} : { carrier: event.payload.carrier }),
        ...(event.payload.mode === undefined ? {} : { mode: event.payload.mode }),
      };
    case 'NetworkUsageBilled':
      return {
        type: 'NetworkUsageBilled',
        connectionId: event.payload.connectionId,
        at: event.payload.at,
        ...(event.payload.carrier === undefined ? {} : { carrier: event.payload.carrier }),
        ...(event.payload.mode === undefined ? {} : { mode: event.payload.mode }),
        ...(event.payload.quantity === undefined ? {} : { quantity: event.payload.quantity }),
        ...(event.payload.amount === undefined ? {} : { amount: event.payload.amount }),
      };
    case 'NetworkRationed':
      return {
        type: 'NetworkRationed',
        connectionId: event.payload.connectionId,
        at: event.payload.at,
        ...(event.payload.carrier === undefined ? {} : { carrier: event.payload.carrier }),
        ...(event.payload.ruleId === undefined ? {} : { ruleId: event.payload.ruleId }),
        ...(event.payload.quantity === undefined ? {} : { quantity: event.payload.quantity }),
      };
    case 'NetworkPeriodSettled':
      return {
        type: 'NetworkPeriodSettled',
        carrier: event.payload.carrier,
        periodStart: event.payload.periodStart,
        periodEnd: event.payload.periodEnd,
        produced: event.payload.produced,
        purchased: event.payload.purchased,
        used: event.payload.used,
        loss: event.payload.loss,
        outsideCost: event.payload.outsideCost,
        ...(event.payload.ruleId === undefined ? {} : { ruleId: event.payload.ruleId }),
      };
    case 'NetworkOutsidePurchased':
      return { type: 'NetworkOutsidePurchased', ...event.payload };
    case 'NetworkAssetChanged':
      return {
        type: 'NetworkAssetChanged',
        assetId: event.payload.assetId,
        at: event.payload.at,
        change: event.payload.change,
        ...(event.payload.condition === undefined ? {} : { condition: event.payload.condition }),
        ...(event.payload.capacity === undefined ? {} : { capacity: event.payload.capacity }),
        ...(event.payload.connectionPoints === undefined
          ? {}
          : { connectionPoints: event.payload.connectionPoints }),
        ...(event.payload.processId === undefined ? {} : { processId: event.payload.processId }),
      };
    case 'MeterReadingRecorded':
      return { type: 'MeterReadingRecorded', ...event.payload };
    default:
      throw new Error(`not-a-utility-fact:${event.type}`);
  }
}

function wasteFactOf(event: WorldEvent): WasteFact {
  if (event.type === 'WasteGenerated')
    return {
      type: 'WasteGenerated',
      locationId: event.payload.locationId,
      at: event.payload.at,
      commodity: event.payload.commodity,
      quantity: event.payload.quantity,
      source: event.payload.source,
      ...(event.payload.processId === undefined ? {} : { processId: event.payload.processId }),
    };
  if (event.type === 'WasteCollected' || event.type === 'WasteProcessed')
    return {
      type: event.type,
      locationId: event.payload.locationId,
      at: event.payload.at,
      ...(event.payload.commodity === undefined ? {} : { commodity: event.payload.commodity }),
      ...(event.payload.quantity === undefined ? {} : { quantity: event.payload.quantity }),
    };
  throw new Error(`not-a-waste-fact:${event.type}`);
}

function fieldFactOf(event: WorldEvent): EnvironmentFieldFact {
  switch (event.type) {
    case 'EnvironmentFieldSourceRecorded':
      return {
        type: 'EnvironmentFieldSourceRecorded',
        locationId: event.payload.locationId,
        at: event.payload.at,
        kind: event.payload.kind,
        magnitude: event.payload.magnitude,
        source: event.payload.source,
      };
    case 'EnvironmentFieldSettled':
      return {
        type: 'EnvironmentFieldSettled',
        locationId: event.payload.locationId,
        at: event.payload.at,
        kind: event.payload.kind,
        reading: event.payload.reading,
        ...(event.payload.exposedResidentId === undefined
          ? {}
          : { exposedResidentId: event.payload.exposedResidentId }),
        ...(event.payload.effect === undefined ? {} : { effect: event.payload.effect }),
      };
    case 'EnvironmentExposureRecorded':
      return {
        type: 'EnvironmentExposureRecorded',
        residentId: event.payload.residentId,
        locationId: event.payload.locationId,
        at: event.payload.at,
        kind: event.payload.kind,
        dwellMs: event.payload.dwellMs,
        reading: event.payload.reading,
        effect: event.payload.effect,
        healthDelta: event.payload.healthDelta,
        sleepQualityDelta: event.payload.sleepQualityDelta,
      };
    default:
      throw new Error(`not-a-field-fact:${event.type}`);
  }
}

// Registration is a side effect of importing this module; `worldAppliers.ts` imports it last.
registerWorldEventApplier(applyUtilityProjectionEvent);
