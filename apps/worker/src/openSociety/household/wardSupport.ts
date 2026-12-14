/**
 * `ward-support-v1` (definition clause `gen2.childhood.support`): the day's keep of a child.
 *
 * A child without a simulated mind is not simulated item by item (`childhood.dependentBodies`), but
 * raising one still costs the household money. Each day, by the child's life stage, the guardian
 * buys that many portions at a local food counter, so the shop is paid and money is conserved (the
 * same counter purchase residents use). A guardian who cannot pay owes it: the amount becomes an
 * open debt in their ledger (like unpaid utility arrears), the child comes to no harm, and the
 * household may petition the town or draw relief. The town's own wards are the town's affair.
 */
import type { AgreementEvent, Obligation } from '@aivilization/agreements';
import { enterprisePartyId, TOWN_PARTY, type TownDefinition } from '@aivilization/world';
import type { WorldCommandPolicies } from '@aivilization/world';
import { buyFromLocalFoodCounter, stockedLocalFoodCounters } from '../body/localFoodPurchase';
import { PUBLIC_CREDITOR } from '../housing/publicRent';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { guardianOfWard } from './wardCare';

export type WardSupportOutcome = 'paid' | 'owed';

export function supportForWard(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly definition: TownDefinition | undefined;
  readonly wardId: string;
  readonly dayIndex: number;
  readonly requestId: string;
  readonly dayMs: number;
}):
  | {
      readonly outcome: WardSupportOutcome;
      readonly effects: OpenSocietyEffects;
      readonly guardianId: string;
      readonly cents: number;
    }
  | undefined {
  const { state, wardId } = input;
  const support = state.childhood?.support;
  const stage = state.lifeCourse?.residents[wardId]?.stage;
  const portions =
    support === undefined || stage === undefined ? 0 : (support.portionsByStage[stage] ?? 0);
  if (portions <= 0) return undefined;
  const found = guardianOfWard(state, input.definition, wardId);
  if (found === undefined || found.guardianId === TOWN_PARTY) return undefined;
  const guardianId = found.guardianId;
  const bought = buyFromLocalFoodCounter({
    state,
    manifest: input.manifest,
    policies: input.policies,
    buyerId: guardianId,
    requestId: input.requestId,
    desiredQuantity: () => portions,
  });
  if (bought.status === 'bought') {
    const cents = Math.round(
      (state.world.residentCommerce?.offers[bought.offerId]?.unitPrice ?? 0) * bought.quantity,
    );
    return {
      outcome: 'paid',
      effects: { worldEvents: bought.events },
      guardianId,
      cents,
    };
  }
  if (bought.status === 'no-local-food') return undefined;
  // Local food exists but the guardian cannot pay for it: the day's keep is owed.
  const cheapest = stockedLocalFoodCounters({
    state,
    policies: input.policies,
    buyerId: guardianId,
  }).candidates[0];
  if (cheapest === undefined) return undefined;
  const cents = Math.round(cheapest.offer.unitPrice * portions);
  const now = state.world.clock.now;
  const obligation: Obligation = {
    id: `ws:${input.dayIndex}:${wardId}`,
    source: { kind: 'support', id: wardId },
    debtorId: guardianId,
    creditorId:
      cheapest.offer.sellerAccount?.kind === 'enterprise'
        ? enterprisePartyId(cheapest.offer.sellerAccount.id)
        : PUBLIC_CREDITOR,
    content: { kind: 'money', amountCents: cents },
    dueAt: now,
    graceUntil: now + 3 * input.dayMs,
    status: 'open',
    createdAt: now,
  };
  const agreementEvents: AgreementEvent[] = [
    { type: 'ObligationChanged', change: 'created', obligation },
  ];
  return { outcome: 'owed', effects: { agreementEvents }, guardianId, cents };
}
