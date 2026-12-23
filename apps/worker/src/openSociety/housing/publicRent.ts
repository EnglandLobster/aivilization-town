/**
 * opening-tenure-v1: the town collects the rent of its land. Each lease of public land (`w1.land`,
 * lessor `public`) falls due at its schedule's instants; at each one, in the world's time advance:
 * - the lessee's account (a firm's own account, else the resident's) covers the rent: one
 *   `LeaseRentDue` world fact moves it into the treasury (a balanced transaction, nothing minted);
 * - it does not: a `LeaseBreached` fact, and the unpaid month becomes a debt like any other
 *   (agreements-v1): the lessee resident, or for a firm its owner, who answers for its debts, owes
 *   the town the rent from that instant, settled from their cash when it is there, retried through
 *   the lease's grace, then a default both see. No other penalty.
 * The advance stops at every due instant, so a rent is decided on the world as it is then and a
 * replay decides it the same way.
 */
import type { AgreementEvent, Obligation } from '@aivilization/agreements';
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import { leaseActiveAt, nextLeaseDueAt, type LeaseTerms } from '@aivilization/premises';
import { createEventEnvelope } from '@aivilization/sim-core';
import type { TownDefinition, WorldEvent } from '@aivilization/world';
import type { OpenSocietyEffects, OpenSocietyState } from '../types';

/** The town as a creditor: an obligation owed to `public` is paid into the treasury. */
export const PUBLIC_CREDITOR = 'public';

const collects = (definition: TownDefinition | undefined) =>
  definition?.gen2?.tenure?.publicRent === 'collected';

function publicLeases(state: OpenSocietyState): readonly LeaseTerms[] {
  const ledger = state.w1?.leases;
  if (ledger === undefined) return [];
  return Object.values(ledger.currentLeaseByParcel)
    .map((leaseId) => ledger.leases[leaseId]!)
    .filter((lease) => lease.lessorId === 'public' && lease.parentLeaseId === undefined)
    .filter((lease) => state.world.enterprises[lease.lesseeId]?.status !== 'closed')
    .sort((a, b) => a.leaseId.localeCompare(b.leaseId, 'en'));
}

/** The next instant a land rent of the town falls due, after now; undefined when none does. */
export function nextPublicRentBoundary(
  state: OpenSocietyState,
  definition: TownDefinition | undefined,
): number | undefined {
  if (!collects(definition)) return undefined;
  const now = state.world.clock.now;
  let next: number | undefined;
  for (const lease of publicLeases(state)) {
    const due = nextLeaseDueAt(lease, now + 1);
    if (due !== undefined && leaseActiveAt(lease, due) && (next === undefined || due < next))
      next = due;
  }
  return next;
}

/** Who answers for a lessee's unpaid rent: the resident lessee, or a firm's owner. */
export function rentDebtorOf(state: OpenSocietyState, lesseeId: string): string | undefined {
  const firm = state.world.enterprises[lesseeId];
  if (firm !== undefined) return firm.ownerAgentId ?? undefined;
  return state.world.agents[lesseeId] === undefined ? undefined : lesseeId;
}

/** The rents due in `(from, now]` (`from` no earlier than the last rent decided), in order. */
export function publicRentEffects(input: {
  readonly state: OpenSocietyState;
  readonly definition: TownDefinition | undefined;
  readonly simulationId: string;
  readonly requestId: string;
  readonly from: number;
}): OpenSocietyEffects {
  const { state } = input;
  const w1 = state.w1;
  if (!collects(input.definition) || w1 === undefined) return {};
  const now = state.world.clock.now;
  const start = Math.max(input.from, w1.lastRentCheckpointAt);
  if (now <= start) return {};
  const due: { readonly at: number; readonly lease: LeaseTerms }[] = [];
  for (const lease of publicLeases(state))
    for (
      let at = nextLeaseDueAt(lease, start + 1);
      at !== undefined && at <= now;
      at = nextLeaseDueAt(lease, at + 1)
    )
      if (leaseActiveAt(lease, at)) due.push({ at, lease });
  due.sort((a, b) => a.at - b.at || a.lease.leaseId.localeCompare(b.lease.leaseId, 'en'));
  if (due.length === 0) return {};
  const worldEvents: WorldEvent[] = [];
  const agreementEvents: AgreementEvent[] = [];
  // Balances as each rent leaves them: two leases of one lessee are paid in order.
  const spent = new Map<string, number>();
  for (const { at, lease } of due) {
    const firm = state.world.enterprises[lease.lesseeId];
    const payer = firm !== undefined ? 'enterprise' : 'agent';
    const balance =
      (firm?.balance ?? state.world.agents[lease.lesseeId]?.balance ?? 0) -
      (spent.get(lease.lesseeId) ?? 0);
    const amount = lease.rentPerPeriod;
    const id = `${input.requestId}:rent:${lease.leaseId}:${at}`;
    const fact = {
      leaseId: lease.leaseId,
      parcelId: lease.parcelId,
      lessorId: lease.lessorId,
      lesseeId: lease.lesseeId,
      use: lease.use,
      from: lease.from,
      to: lease.to,
      rentPerPeriod: amount,
      at,
    };
    const envelope = (type: 'LeaseRentDue' | 'LeaseBreached', payload: unknown) =>
      createEventEnvelope({
        id,
        simulationId: input.simulationId,
        type,
        sequence: state.worldSequence + 1 + worldEvents.length,
        occurredAt: now,
        payload,
      }) as unknown as WorldEvent;
    if (balance + 1e-9 >= amount && (firm !== undefined || state.world.agents[lease.lesseeId])) {
      spent.set(lease.lesseeId, (spent.get(lease.lesseeId) ?? 0) + amount);
      worldEvents.push(
        envelope('LeaseRentDue', {
          ...fact,
          transaction: createMoneyTransfer({
            transactionId: `${id}:rent`,
            reason: 'land-lease-rent',
            from: economicAccount(payer, lease.lesseeId),
            to: economicAccount('treasury', 'town'),
            amount,
          }),
        }),
      );
      continue;
    }
    worldEvents.push(envelope('LeaseBreached', { ...fact, because: 'rent-unpaid' }));
    const debtorId = rentDebtorOf(state, lease.lesseeId);
    if (debtorId === undefined || state.agreements === undefined) continue;
    const obligation: Obligation = {
      id: `rent:${lease.leaseId}:${at}`,
      source: { kind: 'lease', id: lease.leaseId },
      debtorId,
      creditorId: PUBLIC_CREDITOR,
      content: { kind: 'money', amountCents: amount },
      dueAt: at,
      graceUntil: at + lease.due.graceMs,
      status: 'open',
      createdAt: at,
    };
    agreementEvents.push({ type: 'ObligationChanged', change: 'created', obligation });
  }
  return {
    worldEvents,
    ...(agreementEvents.length === 0 ? {} : { agreementEvents }),
  };
}
