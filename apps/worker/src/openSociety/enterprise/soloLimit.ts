import {
  heldBySeveral,
  insidersOf,
  isEnterpriseOwnerOrManager,
  nobodyActsAlone,
} from '@aivilization/enterprise';
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import { enterprisePartyId } from '@aivilization/world';
import { applyOpenSocietyEffects } from '../state';
import type { OpenSocietyEffects, OpenSocietyState } from '../types';
import { FIRM_DECISION } from './firmDecision';

/** Pay for work done and debts already agreed to are owed: nobody decides them again. */
const OWED = /^(world\.(claim_wage|work|stop_work)|obligations\.|production\.)/u;

/**
 * Why somebody's own call may not take this out of a firm they hold with others: more at a time than
 * whoever runs it may pay on their own word, now or in a deal they bind it to. One rule over what
 * the call moves, whichever tool moves it. What the holders decide by signing (`firm.*`, and the
 * agreement that carries it) has been asked of them already.
 */
export function soloSpendingProblem(
  state: OpenSocietyState,
  effects: OpenSocietyEffects,
  actorId: string,
  capability: string,
): RefusalReason | undefined {
  if (capability.startsWith('firm.')) return undefined;
  const firms = Object.values(state.world.enterprises).filter(
    (firm) =>
      firm.soloLimit !== undefined &&
      firm.status !== 'closed' &&
      heldBySeveral(firm) &&
      (insidersOf(firm).includes(actorId) || isEnterpriseOwnerOrManager(firm, actorId)),
  );
  if (firms.length === 0) return undefined;
  const deals = (effects.agreementEvents ?? []).flatMap((event) =>
    event.type === 'AgreementChanged' && ['proposed', 'signed', 'accepted'].includes(event.change)
      ? [event]
      : [],
  );
  let after: OpenSocietyState | undefined;
  for (const firm of firms) {
    const { enterpriseId, soloLimit: limitCents } = firm;
    const signed = deals.some(
      ({ change, agreement }) =>
        change === 'accepted' &&
        agreement.legs.some(
          (leg) =>
            leg.kind === 'act' &&
            leg.operation === FIRM_DECISION &&
            leg.payload['enterpriseId'] === enterpriseId,
        ),
    );
    // Whoever leaves town takes their part along: the holders' own rule, not somebody's spending.
    const ruled = (effects.worldEvents ?? []).some(
      (event) =>
        event.type === 'EnterprisePartnersChanged' && event.payload.enterpriseId === enterpriseId,
    );
    if (signed || ruled) continue;
    const party = enterprisePartyId(enterpriseId);
    const promised = Math.max(
      0,
      ...deals.flatMap(({ agreement }) =>
        agreement.legs.map((leg) =>
          leg.kind === 'pay' && leg.from === party
            ? leg.amountCents
            : (leg.kind === 'deliver' || leg.kind === 'deed') && leg.to === party
              ? (leg.priceCents ?? 0)
              : 0,
        ),
      ),
    );
    if (promised > limitCents!)
      return refusal('above-solo-limit', { limitCents: limitCents!, outCents: promised });
    if (effects.worldEvents === undefined || OWED.test(capability)) continue;
    after ??= applyOpenSocietyEffects(state, { worldEvents: effects.worldEvents });
    const now = after.world.enterprises[enterpriseId];
    if (now === undefined) continue;
    const outCents = firm.balance - now.balance;
    if (outCents > limitCents!)
      return refusal('above-solo-limit', { limitCents: limitCents!, outCents });
    if (
      nobodyActsAlone(firm) &&
      Object.entries(firm.inventory).some(([good, units]) => (now.inventory[good] ?? 0) < units)
    )
      return refusal('above-solo-limit', { limitCents: 0, outCents: 0 });
  }
  return undefined;
}
