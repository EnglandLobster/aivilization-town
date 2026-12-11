/**
 * Civilization trade custody, folded from envelopes (W5 block Ⅰ, RFC W5 D7, §4 CV1–CV3). Pure.
 *
 * Custody belongs to no town (CA1). An acceptance moves the price out of the buyer's town into
 * escrow the moment it is sent; the escrow leaves custody only when a settlement (to the seller) or
 * a refusal or default (back to the buyer) is delivered. Goods enter transit when the shipment is
 * sent and leave it when it is delivered. "Sent" and "delivered" are read against `asOf`: the
 * ledger's records are sent by construction, and an envelope counts as delivered once
 * `deliverAt <= asOf`.
 */
import type { CivEnvelope } from '@aivilization/sim-core';

/** `<payer town>><payee town>` for escrow, `<from town>><to town>` for goods. */
export type InterTownPairKey = `${string}>${string}`;

export type InterTownCustodyFold = {
  readonly escrowCents: number;
  readonly transit: Readonly<Record<string, number>>;
  /** Escrow by `<buyer town>><seller town>`. */
  readonly escrowByPair: Readonly<Record<InterTownPairKey, number>>;
  /** Goods on the line by `<seller town>><buyer town>`, per commodity. */
  readonly transitByPair: Readonly<Record<InterTownPairKey, Readonly<Record<string, number>>>>;
};

type Payload = Readonly<Record<string, unknown>>;
const cents = (payload: Payload, field: string): number => {
  const value = payload[field];
  if (!Number.isSafeInteger(value)) throw new Error(`inter-town-custody:${field}`);
  return value as number;
};

/** Fold every trade envelope sent up to `asOf` into escrow and transit. */
export function foldInterTownCustody(
  envelopes: readonly Pick<
    CivEnvelope,
    'kind' | 'fromTown' | 'toTown' | 'sentAt' | 'deliverAt' | 'payload'
  >[],
  asOf: number,
): InterTownCustodyFold {
  let escrowCents = 0;
  const escrowByPair: Record<string, number> = {};
  const transit: Record<string, number> = {};
  const transitByPair: Record<string, Record<string, number>> = {};
  const addEscrow = (key: string, amount: number) => {
    escrowCents += amount;
    escrowByPair[key] = (escrowByPair[key] ?? 0) + amount;
  };
  const addTransit = (key: string, commodity: string, quantity: number) => {
    transit[commodity] = (transit[commodity] ?? 0) + quantity;
    const pair = (transitByPair[key] ??= {});
    pair[commodity] = (pair[commodity] ?? 0) + quantity;
  };
  for (const envelope of envelopes) {
    if (envelope.sentAt > asOf) continue;
    const delivered = envelope.deliverAt <= asOf;
    const payload = envelope.payload;
    const forward = `${envelope.fromTown}>${envelope.toTown}`;
    const backward = `${envelope.toTown}>${envelope.fromTown}`;
    switch (envelope.kind) {
      case 'trade.accept':
        addEscrow(forward, cents(payload, 'escrowCents'));
        break;
      case 'trade.settlement':
        if (delivered) addEscrow(forward, -cents(payload, 'amountCents'));
        break;
      case 'trade.refused':
      case 'trade.default':
        if (delivered) addEscrow(backward, -cents(payload, 'amountCents'));
        break;
      case 'trade.shipment':
        if (!delivered)
          addTransit(forward, String(payload['commodity']), payload['quantity'] as number);
        break;
      default:
        break;
    }
  }
  const nonZero = <T extends Record<string, number>>(record: T): T =>
    Object.fromEntries(
      Object.entries(record)
        .filter(([, value]) => value !== 0)
        .sort(([a], [b]) => (a < b ? -1 : 1)),
    ) as T;
  return {
    escrowCents,
    transit: nonZero(transit),
    escrowByPair: nonZero(escrowByPair),
    transitByPair: Object.fromEntries(
      Object.entries(transitByPair)
        .map(([key, goods]) => [key, nonZero(goods)] as const)
        .filter(([, goods]) => Object.keys(goods).length > 0)
        .sort(([a], [b]) => (a < b ? -1 : 1)),
    ),
  };
}
