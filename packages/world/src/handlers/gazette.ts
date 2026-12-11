/**
 * `town-gazette-v1` world orchestration (W5 block Ⅱ, RFC W5 D11).
 *
 * The gazette is a government publication: `@aivilization/governance` builds it from numbers the
 * caller already read from this town's published facts; this file only sends it. One fact,
 * `TownGazettePublished`, carries the gazette and one `gazette.issue` envelope per neighbour,
 * delivered after the line's gazette latency. A received gazette is checked for structure and
 * stored as it arrived; nobody here ever reads a neighbour's state.
 */
import {
  CIV_ENVELOPE_VERSION,
  civEnvelopeId,
  createEventEnvelope,
  type CivEnvelope,
} from '@aivilization/sim-core';
import { assertTownGazette, buildTownGazette, type TownGazette } from '@aivilization/governance';
import type { WorldEvent } from '../events';
import type { WorldProjection } from '../projection';
import type { CivFederationTerms } from '../interTownTradeTerms';
import { civDayOf, civNeighbours, civRouteTo, readCivMigration } from './migration';

type EventContext = {
  readonly projection: WorldProjection;
  readonly federation: CivFederationTerms;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
};

/** Today's gazette and its envelopes, or `undefined` when today's is already published. */
export function townGazettePublishedEvent(
  input: EventContext & { readonly published: Readonly<Partial<Record<string, number>>> },
): WorldEvent | undefined {
  const { projection: w, federation } = input;
  const at = w.clock.now;
  const day = civDayOf(federation, at);
  if (readCivMigration(w)?.gazettes.published[String(day)] !== undefined) return undefined;
  const gazette = buildTownGazette({
    townId: federation.townId,
    day,
    asOf: at,
    published: input.published,
  });
  const envelopes: CivEnvelope<{ readonly gazette: TownGazette }>[] = civNeighbours(federation).map(
    (toTown) => ({
      version: CIV_ENVELOPE_VERSION,
      envelopeId: civEnvelopeId(
        federation.civilizationId,
        federation.townId,
        toTown,
        input.nextSequence,
      ),
      civilizationId: federation.civilizationId,
      kind: 'gazette.issue',
      fromTown: federation.townId,
      toTown,
      channelSeq: input.nextSequence,
      sentAt: at,
      deliverAt: at + civRouteTo(federation, toTown)!.gazetteLatencyMs,
      payload: { gazette },
    }),
  );
  return createEventEnvelope({
    id: `${input.requestId}:TownGazettePublished:${day}`,
    simulationId: input.simulationId,
    commandId: input.requestId,
    type: 'TownGazettePublished' as const,
    occurredAt: at,
    sequence: input.nextSequence,
    payload: { gazette, envelopes, at },
  });
}

/** A `gazette.issue` envelope reaching this town: the receipt fact, exactly as it arrived. */
export function townGazetteReceivedEvent(
  input: EventContext & { readonly envelope: CivEnvelope },
): WorldEvent {
  const gazette = (input.envelope.payload as { readonly gazette: TownGazette }).gazette;
  assertTownGazette(gazette);
  if (gazette.townId !== input.envelope.fromTown) throw new Error('gazette-sender-mismatch');
  return createEventEnvelope({
    id: `${input.requestId}:TownGazetteReceived`,
    simulationId: input.simulationId,
    commandId: input.requestId,
    type: 'TownGazetteReceived' as const,
    occurredAt: input.projection.clock.now,
    sequence: input.nextSequence,
    payload: { envelopeId: input.envelope.envelopeId, gazette, at: input.projection.clock.now },
  });
}

/** The latest gazette received from a town (or the one of a given day), as it arrived here. */
export function receivedGazette(
  projection: WorldProjection,
  townId: string,
  day?: number,
): TownGazette | undefined {
  const byDay = readCivMigration(projection)?.gazettes.received[townId] ?? {};
  if (day !== undefined) return byDay[String(day)];
  const days = Object.keys(byDay)
    .map(Number)
    .sort((a, b) => b - a);
  return days.length === 0 ? undefined : byDay[String(days[0])];
}
