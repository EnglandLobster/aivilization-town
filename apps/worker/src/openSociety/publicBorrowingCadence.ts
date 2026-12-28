/**
 * Monthly repayment cadence for town borrowings (`public-borrowing-v1`): every crossed monthly
 * due instant pays from the treasury up to the scheduled installment. When the treasury cannot
 * cover a full scheduled payment, the shortfall is recorded on the loan as `defaulted` with its
 * missed count and first default time — a public fact readable in the gov table and told to
 * residents on their next wake (`toldResults.ts`).
 */
import { planTownBorrowingSettlements } from '@aivilization/credit';
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  PUBLIC_BORROWING_POLICY_VERSION,
  freeTreasuryCents,
  townBorrowingSettlementTransaction,
  townBorrowingsOf,
} from '@aivilization/world';
import type { WorldEvent } from '@aivilization/world';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from './types';

export function townBorrowingPaymentsEffects(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
}): OpenSocietyEffects | undefined {
  const { state, manifest } = input;
  if (Object.keys(townBorrowingsOf(state.world).loans).length === 0) return undefined;
  const now = state.world.clock.now;
  const plan = planTownBorrowingSettlements({
    state: townBorrowingsOf(state.world),
    now,
    treasuryCents: Math.floor(freeTreasuryCents(state.world)),
  });
  if (plan.settlements.length === 0) return undefined;
  const worldEvents: WorldEvent[] = plan.settlements.map((settlement, index) => {
    const id = `${input.requestId}:town-loan:${index}`;
    const transaction = townBorrowingSettlementTransaction({
      eventId: id,
      lenderKind: settlement.previousLoan.lenderKind,
      paidCents: settlement.paidCents,
    });
    return createEventEnvelope({
      id,
      simulationId: manifest.simulationId,
      type: 'TownBorrowingSettled',
      occurredAt: now,
      sequence: state.worldSequence + 1 + index,
      payload: {
        policyVersion: PUBLIC_BORROWING_POLICY_VERSION,
        settlement,
        ...(transaction === undefined ? {} : { transaction }),
      },
    }) as unknown as WorldEvent;
  });
  return { worldEvents };
}
