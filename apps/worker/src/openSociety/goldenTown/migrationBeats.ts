/**
 * W5 block Ⅱ's golden-federation beats (RFC W5 §9; evidence grade: scripted fixture, never a live
 * civilization and never a claim about scale).
 *
 * The three golden towns (`migration/goldenFederation.ts`: the real civ-v5 members, eight cast
 * people each) run as real `OpenSocietyRuntime`s with their own journals under one civilization
 * directory (`towns/<townId>/`). A scripted epoch loop stands in for the coordinator (block Ⅰ's
 * kernel): per one-hour epoch, each town in ascending id receives its due envelopes at exactly
 * their `deliverAt` and advances to the epoch's end; at the barrier the committed outboxes are
 * appended to a hash-chained ledger in send order, then one checkpoint with the migration custody.
 * The loop only drives clocks, delivers and reads outboxes; it holds no town state (D1, CA4).
 *
 * `MIGRATION_BEATS` names each beat (one success path and one named refusal per block Ⅱ key at
 * least); `runMigrationBeats` plays them and returns what each beat observed.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  canonicalJsonDigest,
  compareCivDelivery,
  compareCivSend,
  type CivEnvelope,
  type CivLedgerRecord,
} from '@aivilization/sim-core';
import { CIV_V5_TOWNS, type CivV5TownId } from '@aivilization/content/civilization2024V5';
import {
  civPopulationOf,
  readCivMigration,
  readCivPresence,
  type WorldProjection,
} from '@aivilization/world';
import { OpenSocietyRuntime } from '../runtime';
import type { OpenToolResult } from '@aivilization/agent-runtime';
import { goldenFederationManifests } from '../migration/goldenFederation';
import type { CivScenarioBeat } from './civBeatTypes';

export const GOLDEN_FEDERATION_EPOCH_MS = 3_600_000;
const HOUR = 3_600_000;

export const MIGRATION_BEATS: readonly CivScenarioBeat[] = [
  {
    beat: 'gazette-one-day-late',
    feature: 'town-gazette-v1',
    kind: 'success',
    summary: "Qingshui's day-0 gazette is readable in Dongdu only after its one-day delivery.",
    trace: { latencyMs: 86_400_000 },
  },
  {
    beat: 'gazette-not-yet-arrived',
    feature: 'town-gazette-v1',
    kind: 'refusal',
    summary: 'Before delivery Dongdu cannot read the gazette: it has not arrived.',
    refusal: 'gazette-not-received',
    trace: {},
  },
  {
    beat: 'settle',
    feature: 'inter-town-migration-v1',
    kind: 'success',
    summary:
      'Li Qi settles from Qingshui in Dongdu: departed at home with the record kept, present and registered in Dongdu with exactly the carried cash.',
    trace: { cashCents: 50_000 },
  },
  {
    beat: 'sojourn-and-return',
    feature: 'inter-town-migration-v1',
    kind: 'success',
    summary:
      'Wang Yao sojourns in Dongdu (home settlement stops), then returns home with part of the cash.',
    trace: { cashCents: 20_000, returnCents: 10_000 },
  },
  {
    beat: 'quota-full-turned-back',
    feature: 'inter-town-migration-v1',
    kind: 'refusal',
    summary: "Beiling's voted ceiling is full: Wang Xiu is carried home with every cent.",
    refusal: 'migration:quota-full',
    trace: { cashCents: 30_000 },
  },
  {
    beat: 'not-at-station',
    feature: 'inter-town-migration-v1',
    kind: 'refusal',
    summary: 'A resident at home cannot depart: only the passenger station has departures.',
    refusal: 'migration:not-at-station',
    trace: {},
  },
  {
    beat: 'office-held',
    feature: 'inter-town-migration-v1',
    kind: 'refusal',
    summary: 'The bank officer must resign the grant before leaving.',
    refusal: 'migration:office-held',
    trace: {},
  },
  {
    beat: 'dependents',
    feature: 'inter-town-migration-v1',
    kind: 'refusal',
    summary: 'A statutory guardian of a minor cannot leave alone (whole-household moves are W6).',
    refusal: 'migration:dependents',
    trace: {},
  },
];

/** The civilization directory's town root. */
export const goldenTownRoot = (civRoot: string, townId: string): string =>
  join(civRoot, 'towns', townId);

export type GoldenFederationEpoch = {
  readonly epoch: number;
  readonly endsAt: number;
  readonly delivered: number;
  readonly sent: number;
  /** Present actor ids by town, and actors in journey (ledger custody). */
  readonly present: Readonly<Record<string, readonly string[]>>;
  readonly inJourney: readonly string[];
  readonly travelCents: number;
  /** Σ M0 of the three towns, in cents. */
  readonly m0Cents: number;
};

export type GoldenFederation = {
  readonly civRoot: string;
  readonly runtimes: Readonly<Record<CivV5TownId, OpenSocietyRuntime>>;
  readonly ledger: readonly CivLedgerRecord[];
  readonly epochs: readonly GoldenFederationEpoch[];
  readonly now: number;
  feature(
    townId: CivV5TownId,
    actorId: string,
    operation: string,
    payload?: Record<string, unknown>,
  ): OpenToolResult;
  /** Run whole epochs until the clock reaches `until` (a multiple of the epoch). */
  runUntil(until: number): void;
  /** Deliver one envelope again (CA3 probe). */
  redeliver(envelope: CivEnvelope): OpenToolResult;
  close(): void;
};

const cents = (yuan: number): number => Math.round(yuan * 100);

/** The travel custody at an instant: journeys sent and not yet delivered. */
function travelAt(ledger: readonly CivLedgerRecord[], at: number) {
  let travelCents = 0;
  const inJourney: string[] = [];
  for (const record of ledger) {
    if (record.kind !== 'envelope' || record.envelope.kind !== 'migration.journey') continue;
    if (record.envelope.sentAt > at || record.envelope.deliverAt <= at) continue;
    const journey = (
      record.envelope.payload as { journey?: { actorId: string; cashCents: number } }
    ).journey;
    travelCents += journey?.cashCents ?? 0;
    if (journey !== undefined) inJourney.push(journey.actorId);
  }
  return { travelCents, inJourney: inJourney.sort() };
}

export function openGoldenFederation(
  civRoot: string,
  options: {
    readonly immigration?: Parameters<typeof goldenFederationManifests>[0];
  } = {},
): GoldenFederation {
  const manifests = goldenFederationManifests(options.immigration);
  const runtimes = Object.fromEntries(
    CIV_V5_TOWNS.map(({ townId }) => {
      const root = goldenTownRoot(civRoot, townId);
      mkdirSync(root, { recursive: true });
      return [townId, new OpenSocietyRuntime(root, manifests[townId])];
    }),
  ) as Record<CivV5TownId, OpenSocietyRuntime>;
  const order = Object.keys(runtimes).sort() as CivV5TownId[];
  const ledger: CivLedgerRecord[] = [];
  const epochs: GoldenFederationEpoch[] = [];
  const cursors: Record<string, number> = Object.fromEntries(order.map((t) => [t, 0]));
  const pending: CivEnvelope[] = [];
  const delivered = new Set<string>();
  let head = `genesis:${canonicalJsonDigest({ golden: 'w5-block-2', towns: order })}`;
  let now = 0;
  let n = 0;
  const link = <T extends object>(record: T) => {
    const body = {
      ...record,
      version: 'civilization-ledger-v1',
      index: ledger.length,
      previousHash: head,
    };
    const hash = canonicalJsonDigest(body);
    head = hash;
    return { ...body, hash } as unknown as CivLedgerRecord;
  };
  const advanceTo = (runtime: OpenSocietyRuntime, at: number) => {
    const delta = at - runtime.state.world.clock.now;
    if (delta < 0) throw new Error('civ:delivery-overrun');
    if (delta > 0) {
      const result = runtime.advanceTime(delta, `civ-advance-${++n}`);
      if (!result.ok) throw new Error(`civ-advance-failed:${result.error}`);
    }
  };
  const barrier = (epoch: number, endsAt: number, deliveredCount: number) => {
    const sent: CivEnvelope[] = [];
    for (const townId of order) {
      const outbox = runtimes[townId].committedOutbox(cursors[townId]!);
      for (const entry of outbox) sent.push(entry.envelope);
      cursors[townId] = runtimes[townId].state.revision;
    }
    sent.sort(compareCivSend);
    for (const envelope of sent) {
      ledger.push(link({ kind: 'envelope', envelope }));
      pending.push(envelope);
    }
    const custody = travelAt(ledger, endsAt);
    const present = Object.fromEntries(
      order.map((townId) => [townId, civPopulationOf(runtimes[townId].state.world).present]),
    );
    ledger.push(
      link({
        kind: 'epoch',
        epoch,
        endsAt,
        towns: Object.fromEntries(
          order.map((townId) => {
            const state = runtimes[townId].state;
            return [
              townId,
              {
                worldSequence: state.worldSequence,
                chainHead: runtimes[townId].journal.commits.at(-1)?.hash ?? 'genesis',
                outboxCursor: cursors[townId]!,
                present: present[townId]!.length,
                sojourning: civPopulationOf(state.world).sojourning.length,
              },
            ];
          }),
        ),
        custody: { escrowCents: 0, transit: {}, ...custody },
      }),
    );
    epochs.push({
      epoch,
      endsAt,
      delivered: deliveredCount,
      sent: sent.length,
      present,
      inJourney: custody.inJourney,
      travelCents: custody.travelCents,
      m0Cents: order.reduce((sum, t) => sum + cents(runtimes[t].state.world.moneySupply), 0),
    });
  };
  return {
    civRoot,
    runtimes,
    ledger,
    epochs,
    get now() {
      return now;
    },
    feature(townId, actorId, operation, payload = {}) {
      const runtime = runtimes[townId];
      runtime.beginTurn(actorId);
      const result = runtime.invoke(actorId, {
        name: 'feature.invoke',
        arguments: { operation, payload: JSON.stringify(payload) },
        requestId: `golden-${townId}-${++n}`,
      });
      runtime.finishTurn(actorId, { summary: 'golden federation script' });
      return result;
    },
    runUntil(until) {
      while (now < until) {
        const from = now;
        const to = now + GOLDEN_FEDERATION_EPOCH_MS;
        let count = 0;
        for (const townId of order) {
          const runtime = runtimes[townId];
          const due = pending
            .filter((e) => e.toTown === townId && e.deliverAt > from && e.deliverAt <= to)
            .filter((e) => !delivered.has(e.envelopeId))
            .sort(compareCivDelivery);
          for (const envelope of due) {
            advanceTo(runtime, envelope.deliverAt);
            const [result] = runtime.receiveFederationEnvelopes([envelope]);
            if (!result?.ok)
              throw new Error(`civ-delivery-refused:${envelope.envelopeId}:${result?.error}`);
            delivered.add(envelope.envelopeId);
            count += 1;
          }
          advanceTo(runtime, to);
        }
        now = to;
        barrier(epochs.length, to, count);
      }
    },
    redeliver(envelope) {
      return runtimes[envelope.toTown as CivV5TownId].receiveFederationEnvelopes([envelope])[0]!;
    },
    close() {
      for (const runtime of Object.values(runtimes)) runtime.close();
    },
  };
}

/** A resident's presence row in one town (`present` when no row). */
export function presenceIn(world: WorldProjection, actorId: string): string {
  return readCivPresence(world)?.residents[actorId]?.status ?? 'present';
}

/** The journey records of one town's block Ⅱ sidecar. */
export function journeysIn(world: WorldProjection) {
  return readCivMigration(world)?.journeys ?? {};
}

export { HOUR as GOLDEN_FEDERATION_HOUR };
