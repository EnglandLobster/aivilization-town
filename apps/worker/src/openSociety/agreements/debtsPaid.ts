/**
 * Whose debts a payment pays. Money given to somebody one owes goes to the debt, whoever the
 * creditor is: a resident, a firm or the town. The bill of a home stands in one name and is
 * everybody's who lives there: any of them pays it, and it is paid.
 */
import type { Obligation } from '@aivilization/agreements';
import { utilityNetworkLedgerOf } from '@aivilization/world';
import { householdResolver } from '../gen2/petitions';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';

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

/** The money debts to one creditor that a payer (a resident, or a firm's account) may pay, first due first. */
export function debtsPayable(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  payerId: string,
  creditorId: string,
): readonly (Obligation & { readonly content: { readonly kind: 'money' } })[] {
  return (state.agreements?.openObligations ?? [])
    .map((id) => state.agreements!.obligations[id]!)
    .filter(
      (one): one is Obligation & { readonly content: { readonly kind: 'money' } } =>
        one.content.kind === 'money' &&
        one.creditorId === creditorId &&
        (one.debtorId === payerId || isBillOfTheirHome(state, manifest, payerId, one)),
    )
    .sort((a, b) => a.dueAt - b.dueAt || a.id.localeCompare(b.id, 'en'));
}
