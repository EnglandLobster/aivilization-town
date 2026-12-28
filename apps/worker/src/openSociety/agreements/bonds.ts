/**
 * What binds two people besides their agreements: they are a couple, or they hold a firm together.
 * Each ends when all of them sign. Whoever wants out and gets no answer sues, and the ruling stands
 * for the signatures that are missing: the same act is carried out, by the same rules.
 */
import { freeCash, largestOf, managingPartnersOf, sharesOf } from '@aivilization/enterprise';
import { FIRM_DECISION, type FirmDecision } from '../enterprise/firmDecision';
import { firmDuesCents } from '../enterprise/firmDues';
import { activePartnershipsOf } from '../household/householdRegistry';
import type { OpenSocietyState } from '../types';
import { yuanText } from '../units/humanUnits';

export type Bond = {
  readonly id: string;
  /** What lets the filer out, for `SettlementPorts.performAct`. */
  readonly operation: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly counterpartyIds: readonly string[];
  /** What the judge reads: what it is, and what the ruling does. */
  readonly words: { readonly is: string; readonly ends: string };
};

export function bondsBetween(
  state: OpenSocietyState,
  filerId: string,
  respondentId: string,
): readonly Bond[] {
  const couples =
    state.households === undefined ? [] : activePartnershipsOf(state.households, filerId);
  return [
    ...couples
      .filter(({ memberIds }) => memberIds.includes(respondentId))
      .map(
        ({ id }): Bond => ({
          id,
          operation: 'couple.part',
          payload: { partnerId: respondentId },
          counterpartyIds: [respondentId],
          words: { is: '两人是夫妻', ends: '判离' },
        }),
      ),
    ...Object.values(state.world.enterprises)
      .filter(
        (firm) =>
          firm.status === 'active' &&
          [filerId, respondentId].every((id) => managingPartnersOf(firm).includes(id)),
      )
      .map((firm): Bond => {
        const before = sharesOf(firm);
        const rest = before.filter(({ id }) => id !== filerId);
        const left = rest.reduce((sum, { share }) => sum + share, 0);
        // Their part of the money nobody has a claim on; its creditors come first.
        const cash = Math.max(0, freeCash(firm) - firmDuesCents(state, firm.enterpriseId));
        const takesCents = Math.floor(cash * (1 - left) + 1e-6);
        const decision: FirmDecision = {
          act: 'partners',
          enterpriseId: firm.enterpriseId,
          before,
          rows: [
            ...rest.map(({ id, share }) => ({
              id,
              share: share / left,
              paysInCents: 0,
              takesCents: 0,
            })),
            { id: filerId, share: 0, paysInCents: 0, takesCents },
          ],
          managerId:
            String(firm.ownerAgentId) === filerId ? largestOf(rest).id : String(firm.ownerAgentId),
          ...(firm.soloLimit === undefined || rest.length === 1
            ? {}
            : { soloLimit: firm.soloLimit }),
        };
        return {
          id: firm.enterpriseId,
          operation: FIRM_DECISION,
          payload: decision,
          counterpartyIds: rest.map(({ id }) => id),
          words: {
            is: `两人合伙「${firm.name}」`,
            ends: `判原告退伙，带走账上归他的 ${yuanText(takesCents)}`,
          },
        };
      }),
  ];
}
