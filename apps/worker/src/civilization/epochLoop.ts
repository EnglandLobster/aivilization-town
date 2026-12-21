/**
 * The civilization coordinator's epoch loop (W5 block Ⅰ, RFC W5 D1–D4, §4 纪元循环).
 *
 * The coordinator holds no town state and writes no town rule (D1), and has no resident identity
 * (CA4). Per epoch `(T, T + E]` it runs every town at once (CF1 makes them independent within an
 * epoch; the readings, the ledger and the checkpoint are taken in ascending town id), and per
 * town it only:
 *
 * 0. sweeps the outboxes once more at `T` (an act committed at exactly `T` after the last barrier is
 *    due no earlier than `T + E`, so it belongs to this epoch's deliveries);
 * 1. delivers each due envelope at exactly its `deliverAt` (advance the clock there, then receive:
 *    one `system` commit each), then advances the town to `T + E`;
 * 2. at the barrier, reads every town's committed outbox after its cursor and appends the envelopes
 *    to the ledger in `(sentAt, fromTown, channelSeq)` order — each must be delivered after `T + E`
 *    (CF1 makes that so; otherwise `civ:delivery-overrun`, CV5b); envelopes due exactly at `T + E`
 *    are delivered at that boundary before the checkpoint (see below);
 * 3. writes the epoch checkpoint (each town's world sequence, chain head, outbox cursor and
 *    population; the civilization custody) after CV1–CV3 hold, and stops the run on any failure.
 *
 * A free-mode resident wake due at `T` runs at the start of epoch `(T, T + E]` while the town's
 * clock is still `T`, after the opening sweep. The minimum latency E makes an envelope it sends due
 * at exactly `T + E`, the closing boundary of this epoch. Every envelope due at `T + E` is therefore
 * delivered after every town has run its epoch (and after late opening-boundary sends are read),
 * in delivery order, before the barrier sweep and checkpoint. Only an envelope due before `T + E`
 * is an overrun.
 *
 * Every kind's latency is at least E (CF1), so nothing sent in an epoch arrives in it: towns are
 * independent within an epoch and need no rollback (D2). Recovery restarts at the last checkpoint:
 * the cursors come from it, the outboxes are rescanned (the ledger appends by id), and a town that
 * already received an envelope refuses it again by name (CA3), which the loop counts as delivered.
 */
import {
  assertCivEnvelope,
  canonicalJsonDigest,
  compareCivDelivery,
  EMPTY_CIV_CUSTODY,
  type CivCustodySnapshot,
  type CivEnvelope,
  type CivLedgerEpochRecord,
  type CivLedgerRecord,
  type CivTownCheckpoint,
} from '@aivilization/sim-core';
import {
  civBilateralMirrorFailures,
  civGoodsConservationFailures,
  civMoneyConservationFailures,
  type CivConservationFailure,
  type CivTownGoodsReading,
  type CivTownMoneyReading,
  type InterTownBilateralReading,
} from '@aivilization/economy';
import { civCustodyOf } from './conservation/index';
import { tradeCustodyFold } from './conservation/trade';
import { forEachCommittedRecord } from '../openSociety/journal';
import { outboxOfCommits } from '../openSociety/federation/outbox';
import type { OpenSocietyCommit } from '../openSociety/types';
import { computeInternalCirculationShare, computeOutsideValveScale } from '@aivilization/world';
import { civLedgerEnvelopes, type CivLedger } from './civLedger';
import { deliveriesFor, epochWindow } from './envelopeRouter';

/** What a town tells the coordinator at a barrier (its own committed facts, read only). */
export type CivTownReading = {
  readonly checkpoint: Omit<CivTownCheckpoint, 'outboxCursor'>;
  readonly money: CivTownMoneyReading;
  readonly goods: readonly CivTownGoodsReading[];
  readonly bilateral: readonly InterTownBilateralReading[];
  /** Cumulative external trade volume (cents) across Outside Node 0 boundary (optional). */
  readonly externalTradeVolumeCents?: number;
};

export type CivTownHandle = {
  readonly townId: string;
  /** Advance this town's clock to exactly `at` (never back; free mode stops there, never beyond). */
  runUntil(at: number): Promise<void>;
  /** Receive envelopes at the current instant, each its own `system` commit. */
  receive(
    envelopes: readonly CivEnvelope[],
  ): readonly { readonly ok: boolean; readonly reason?: string }[];
  /** Envelopes committed after journal sequence `since`, with the sequence that sent each. */
  committedOutbox(since: number): readonly {
    readonly sequence: number;
    readonly envelope: CivEnvelope;
  }[];
  /** The town's barrier reading. */
  reading(): CivTownReading;
};

export type CivEpochResult = {
  readonly epoch: number;
  readonly endsAt: number;
  readonly delivered: number;
  readonly sent: number;
  readonly outsideValveScale?: number;
  readonly interTownTradeVolumeCents?: number;
  readonly externalTradeVolumeCents?: number;
  readonly internalCirculationShare?: number | null;
};

/** Where the loop stands: the next epoch and each town's outbox cursor. */
export type CivCoordinatorState = {
  readonly epoch: number;
  readonly cursors: Readonly<Record<string, number>>;
};

export type CivClock = { readonly startsAt: number; readonly epochMs: number };

/** A fresh coordinator (no checkpoint yet), or the one the last checkpoint implies. */
export function recoverCivCoordinator(
  records: readonly CivLedgerRecord[],
  townIds: readonly string[],
): CivCoordinatorState {
  let last: CivLedgerEpochRecord | undefined;
  for (const record of records) if (record.kind === 'epoch') last = record;
  return {
    epoch: last === undefined ? 0 : last.epoch + 1,
    cursors: Object.fromEntries(
      townIds.map((townId) => [townId, last?.towns[townId]?.outboxCursor ?? 0]),
    ),
  };
}

/** The custody at `endsAt`: the ledger as if that checkpoint were its last record. */
export function civCustodyAt(
  records: readonly CivLedgerRecord[],
  endsAt: number,
): CivCustodySnapshot {
  return civCustodyOf({ records: [...records, checkpointShell(endsAt)] });
}

function checkpointShell(endsAt: number): CivLedgerEpochRecord {
  return {
    version: 'civilization-ledger-v1',
    kind: 'epoch',
    index: -1,
    previousHash: '',
    hash: '',
    epoch: -1,
    endsAt,
    towns: {},
    custody: EMPTY_CIV_CUSTODY,
  };
}

/** CV1–CV3 at a barrier, over the towns' readings and the ledger's custody. */
export function civConservationFailuresAt(
  readings: readonly CivTownReading[],
  records: readonly CivLedgerRecord[],
  endsAt: number,
): CivConservationFailure[] {
  const custody = civCustodyAt(records, endsAt);
  const fold = tradeCustodyFold({ records: [...records, checkpointShell(endsAt)] });
  return [
    ...civMoneyConservationFailures({
      towns: readings.map((reading) => reading.money),
      escrowCents: custody.escrowCents,
      travelCents: custody.travelCents,
    }),
    ...civGoodsConservationFailures({
      goods: readings.flatMap((reading) => reading.goods),
      transit: custody.transit,
    }),
    ...civBilateralMirrorFailures({
      readings: readings.flatMap((reading) => reading.bilateral),
      custody: fold,
    }),
  ];
}

/** Run one epoch over every town; throws `civ:…` when a town refuses mail or an invariant fails. */
export async function runCivEpoch(input: {
  readonly clock: CivClock;
  readonly towns: readonly CivTownHandle[];
  readonly ledger: CivLedger;
  readonly state: CivCoordinatorState;
}): Promise<{
  readonly result: CivEpochResult;
  readonly state: CivCoordinatorState;
  readonly checkpoint: CivLedgerEpochRecord;
}> {
  const { clock, ledger, state } = input;
  const towns = [...input.towns].sort((a, b) => (a.townId < b.townId ? -1 : 1));
  const window = epochWindow(clock.startsAt, clock.epochMs, state.epoch);
  const cursors: Record<string, number> = { ...state.cursors };
  // Opening sweep: what towns committed at exactly `T` after the last barrier (acts at the
  // boundary) is due no earlier than `T + E`, so it is delivered in this epoch.
  const opening = collectOutboxes(towns, cursors, window.from);
  let sentCount = ledger.appendEnvelopes(opening).length;
  const pending = civLedgerEnvelopes(ledger.records());
  // Towns run their epoch at the same time: every kind's latency is at least E (CF1), so nothing
  // one town does in `(T, T + E]` reaches another before the barrier, and each town's journal is
  // the same whatever the others do meanwhile. Within a town, deliveries and the run to `T + E`
  // stay in order. A failure is reported for the first failing town in ascending id, after every
  // town has stopped, so the outcome does not depend on which finished first.
  const runs = await Promise.allSettled(
    towns.map(async (town) => {
      let received = 0;
      for (const envelope of deliveriesFor(pending, town.townId, window)) {
        // Closing-boundary deliveries wait until every town has run and late opening-boundary sends
        // are known, so they can all be delivered in one `(deliverAt, fromTown, channelSeq)` order.
        if (envelope.deliverAt === window.to) continue;
        await town.runUntil(envelope.deliverAt);
        const [receipt] = town.receive([envelope]);
        if (receipt?.ok === true) received += 1;
        else if (!receipt?.reason?.startsWith('civ-envelope-duplicate'))
          throw new Error(
            `civ:receipt-refused:${envelope.envelopeId}:${receipt?.reason ?? 'none'}`,
          );
      }
      await town.runUntil(window.to);
      return received;
    }),
  );
  let delivered = 0;
  for (const run of runs) {
    if (run.status === 'rejected') throw run.reason;
    delivered += run.value;
  }
  // Closing-boundary deliveries: envelopes already in the ledger due at `T + E`, plus acts
  // committed at exactly `T` while the epoch ran (after the opening sweep) whose minimum latency
  // puts them due at this boundary. They are delivered now, at their exact `deliverAt`; anything
  // due earlier is a genuine overrun.
  const boundaryDue = new Map<string, CivEnvelope>();
  for (const envelope of pending)
    if (envelope.deliverAt === window.to) boundaryDue.set(envelope.envelopeId, envelope);
  for (const town of towns)
    for (const entry of town.committedOutbox(cursors[town.townId] ?? 0)) {
      const envelope = entry.envelope;
      if (envelope.fromTown !== town.townId)
        throw new Error(`civ:outbox-foreign:${envelope.envelopeId}`);
      if (envelope.deliverAt < window.to)
        throw new Error(`civ:delivery-overrun:${envelope.envelopeId}`);
      if (envelope.deliverAt === window.to) boundaryDue.set(envelope.envelopeId, envelope);
    }
  const boundaryHandled = new Set<string>();
  for (const town of towns) {
    const due = [...boundaryDue.values()]
      .filter((envelope) => envelope.toTown === town.townId)
      .sort(compareCivDelivery);
    for (const envelope of due) {
      const [receipt] = town.receive([envelope]);
      boundaryHandled.add(envelope.envelopeId);
      if (receipt?.ok === true) delivered += 1;
      else if (!receipt?.reason?.startsWith('civ-envelope-duplicate'))
        throw new Error(`civ:receipt-refused:${envelope.envelopeId}:${receipt?.reason ?? 'none'}`);
    }
  }
  // Barrier: every town's committed outbox after its cursor, each due after this epoch (CV5b),
  // accepting an envelope due exactly at `T + E` only if it was delivered above. Receipts at the
  // boundary may have committed replies; they belong to this epoch's ledger too, as in the
  // ordinary in-loop delivery path.
  sentCount += ledger.appendEnvelopes(
    collectOutboxes(towns, cursors, window.to, boundaryHandled),
  ).length;
  const readings = towns.map((town) => town.reading());
  const failures = civConservationFailuresAt(readings, ledger.records(), window.to);
  if (failures.length > 0)
    throw new Error(
      `civ:conservation:${failures.map((f) => `${f.invariant}:${f.detail}`).join(',')}`,
    );
  const checkpoint = ledger.appendCheckpoint({
    epoch: state.epoch,
    endsAt: window.to,
    towns: Object.fromEntries(
      towns.map((town, index) => [
        town.townId,
        { ...readings[index]!.checkpoint, outboxCursor: cursors[town.townId] ?? 0 },
      ]),
    ),
    custody: civCustodyAt(ledger.records(), window.to),
  });
  const interTownTradeVolumeCents = readings.reduce(
    (sum, r) => sum + r.bilateral.reduce((s, f) => s + Math.max(0, f.settlementsCents), 0),
    0,
  );
  const externalTradeVolumeCents = readings.reduce(
    (sum, r) => sum + Math.max(0, r.externalTradeVolumeCents ?? 0),
    0,
  );
  const outsideValveScale = computeOutsideValveScale(towns.length);
  const internalCirculationShare = computeInternalCirculationShare({
    interTownVolumeCents: interTownTradeVolumeCents,
    externalVolumeCents: externalTradeVolumeCents,
  });
  return {
    result: {
      epoch: state.epoch,
      endsAt: window.to,
      delivered,
      sent: sentCount,
      outsideValveScale,
      interTownTradeVolumeCents,
      externalTradeVolumeCents,
      internalCirculationShare,
    },
    state: { epoch: state.epoch + 1, cursors },
    checkpoint,
  };
}

/**
 * Read every town's outbox after its cursor (advancing it); each must be due after `after`. An
 * envelope due exactly at `after` is allowed only when listed in `boundaryDelivered` (already
 * delivered at this boundary); the opening sweep passes no such set.
 */
function collectOutboxes(
  towns: readonly CivTownHandle[],
  cursors: Record<string, number>,
  after: number,
  boundaryDelivered?: ReadonlySet<string>,
): CivEnvelope[] {
  const sent: CivEnvelope[] = [];
  for (const town of towns)
    for (const entry of town.committedOutbox(cursors[town.townId] ?? 0)) {
      cursors[town.townId] = Math.max(cursors[town.townId] ?? 0, entry.sequence);
      const envelope = entry.envelope;
      if (envelope.fromTown !== town.townId)
        throw new Error(`civ:outbox-foreign:${envelope.envelopeId}`);
      if (
        envelope.deliverAt < after ||
        (envelope.deliverAt === after && !boundaryDelivered?.has(envelope.envelopeId))
      )
        throw new Error(`civ:delivery-overrun:${envelope.envelopeId}`);
      sent.push(envelope);
    }
  return sent;
}

/** Run epochs until the civilization clock reaches `until` (inclusive of the epoch ending there). */
export async function runCivUntil(input: {
  readonly clock: CivClock;
  readonly towns: readonly CivTownHandle[];
  readonly ledger: CivLedger;
  readonly state: CivCoordinatorState;
  readonly until: number;
}): Promise<{ readonly state: CivCoordinatorState; readonly results: readonly CivEpochResult[] }> {
  let state = input.state;
  const results: CivEpochResult[] = [];
  while (epochWindow(input.clock.startsAt, input.clock.epochMs, state.epoch).to <= input.until) {
    const step = await runCivEpoch({ ...input, state });
    results.push(step.result);
    state = step.state;
  }
  return { state, results };
}

// --- verification (`civ verify`) ----------------------------------------------------------------

/** Every envelope a town directory's journal committed (its whole outbox, read only). */
export function townOutboxFromJournal(townDir: string): CivEnvelope[] {
  const commits: OpenSocietyCommit[] = [];
  forEachCommittedRecord(townDir, (commit) => commits.push(commit));
  return outboxOfCommits(commits, 0).map((entry) => entry.envelope);
}

/**
 * The whole-history check of a stopped civilization: every envelope well formed and delivered no
 * sooner than one epoch after it was sent (CF1, CV5b); every checkpoint's custody equal to the fold
 * of the ledger before it; and, for each town whose outbox is given, the ledger equal to what that
 * town's own journal sent up to the last checkpoint (the ledger is rebuildable, CV5a). Named
 * failures; empty when the history holds. (The chain itself is verified when the ledger opens.)
 */
export function civHistoryFailures(input: {
  readonly epochMs: number;
  readonly records: readonly CivLedgerRecord[];
  readonly townOutboxes?: Readonly<Record<string, readonly CivEnvelope[]>>;
}): string[] {
  const failures: string[] = [];
  let lastEndsAt = 0;
  input.records.forEach((record, index) => {
    if (record.kind === 'envelope') {
      try {
        assertCivEnvelope(record.envelope);
      } catch (error) {
        failures.push(`envelope:${index}:${error instanceof Error ? error.message : 'invalid'}`);
      }
      if (record.envelope.deliverAt - record.envelope.sentAt < input.epochMs)
        failures.push(`CV5b:${record.envelope.envelopeId}`);
      return;
    }
    lastEndsAt = record.endsAt;
    const expected = civCustodyAt(input.records.slice(0, index), record.endsAt);
    if (canonicalJsonDigest(expected) !== canonicalJsonDigest(record.custody))
      failures.push(`custody:epoch:${record.epoch}`);
  });
  const ledgerIds = new Set(civLedgerEnvelopes(input.records).map((e) => e.envelopeId));
  for (const [townId, outbox] of Object.entries(input.townOutboxes ?? {})) {
    const sent = new Set(outbox.map((envelope) => envelope.envelopeId));
    for (const envelope of civLedgerEnvelopes(input.records))
      if (envelope.fromTown === townId && !sent.has(envelope.envelopeId))
        failures.push(`CV5a:not-in-journal:${envelope.envelopeId}`);
    for (const envelope of outbox)
      if (envelope.sentAt < lastEndsAt && !ledgerIds.has(envelope.envelopeId))
        failures.push(`CV5a:not-in-ledger:${envelope.envelopeId}`);
  }
  return failures;
}
