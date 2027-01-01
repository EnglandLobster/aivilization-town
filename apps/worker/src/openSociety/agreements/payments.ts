/**
 * The payments people made outside any deal, as the town's receipts have them, and what somebody
 * still owes somebody. A payment pays what whoever makes it says it pays: the town lists what there
 * is between the two and never takes a sum for a debt because it is as large as one.
 */
import {
  agreementParties,
  legsAsSigned,
  moneyOf,
  moneyOwed,
  paidBefore,
  type Agreement,
  type Obligation,
  type Payment,
} from '@aivilization/agreements';
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import { utilityNetworkLedgerOf } from '@aivilization/world';
import { householdResolver } from '../gen2/petitions';
import { awayTownOf } from '../trade/deals';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';

/**
 * Every payment somebody made by themselves outside a deal, in the order they were made. What the
 * town wrote down with its purpose (goods taken from one's own shop, a couple's purse) paid that.
 */
export const paymentsAmong = (state: OpenSocietyState): readonly Payment[] =>
  Object.values(state.world.residentCommerce?.receipts ?? {}).flatMap(
    ({ id, no, fromId, toId, amount, at, note, ref, purpose }) =>
      purpose !== undefined
        ? []
        : [
            {
              id,
              no,
              from: fromId,
              to: toId,
              cents: amount,
              at,
              note,
              ...(ref === undefined ? {} : { forId: ref }),
            },
          ],
  );

/** A payment as people call it: T12. */
export const paymentName = (no: number): string => `T${no}`;

/** The payments somebody named, by their IDs; undefined: they said nothing of any. */
export function paymentsMeant(
  state: OpenSocietyState,
  names: readonly string[] | undefined,
): { readonly ids: readonly string[] } | { readonly refused: RefusalReason } | undefined {
  if (names === undefined) return undefined;
  const payments = paymentsAmong(state);
  const ids: string[] = [];
  for (const name of names) {
    const meant = payments.find(({ no }) => paymentName(no) === name.trim().toUpperCase());
    if (meant === undefined) return { refused: refusal('agreement:no-such-payment') };
    ids.push(meant.id);
  }
  return { ids };
}

/** Whether it is the water or power bill of the resident's own home, in whoever's name. */
export function isBillOfTheirHome(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  residentId: string,
  { source }: Obligation,
): boolean {
  if (source.kind !== 'utility') return false;
  const connection = utilityNetworkLedgerOf(state.world)?.connections[source.id];
  return (
    connection?.customerKind === 'household' &&
    connection.accountId === householdResolver(manifest)(residentId)
  );
}

/** One thing a payment between two accounts could be for. */
export type Payable =
  /** A debt, or the price of goods or work to come. */
  | { readonly kind: 'owed'; readonly obligation: Obligation; readonly cents: number }
  /** An offer nobody has to pay yet: paid now, it is not paid again when it is signed. */
  | { readonly kind: 'offer'; readonly agreement: Agreement; readonly cents: number }
  /** The town took it from them, or they paid it, at this very moment. */
  | { readonly kind: 'just-paid'; readonly obligation: Obligation };

/** What a payer (a resident, or a firm's account) may pay a payee for, what is due first before the rest. */
export function payablesBetween(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  payerId: string,
  payeeId: string,
): readonly Payable[] {
  const { agreements } = state;
  if (agreements === undefined) return [];
  const { now } = state.world.clock;
  const pays = (one: Obligation) => {
    const money = moneyOwed(one);
    // Goods from another town are paid with the order for them (`trade/deals.ts`).
    const byLorry =
      one.content.kind === 'goods' &&
      [one.debtorId, one.creditorId].some((id) => awayTownOf(state, id) !== undefined);
    return money !== undefined &&
      !byLorry &&
      money.to === payeeId &&
      (money.from === payerId || isBillOfTheirHome(state, manifest, payerId, one))
      ? money.cents
      : undefined;
  };
  const byDue = (a: Obligation, b: Obligation) =>
    a.dueAt - b.dueAt || a.id.localeCompare(b.id, 'en');
  const owed = agreements.openObligations
    .map((id) => agreements.obligations[id]!)
    .filter(({ content, status }) => content.kind === 'money' || status === 'open')
    .sort(byDue)
    .flatMap((obligation): Payable[] => {
      const cents = pays(obligation);
      return cents === undefined ? [] : [{ kind: 'owed', obligation, cents }];
    });
  const offers = agreements.openAgreements.flatMap((id): Payable[] => {
    const agreement = agreements.agreements[id]!;
    if (!agreement.legs.some((leg) => moneyOf(leg)?.from === payerId)) return [];
    // With what was paid for it since it was made.
    const signed = legsAsSigned(agreements, agreement, paymentsAmong(state));
    const cents = ('refused' in signed ? agreement : signed).legs.reduce((sum, leg) => {
      const money = moneyOf(leg);
      return money?.from === payerId && money.to === payeeId
        ? sum + money.cents - paidBefore(leg)
        : sum;
    }, 0);
    return cents > 0 && agreementParties(agreement).length > 1
      ? [{ kind: 'offer', agreement, cents }]
      : [];
  });
  const justPaid = Object.values(agreements.obligations)
    .filter((one) => one.status === 'fulfilled' && one.closedAt === now)
    .filter((one) => one.content.kind === 'money' && pays(one) !== undefined)
    .sort(byDue)
    .map((obligation): Payable => ({ kind: 'just-paid', obligation }));
  return [...owed, ...offers, ...justPaid];
}
