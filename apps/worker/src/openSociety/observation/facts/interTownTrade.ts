/**
 * W5 block Ⅰ's v7 translator (RFC W5 §5, §6 S14): the 11 federation and trade types become
 * `federation`, `inter-town-offer`, `inter-town-contract`, `inter-town-shipment` and
 * `inter-town-settlement` facts. Each fact is this town's own record and names the counterpart town
 * (D11); money is integer cents. A fact whose payload lacks what its kind needs is not guessed at:
 * it stays counted as untranslated, which the v7 gate (`untranslatedCount === 0`) reports.
 */
import { INTER_TOWN_TRADE_EVENT_TYPES, interTownEnvelopeChannel } from '@aivilization/world';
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
const envelopes = (record: Record_): readonly Record_[] => {
  const value = record['envelopes'];
  if (!Array.isArray(value)) throw new Missing('envelopes');
  return value as Record_[];
};
const fromTownOf = (envelopeId: string): string => {
  try {
    return interTownEnvelopeChannel(envelopeId).fromTown;
  } catch {
    throw new Missing('envelopeId');
  }
};

function factsOf(input: InterTownTranslateInput): InterTownFactInput[] {
  const p = input.payload;
  const origin = { eventIndex: input.eventIndex, eventType: input.type };
  const base = { origin };
  switch (input.type) {
    case 'FederationJoined':
      return [{ ...base, kind: 'federation', change: 'joined', status: text(p, 'townId') }];
    case 'InterTownOfferPosted': {
      const offer = nested(p, 'offer');
      return envelopes(p).map((envelope) => ({
        ...base,
        kind: 'inter-town-offer',
        change: 'posted',
        counterpartTown: text(envelope, 'toTown'),
        envelopeId: text(envelope, 'envelopeId'),
        offerId: text(offer, 'offerId'),
        residentId: text(offer, 'sellerId'),
        commodity: text(offer, 'commodity'),
        quantity: amount(offer, 'quantity'),
        amountCents: whole(offer, 'unitPriceCents') * amount(offer, 'quantity'),
      }));
    }
    case 'InterTownOfferWithdrawn': {
      const common = {
        ...base,
        kind: 'inter-town-offer' as const,
        change: 'withdrawn',
        offerId: text(p, 'offerId'),
        residentId: text(p, 'sellerId'),
      };
      if (p['envelopeId'] !== undefined) {
        const envelopeId = text(p, 'envelopeId');
        return [{ ...common, envelopeId, counterpartTown: fromTownOf(envelopeId) }];
      }
      return envelopes(p).map((envelope) => ({
        ...common,
        envelopeId: text(envelope, 'envelopeId'),
        counterpartTown: text(envelope, 'toTown'),
      }));
    }
    case 'InterTownOfferReceived': {
      const offer = nested(p, 'offer');
      return [
        {
          ...base,
          kind: 'inter-town-offer',
          change: 'received',
          envelopeId: text(p, 'envelopeId'),
          counterpartTown: text(offer, 'sellerTown'),
          offerId: text(offer, 'offerId'),
          residentId: text(offer, 'sellerId'),
          commodity: text(offer, 'commodity'),
          quantity: amount(offer, 'quantity'),
          amountCents: whole(offer, 'unitPriceCents') * amount(offer, 'quantity'),
        },
      ];
    }
    case 'InterTownContractAccepted': {
      const contract = nested(p, 'contract');
      const buyer = text(p, 'side') === 'buyer';
      return [
        {
          ...base,
          kind: 'inter-town-contract',
          change: 'accepted',
          status: buyer ? 'buyer' : 'seller',
          contractId: text(contract, 'contractId'),
          offerId: text(contract, 'offerId'),
          residentId: text(contract, buyer ? 'buyerId' : 'sellerId'),
          counterpartTown: text(contract, buyer ? 'sellerTown' : 'buyerTown'),
          commodity: text(contract, 'commodity'),
          quantity: amount(contract, 'quantity'),
          amountCents: whole(contract, 'escrowCents'),
        },
      ];
    }
    case 'InterTownContractRefused': {
      const envelope = nested(p, 'envelope');
      return [
        {
          ...base,
          kind: 'inter-town-contract',
          change: 'refused',
          status: text(p, 'reason'),
          contractId: text(p, 'contractId'),
          offerId: text(p, 'offerId'),
          envelopeId: text(p, 'envelopeId'),
          counterpartTown: text(envelope, 'toTown'),
        },
      ];
    }
    case 'InterTownShipmentDispatched': {
      const envelope = nested(p, 'envelope');
      return [
        {
          ...base,
          kind: 'inter-town-shipment',
          change: 'dispatched',
          contractId: text(p, 'contractId'),
          shipmentId: text(p, 'shipmentId'),
          residentId: text(p, 'sellerId'),
          counterpartTown: text(envelope, 'toTown'),
          commodity: text(p, 'commodity'),
          quantity: amount(p, 'quantity'),
          // The trunk freight paid to the outside carrier (BoP v5 services, `world`).
          amountCents: whole(p, 'freightCents'),
        },
      ];
    }
    case 'InterTownShipmentArrived': {
      const envelopeId = text(p, 'envelopeId');
      return [
        {
          ...base,
          kind: 'inter-town-shipment',
          change: 'arrived',
          envelopeId,
          contractId: text(p, 'contractId'),
          shipmentId: text(p, 'shipmentId'),
          residentId: text(p, 'buyerId'),
          counterpartTown: fromTownOf(envelopeId),
          commodity: text(p, 'commodity'),
          quantity: amount(p, 'quantity'),
        },
      ];
    }
    case 'InterTownSettlementReceived': {
      const envelopeId = text(p, 'envelopeId');
      return [
        {
          ...base,
          kind: 'inter-town-settlement',
          change: 'settled',
          envelopeId,
          contractId: text(p, 'contractId'),
          residentId: text(p, 'sellerId'),
          counterpartTown: fromTownOf(envelopeId),
          amountCents: whole(p, 'amountCents'),
        },
      ];
    }
    case 'InterTownContractDefaulted': {
      const envelope = nested(p, 'envelope');
      return [
        {
          ...base,
          kind: 'inter-town-contract',
          change: 'defaulted',
          contractId: text(p, 'contractId'),
          residentId: text(p, 'sellerId'),
          counterpartTown: text(envelope, 'toTown'),
        },
      ];
    }
    case 'InterTownEscrowRefunded': {
      const envelopeId = text(p, 'envelopeId');
      return [
        {
          ...base,
          kind: 'inter-town-settlement',
          change: 'refunded',
          status: text(p, 'reason'),
          envelopeId,
          contractId: text(p, 'contractId'),
          residentId: text(p, 'buyerId'),
          counterpartTown: fromTownOf(envelopeId),
          amountCents: whole(p, 'amountCents'),
        },
      ];
    }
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
