/**
 * W5 block Ⅰ's v7 translator (RFC W5 §5, §6 S14): the trade types become
 * `inter-town-contract`, `inter-town-shipment` and `inter-town-settlement` facts. Each fact is this town's own record and names the counterpart town
 * (D11); money is integer cents. A fact whose payload lacks what its kind needs is not guessed at:
 * it stays counted as untranslated, which the v7 gate (`untranslatedCount === 0`) reports.
 */
import { INTER_TOWN_TRADE_EVENT_TYPES } from '@aivilization/world';
import type {
  InterTownFactInput,
  InterTownTranslateInput,
  InterTownTranslateResult,
} from './interTownTypes';

const TYPES: ReadonlySet<string> = new Set(INTER_TOWN_TRADE_EVENT_TYPES);

export function isInterTownTradeObservedType(type: string): boolean {
  return TYPES.has(type);
}

type Record_ = Readonly<Record<string, unknown>>;

class Missing extends Error {}

const text = (record: Record_ | undefined, field: string): string => {
  const value = record?.[field];
  if (typeof value !== 'string' || value.length === 0) throw new Missing(field);
  return value;
};
const whole = (record: Record_ | undefined, field: string): number => {
  const value = record?.[field];
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new Missing(field);
  return value;
};
const amount = (record: Record_ | undefined, field: string): number => {
  const value = record?.[field];
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Missing(field);
  return value;
};
const nested = (record: Record_, field: string): Record_ => {
  const value = record[field];
  if (value === null || typeof value !== 'object') throw new Missing(field);
  return value as Record_;
};

function factsOf(input: InterTownTranslateInput): InterTownFactInput[] {
  const p = input.payload;
  const origin = { eventIndex: input.eventIndex, eventType: input.type };
  const base = { origin };
  const order = (value: Record_) => ({
    contractId: text(value, 'orderId'),
    offerId: text(value, 'offerId'),
    commodity: text(value, 'commodity'),
    quantity: amount(value, 'quantity'),
  });
  switch (input.type) {
    // What is open to everybody there: nothing changes hands.
    case 'TownPublicSent':
    case 'TownPublicCame':
      return [];
    case 'InterTownOrderPlaced': {
      const placed = nested(p, 'order');
      return [
        {
          ...base,
          kind: 'inter-town-contract',
          change: 'accepted',
          status: 'buyer',
          ...order(placed),
          residentId: text(placed, 'buyerId'),
          counterpartTown: text(placed, 'sellerTown'),
          amountCents: whole(placed, 'goodsCents'),
        },
      ];
    }
    case 'InterTownOrderRefused':
      return [
        {
          ...base,
          kind: 'inter-town-contract',
          change: 'refused',
          status: text(p, 'reason'),
          contractId: text(p, 'orderId'),
          offerId: text(p, 'offerId'),
          envelopeId: text(p, 'envelopeId'),
          counterpartTown: text(nested(p, 'envelope'), 'toTown'),
        },
      ];
    case 'InterTownOrderSent': {
      const sent = nested(p, 'order');
      const counterpartTown = text(sent, 'buyerTown');
      const residentId = text(sent, 'sellerId');
      return [
        {
          ...base,
          kind: 'inter-town-shipment',
          change: 'dispatched',
          ...order(sent),
          residentId,
          counterpartTown,
        },
        {
          ...base,
          kind: 'inter-town-settlement',
          change: 'settled',
          envelopeId: text(p, 'envelopeId'),
          contractId: text(sent, 'orderId'),
          residentId,
          counterpartTown,
          amountCents: whole(sent, 'goodsCents'),
        },
      ];
    }
    case 'InterTownOrderArrived':
      return [
        {
          ...base,
          kind: 'inter-town-shipment',
          change: 'arrived',
          envelopeId: text(p, 'envelopeId'),
          contractId: text(p, 'orderId'),
          counterpartTown: text(p, 'fromTown'),
          commodity: text(p, 'commodity'),
          quantity: amount(p, 'quantity'),
        },
      ];
    case 'InterTownOrderRefunded':
      return [
        {
          ...base,
          kind: 'inter-town-settlement',
          change: 'refunded',
          envelopeId: text(p, 'envelopeId'),
          contractId: text(p, 'orderId'),
          counterpartTown: text(p, 'fromTown'),
        },
      ];
    default:
      throw new Missing('type');
  }
}

export function translateInterTownTradeFact(
  input: InterTownTranslateInput,
): InterTownTranslateResult {
  try {
    return { recognized: true, facts: factsOf(input) };
  } catch (error) {
    if (error instanceof Missing) return { recognized: true, facts: [], untranslated: true };
    throw error;
  }
}
