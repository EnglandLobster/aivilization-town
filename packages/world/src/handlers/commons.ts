/**
 * `regenerating-stock-v1` and `metered-access-v1` world handlers (Track C2).
 *
 * The handlers run the economy's daily regeneration law over the premises ledger and turn the
 * result into committed facts. A harvest is a real stock change plus a real inventory change, so
 * goods are conserved. A metered measurement records the fact and the over-quota flag and stops
 * there: no violation label, no counter, no sanction. The controller's deposit is adjudicated by
 * `escrow-adjudicator-v1`, not by this code.
 */
import {
  harvestNaturalStock,
  settleRegeneratingStock,
  type AccountingTransaction,
  type NaturalStockSurvey,
  type RegeneratingStockLaw,
} from '@aivilization/economy';
import {
  assertCommonsAccessRule,
  committedNaturalStock,
  licenseMeteredAccess,
  measureMeteredAccess,
  surveyNaturalStock,
  type CommonsAccessRule,
  type MeteredAccessLedger,
  type NaturalStockLedger,
} from '@aivilization/premises';
import type {
  MeteredAccessLicense,
  MeteredAccessMeasurement,
  MeteredAccessTerms,
} from '@aivilization/premises';
import { createEventEnvelope, type AgentId } from '@aivilization/sim-core';
import type { WorldEvent } from '../events';
import type { W2BEventOf } from '../w2bEvents';

export type CommonsHandlerResult =
  | { readonly status: 'accepted'; readonly events: readonly WorldEvent[] }
  | { readonly status: 'rejected'; readonly reason: string };

export type CommonsCommandBase = {
  readonly id: string;
  readonly simulationId: string;
  readonly issuedAt: number;
  readonly actorId: AgentId;
  readonly nextSequence: number;
};

function event<
  TType extends
    | 'NaturalStockSettled'
    | 'NaturalStockSurveyed'
    | 'MeteredAccessLicensed'
    | 'MeteredAccessMeasured',
>(
  command: CommonsCommandBase,
  type: TType,
  payload: W2BEventOf<TType>['payload'],
  sequenceOffset = 0,
): W2BEventOf<TType> {
  return createEventEnvelope({
    id: `${command.id}:${type}`,
    simulationId: command.simulationId,
    commandId: command.id,
    type,
    occurredAt: command.issuedAt,
    sequence: command.nextSequence + sequenceOffset,
    payload,
  });
}

function inventoryEvent(
  command: CommonsCommandBase,
  commodity: string,
  quantity: number,
  sequenceOffset: number,
): WorldEvent {
  return createEventEnvelope({
    id: `${command.id}:inventory:${commodity}`,
    simulationId: command.simulationId,
    commandId: command.id,
    type: 'InventoryChanged',
    occurredAt: command.issuedAt,
    sequence: command.nextSequence + sequenceOffset,
    payload: {
      agentId: command.actorId,
      itemName: commodity,
      delta: quantity,
      reason: 'natural-stock-harvest',
    },
  });
}

/**
 * Settle `days` of the law and take the harvest. A harvest that takes fish from the pond adds the
 * goods to the harvester's inventory in the same commit; the two facts conserve the quantity.
 */
export function handleNaturalStockSettleCommand(input: {
  readonly command: CommonsCommandBase;
  readonly ledger: NaturalStockLedger;
  readonly law: RegeneratingStockLaw;
  readonly parcelId: string;
  readonly commodity: string;
  readonly days: number;
  readonly harvestByDay?: readonly number[];
}): CommonsHandlerResult {
  const entry = input.ledger[`${input.parcelId}/${input.commodity}`];
  if (entry === undefined) return { status: 'rejected', reason: 'unknown-natural-stock' };
  if (entry.lawId !== input.law.lawId)
    return { status: 'rejected', reason: 'natural-stock-law-mismatch' };
  const settled = settleRegeneratingStock({
    law: input.law,
    openingStock: entry.stock,
    days: input.days,
    ...(input.harvestByDay === undefined ? {} : { harvestByDay: input.harvestByDay }),
  });
  const events: WorldEvent[] = [
    event(input.command, 'NaturalStockSettled', {
      parcelId: input.parcelId,
      commodity: input.commodity,
      stock: settled.stock,
      at: input.command.issuedAt,
    }),
  ];
  if (settled.harvested > 0)
    events.push(inventoryEvent(input.command, input.commodity, settled.harvested, 1));
  return { status: 'accepted', events };
}

/** A survey reads the committed stock; the reading is the surveyor's fact. */
export function handleNaturalStockSurveyCommand(input: {
  readonly command: CommonsCommandBase;
  readonly ledger: NaturalStockLedger;
  readonly surveyId: string;
  readonly parcelId: string;
  readonly commodity: string;
  readonly visibility: NaturalStockSurvey['visibility'];
}): CommonsHandlerResult {
  try {
    const survey = surveyNaturalStock({
      ledger: input.ledger,
      surveyId: input.surveyId,
      parcelId: input.parcelId,
      commodity: input.commodity,
      surveyedBy: input.command.actorId,
      at: input.command.issuedAt,
      visibility: input.visibility,
    });
    return {
      status: 'accepted',
      events: [event(input.command, 'NaturalStockSurveyed', { survey })],
    };
  } catch (error) {
    return { status: 'rejected', reason: error instanceof Error ? error.message : 'survey-failed' };
  }
}

export function handleMeteredAccessLicenseCommand(input: {
  readonly command: CommonsCommandBase;
  readonly ledger: MeteredAccessLedger;
  readonly terms: MeteredAccessTerms;
  readonly license: MeteredAccessLicense;
  readonly transaction?: AccountingTransaction;
}): CommonsHandlerResult {
  try {
    const ledger = licenseMeteredAccess({
      ledger: input.ledger,
      license: input.license,
      terms: input.terms,
    });
    void ledger;
    return {
      status: 'accepted',
      events: [
        event(input.command, 'MeteredAccessLicensed', {
          license: input.license,
          ...(input.transaction === undefined ? {} : { transaction: input.transaction }),
        }),
      ],
    };
  } catch (error) {
    return {
      status: 'rejected',
      reason: error instanceof Error ? error.message : 'license-failed',
    };
  }
}

export function handleCommonsAccessRuleSetCommand(input: {
  readonly command: CommonsCommandBase;
  readonly rule: CommonsAccessRule;
}): CommonsHandlerResult {
  try {
    assertCommonsAccessRule(input.rule);
    const ruleEvent: WorldEvent = createEventEnvelope({
      id: `${input.command.id}:CommonsAccessRuleSet`,
      simulationId: input.command.simulationId,
      commandId: input.command.id,
      type: 'CommonsAccessRuleSet',
      occurredAt: input.command.issuedAt,
      sequence: input.command.nextSequence,
      payload: { rule: input.rule },
    });
    return {
      status: 'accepted',
      events: [ruleEvent],
    };
  } catch (error) {
    return {
      status: 'rejected',
      reason: error instanceof Error ? error.message : 'commons-rule-failed',
    };
  }
}

/** Record a measurement. Over quota is possible; it is measured and reported, never punished. */
export function handleMeteredAccessMeasureCommand(input: {
  readonly command: CommonsCommandBase;
  readonly ledger: MeteredAccessLedger;
  readonly measurement: MeteredAccessMeasurement;
}): CommonsHandlerResult {
  try {
    const measured = measureMeteredAccess({
      ledger: input.ledger,
      measurement: input.measurement,
    });
    return {
      status: 'accepted',
      events: [
        event(input.command, 'MeteredAccessMeasured', {
          measurement: measured.measurement,
          overQuota: measured.overQuota,
        }),
      ],
    };
  } catch (error) {
    return {
      status: 'rejected',
      reason: error instanceof Error ? error.message : 'measurement-failed',
    };
  }
}

/** The physically possible yield at the current stock, for a caller that wants to show it. */
export function previewHarvest(input: {
  readonly ledger: NaturalStockLedger;
  readonly law: RegeneratingStockLaw;
  readonly parcelId: string;
  readonly commodity: string;
  readonly effort: number;
}): { readonly harvested: number; readonly remaining: number } {
  return harvestNaturalStock({
    law: input.law,
    stock: committedNaturalStock(input.ledger, input.parcelId, input.commodity),
    effort: input.effort,
  });
}
