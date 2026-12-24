/**
 * Regression for `civ:delivery-overrun` at an epoch boundary: a free-mode wake due at `T` runs at
 * the start of `(T, T + E]` while the clock is still `T`, after the opening sweep. With minimum
 * latency E its envelope is due at exactly `T + E`, the closing boundary of this epoch. It must be
 * delivered at that boundary (not rejected as an overrun), in delivery order, before the checkpoint;
 * a genuine earlier delivery still fails by name.
 */
import { describe, expect, test } from 'vitest';
import { type CivEnvelope, type CivEnvelopeKind } from '@aivilization/sim-core';
import { openCivLedger } from './civLedger';
import {
  civHistoryFailures,
  recoverCivCoordinator,
  runCivEpoch,
  type CivTownHandle,
  type CivTownReading,
} from './epochLoop';

const HOUR = 3_600_000;
const EPOCH = 12;
const T = EPOCH * HOUR;
const TO = (EPOCH + 1) * HOUR;
const CIV = 'civilization-test';
const BUYER = 'lingkou';
const SELLER = 'chengguan';
const ESCROW_CENTS = 16_000;

type OutboxEntry = { readonly sequence: number; readonly envelope: CivEnvelope };

function envelope(input: {
  readonly kind: CivEnvelopeKind;
  readonly fromTown: string;
  readonly toTown: string;
  readonly channelSeq: number;
  readonly sentAt: number;
  readonly deliverAt: number;
  readonly payload?: Readonly<Record<string, unknown>>;
}): CivEnvelope {
  return {
    version: 'civ-envelope-v1',
    envelopeId: `${CIV}:${input.fromTown}>${input.toTown}:${input.channelSeq}`,
    civilizationId: CIV,
    kind: input.kind,
    fromTown: input.fromTown,
    toTown: input.toTown,
    channelSeq: input.channelSeq,
    sentAt: input.sentAt,
    deliverAt: input.deliverAt,
    payload: input.payload ?? {},
  };
}

/**
 * The buyer commits its acceptance at the opening boundary T. `late` is the failure shape: the
 * commit happens during the epoch's drive, after the opening sweep. Otherwise it was already in the
 * outbox before the epoch opened (an old archive resumed from its last checkpoint).
 */
function buyerTown(accept: CivEnvelope, options: { readonly late: boolean }): CivTownHandle {
  let now = T;
  let sequence = 0;
  const outbox: OutboxEntry[] = [];
  const commit = (entry: CivEnvelope) => {
    sequence += 1;
    outbox.push({ sequence, envelope: entry });
  };
  if (!options.late) commit(accept);
  return {
    townId: BUYER,
    runUntil(at) {
      if (at < now) throw new Error('civ:clock-past:buyer');
      if (at > now) {
        if (options.late && sequence === 0) commit(accept);
        now = at;
      }
      return Promise.resolve();
    },
    receive(envelopes) {
      return envelopes.map(() => ({ ok: false, reason: 'unexpected-receipt' }));
    },
    committedOutbox(since) {
      return outbox.filter((entry) => entry.sequence > since);
    },
    reading(): CivTownReading {
      const escrow = sequence > 0 ? ESCROW_CENTS : 0;
      return {
        checkpoint: {
          worldSequence: sequence,
          chainHead: `buyer-${sequence}`,
          present: 1,
          sojourning: 0,
        },
        money: {
          townId: BUYER,
          m0Cents: 100_000 - escrow,
          openingM0Cents: 100_000,
          worldNetCents: 0,
        },
        goods: [],
        bilateral:
          escrow === 0
            ? []
            : [
                {
                  townId: BUYER,
                  counterparty: SELLER,
                  dispatched: {},
                  arrived: {},
                  escrowPaidCents: escrow,
                  refundsCents: 0,
                  settlementsCents: 0,
                },
              ],
      };
    },
  };
}

/** The seller records the boundary receipt and answers with an ordinary reply at `T + E`. */
function sellerTown(): CivTownHandle & {
  readonly received: readonly { readonly envelope: CivEnvelope; readonly at: number }[];
} {
  let now = T;
  let sequence = 0;
  const outbox: OutboxEntry[] = [];
  const received: { envelope: CivEnvelope; at: number }[] = [];
  const receivedIds = new Set<string>();
  return {
    townId: SELLER,
    received,
    runUntil(at) {
      if (at < now) throw new Error('civ:clock-past:seller');
      now = at;
      return Promise.resolve();
    },
    receive(envelopes) {
      return envelopes.map((entry) => {
        if (entry.toTown !== SELLER) return { ok: false, reason: 'wrong-town' };
        if (receivedIds.has(entry.envelopeId))
          return { ok: false, reason: `civ-envelope-duplicate:${entry.channelSeq}` };
        if (entry.deliverAt !== now)
          return { ok: false, reason: `not-at-deliver-at:${entry.deliverAt}:${now}` };
        receivedIds.add(entry.envelopeId);
        received.push({ envelope: entry, at: now });
        if (sequence === 0) {
          const reply = envelope({
            kind: 'town.public',
            fromTown: SELLER,
            toTown: BUYER,
            channelSeq: 1,
            sentAt: now,
            deliverAt: now + HOUR,
            payload: { counters: [], countersGone: ['reply'], posts: [], postsGone: [] },
          });
          sequence += 1;
          outbox.push({ sequence, envelope: reply });
        }
        return { ok: true };
      });
    },
    committedOutbox(since) {
      return outbox.filter((entry) => entry.sequence > since);
    },
    reading(): CivTownReading {
      return {
        checkpoint: {
          worldSequence: sequence,
          chainHead: `seller-${sequence}`,
          present: 1,
          sojourning: 0,
        },
        // The price comes with the order.
        money: {
          townId: SELLER,
          m0Cents: received.length * ESCROW_CENTS,
          openingM0Cents: 0,
          worldNetCents: 0,
        },
        goods: [],
        bilateral: [
          {
            townId: SELLER,
            counterparty: BUYER,
            dispatched: {},
            arrived: {},
            escrowPaidCents: 0,
            refundsCents: 0,
            settlementsCents: received.length * ESCROW_CENTS,
          },
        ],
      };
    },
  };
}

function acceptance(deliverAt: number): CivEnvelope {
  return envelope({
    kind: 'trade.order',
    fromTown: BUYER,
    toTown: SELLER,
    channelSeq: 102_675,
    sentAt: T,
    deliverAt,
    payload: { order: { orderId: 'lingkou:order:102675', goodsCents: ESCROW_CENTS } },
  });
}

describe('civilization epoch boundary deliveries', () => {
  test('a boundary-time act committed after the opening sweep is delivered at T + E, not overrun', async () => {
    const accept = acceptance(TO);
    const buyer = buyerTown(accept, { late: true });
    const seller = sellerTown();
    const ledger = openCivLedger({ genesisHash: 'genesis:boundary-test' });
    const step = await runCivEpoch({
      clock: { startsAt: 0, epochMs: HOUR },
      towns: [buyer, seller],
      ledger,
      state: { epoch: EPOCH, cursors: { [BUYER]: 0, [SELLER]: 0 } },
    });
    expect(step.result).toEqual({
      epoch: EPOCH,
      endsAt: TO,
      delivered: 1,
      sent: 2,
      interTownTradeVolumeCents: ESCROW_CENTS,
      externalTradeVolumeCents: 0,
      internalCirculationShare: 1,
    });
    expect(seller.received).toHaveLength(1);
    expect(seller.received[0]!.at).toBe(TO);
    expect(seller.received[0]!.envelope.envelopeId).toBe(accept.envelopeId);
    const envelopes = ledger
      .records()
      .flatMap((record) => (record.kind === 'envelope' ? [record.envelope] : []));
    expect(envelopes.map((entry) => entry.envelopeId)).toEqual([
      accept.envelopeId,
      `${CIV}:${SELLER}>${BUYER}:1`,
    ]);
    expect(step.checkpoint.custody.escrowCents).toBe(0);
    expect(step.checkpoint.towns[BUYER]?.outboxCursor).toBe(1);
    expect(step.checkpoint.towns[SELLER]?.outboxCursor).toBe(1);
    expect(step.state.cursors).toEqual({ [BUYER]: 1, [SELLER]: 1 });
    expect(
      civHistoryFailures({
        epochMs: HOUR,
        records: ledger.records(),
        townOutboxes: {
          [BUYER]: buyer.committedOutbox(0).map((entry) => entry.envelope),
          [SELLER]: seller.committedOutbox(0).map((entry) => entry.envelope),
        },
      }),
    ).toEqual([]);
  });

  test('an old archive resume delivers a boundary send already committed before the epoch opened', async () => {
    const accept = acceptance(TO);
    const buyer = buyerTown(accept, { late: false });
    const seller = sellerTown();
    const ledger = openCivLedger({ genesisHash: 'genesis:boundary-test' });
    ledger.appendCheckpoint({
      epoch: EPOCH - 1,
      endsAt: T,
      towns: {
        [BUYER]: {
          worldSequence: 0,
          chainHead: 'buyer-0',
          present: 1,
          sojourning: 0,
          outboxCursor: 0,
        },
        [SELLER]: {
          worldSequence: 0,
          chainHead: 'seller-0',
          present: 1,
          sojourning: 0,
          outboxCursor: 0,
        },
      },
      custody: { escrowCents: 0, travelCents: 0, transit: {}, inJourney: [] },
    });
    const state = recoverCivCoordinator(ledger.records(), [BUYER, SELLER]);
    expect(state).toEqual({ epoch: EPOCH, cursors: { [BUYER]: 0, [SELLER]: 0 } });
    const step = await runCivEpoch({
      clock: { startsAt: 0, epochMs: HOUR },
      towns: [buyer, seller],
      ledger,
      state,
    });
    expect(step.result).toEqual({
      epoch: EPOCH,
      endsAt: TO,
      delivered: 1,
      sent: 2,
      interTownTradeVolumeCents: ESCROW_CENTS,
      externalTradeVolumeCents: 0,
      internalCirculationShare: 1,
    });
    expect(seller.received).toHaveLength(1);
    expect(seller.received[0]!.at).toBe(TO);
    expect(
      civHistoryFailures({
        epochMs: HOUR,
        records: ledger.records(),
        townOutboxes: {
          [BUYER]: buyer.committedOutbox(0).map((entry) => entry.envelope),
          [SELLER]: seller.committedOutbox(0).map((entry) => entry.envelope),
        },
      }),
    ).toEqual([]);
  });

  test('a late envelope due before T + E still fails as delivery-overrun', async () => {
    const accept = acceptance(TO - 1);
    const ledger = openCivLedger({ genesisHash: 'genesis:boundary-test' });
    await expect(
      runCivEpoch({
        clock: { startsAt: 0, epochMs: HOUR },
        towns: [buyerTown(accept, { late: true }), sellerTown()],
        ledger,
        state: { epoch: EPOCH, cursors: { [BUYER]: 0, [SELLER]: 0 } },
      }),
    ).rejects.toThrow(`civ:delivery-overrun:${accept.envelopeId}`);
  });
});
