/**
 * Federation plumbing a member town uses to talk to its neighbours (W5 block Ⅰ, RFC W5 D2–D5,
 * D12). Pure and town-local: the town's own `civ.trade.federation` terms are all it reads.
 *
 * - An outbound envelope is built inside the fact that sends it, in the same commit (D4). Its
 *   `channelSeq` is the world sequence of that fact: strictly increasing in the town, so unique on
 *   every channel without a shared counter (block Ⅰ/Ⅱ convention).
 * - Latency is data: a message takes the line's `messageLatencyMs`; a shipment waits for the next
 *   freight departure and then travels `distance / speed`.
 * - A receiving town keeps a low watermark plus a sparse set per sending town, so each envelope is
 *   received exactly once (CA3) even when the runtime's request-id check is not in front of it.
 */
import {
  CIV_ENVELOPE_VERSION,
  civEnvelopeId,
  civWatermarkAdd,
  civWatermarkHas,
  EMPTY_CIV_WATERMARK,
  type CivEnvelope,
  type CivEnvelopeKind,
  type CivReceiptWatermark,
} from '@aivilization/sim-core';
import { nextInterTownDepartureAt } from '@aivilization/commerce';
import type { TownDefinition } from '../townDefinition';
import type { CivFederationTerms, InterTownRouteTerms } from '../interTownTradeTerms';

const HOUR_MS = 3_600_000;

/** The federation clause of a member town, or `undefined` for a town that never joined. */
export function federationTermsOf(definition: TownDefinition): CivFederationTerms | undefined {
  return definition.civ?.trade?.federation;
}

/** The line between this town and `toTown`, if one exists. */
export function interTownRouteTo(
  federation: CivFederationTerms,
  toTown: string,
): InterTownRouteTerms | undefined {
  if (toTown === federation.townId) return undefined;
  return federation.routes.find(
    (route) => route.towns.includes(toTown) && route.towns.includes(federation.townId),
  );
}

/** Every town one line away, ascending. */
export function interTownNeighbours(federation: CivFederationTerms): string[] {
  return [
    ...new Set(
      federation.routes.flatMap((route) => route.towns.filter((t) => t !== federation.townId)),
    ),
  ].sort();
}

/** The unit weight of a good: the port table first (CF4), then the trade clause's own table. */
export function interTownUnitWeightKg(
  definition: TownDefinition,
  commodity: string,
): number | undefined {
  const port = definition.w1?.port.goods.find((good) => good.commodity === commodity);
  if (port !== undefined) return port.unitWeightKg;
  return definition.civ?.trade?.trade?.unitWeightsKg?.[commodity];
}

/** When a message sent now on this line is delivered. */
export function interTownMessageDeliverAt(route: InterTownRouteTerms, sentAt: number): number {
  return sentAt + route.messageLatencyMs;
}

/** When goods handed to the trunk carrier now leave and arrive. */
export function interTownFreightSchedule(
  federation: CivFederationTerms,
  route: InterTownRouteTerms,
  at: number,
): { readonly departsAt: number; readonly arrivesAt: number } {
  const departsAt = nextInterTownDepartureAt({
    departures: route.freight.departures,
    at,
    startsAt: federation.startsAt,
    dayLengthMs: federation.dayLengthMs,
  });
  const travelMs = Math.ceil((route.distanceKm / route.freight.speedKmPerHour) * HOUR_MS);
  return { departsAt, arrivesAt: departsAt + travelMs };
}

/** One outbound envelope from this town. */
export function interTownEnvelope<TPayload extends Readonly<Record<string, unknown>>>(input: {
  readonly federation: CivFederationTerms;
  readonly kind: CivEnvelopeKind;
  readonly toTown: string;
  readonly channelSeq: number;
  readonly sentAt: number;
  readonly deliverAt: number;
  readonly payload: TPayload;
}): CivEnvelope {
  const { federation } = input;
  return {
    version: CIV_ENVELOPE_VERSION,
    envelopeId: civEnvelopeId(
      federation.civilizationId,
      federation.townId,
      input.toTown,
      input.channelSeq,
    ),
    civilizationId: federation.civilizationId,
    kind: input.kind,
    fromTown: federation.townId,
    toTown: input.toTown,
    channelSeq: input.channelSeq,
    sentAt: input.sentAt,
    deliverAt: input.deliverAt,
    payload: input.payload,
  };
}

/** `(fromTown, channelSeq)` of an envelope id `<civ>:<from>><to>:<seq>`. */
export function interTownEnvelopeChannel(envelopeId: string): {
  readonly fromTown: string;
  readonly toTown: string;
  readonly channelSeq: number;
} {
  const match = /:([^:>]+)>([^:>]+):(\d+)$/.exec(envelopeId);
  if (match === null) throw new Error(`inter-town-envelope-id:${envelopeId}`);
  return { fromTown: match[1]!, toTown: match[2]!, channelSeq: Number(match[3]) };
}

/** Has this town already received the envelope (its channel watermark covers the seq)? */
export function interTownReceived(
  received: Readonly<Record<string, CivReceiptWatermark>>,
  envelopeId: string,
): boolean {
  const { fromTown, channelSeq } = interTownEnvelopeChannel(envelopeId);
  return civWatermarkHas(received[fromTown] ?? EMPTY_CIV_WATERMARK, channelSeq);
}

/** Record one received envelope; throws `civ-envelope-duplicate:<seq>` on a repeat (CA3). */
export function withInterTownReceipt(
  received: Readonly<Record<string, CivReceiptWatermark>>,
  envelopeId: string,
): Readonly<Record<string, CivReceiptWatermark>> {
  const { fromTown, channelSeq } = interTownEnvelopeChannel(envelopeId);
  return {
    ...received,
    [fromTown]: civWatermarkAdd(received[fromTown] ?? EMPTY_CIV_WATERMARK, channelSeq),
  };
}
