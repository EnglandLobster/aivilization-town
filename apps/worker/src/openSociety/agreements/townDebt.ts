/**
 * `town-debt-v1`: what the town owes by a ruling (a resident sued the town and won). The court's
 * award is paid from the treasury at once, up to what one installment may take; the rest is the
 * town's judgment debt (an agreements-v1 obligation of `public`), paid in installments: at each
 * installment instant at most a share of what the treasury holds, the debt reduced by what was paid
 * and due again at the next instant, until it is paid. A town debt is never defaulted, never
 * forgiven by code; it stays on the creditor's ledger and in the town hall's list until met.
 */
import {
  obligationFulfilled,
  type AgreementEvent,
  type Obligation,
} from '@aivilization/agreements';
import {
  agreementSettlementEvent,
  freeTreasuryCents,
  type TownDefinition,
} from '@aivilization/world';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';

export const TOWN = 'public';
const HOUR_MS = 3_600_000;

/** What the treasury may pay toward the town's debts now. */
export function townSpendable(state: OpenSocietyState, definition: TownDefinition): number {
  const treasury = Math.floor(freeTreasuryCents(state.world));
  const terms = definition.gen2?.agreements?.townDebt;
  return terms === undefined ? treasury : Math.floor((treasury * terms.treasuryShareBps) / 10_000);
}

/** Whether an obligation is a town debt paid in installments. */
export const isTownDebt = (o: Obligation, definition: TownDefinition): boolean =>
  o.debtorId === TOWN &&
  o.content.kind === 'money' &&
  o.source.kind !== 'certificate' &&
  definition.gen2?.agreements?.townDebt !== undefined;

/** One installment of a town debt at its instant: paid in full, in part, or postponed. */
export function townDebtInstallment(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly definition: TownDefinition;
  readonly obligation: Obligation;
  readonly requestId: string;
}): OpenSocietyEffects {
  const { state, obligation: o } = input;
  const terms = input.definition.gen2!.agreements!.townDebt!;
  const at = state.world.clock.now;
  const owed = o.content.kind === 'money' ? o.content.amountCents : 0;
  // A debt the ruling just left waits for the next installment (the ruling paid this instant's).
  const paid = o.createdAt === at ? 0 : Math.min(owed, townSpendable(state, input.definition));
  const events: AgreementEvent[] = [];
  let worldEvents: OpenSocietyEffects['worldEvents'] = [];
  if (paid > 0) {
    const decided = agreementSettlementEvent({
      projection: state.world,
      ref: o.id,
      reason: 'obligation',
      transfers: [{ from: TOWN, to: o.creditorId, amount: paid }],
      requestId: `${input.requestId}:installment`,
      simulationId: input.manifest.simulationId,
      nextSequence: state.worldSequence + 1,
    });
    if (decided.accepted) worldEvents = [decided.event];
    else return {};
  }
  const paidNow = worldEvents.length > 0 ? paid : 0;
  if (paidNow >= owed) events.push(obligationFulfilled(o, at, 'auto'));
  else {
    const next = at + terms.installmentHours * HOUR_MS;
    events.push({
      type: 'ObligationChanged',
      change: 'extended',
      obligation: {
        ...o,
        content: { kind: 'money', amountCents: owed - paidNow },
        dueAt: next,
        graceUntil: next,
      },
    });
  }
  return { ...(worldEvents.length > 0 ? { worldEvents } : {}), agreementEvents: events };
}
