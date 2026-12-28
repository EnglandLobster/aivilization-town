/**
 * Money that went from or to somebody without their hand in it: what fell due and the clock paid
 * (a delivery's price, rent, an instalment, wages, a pension, a bill), what was paid when the
 * other side signed, confirmed or paid early. Read from the committed transactions, whatever
 * moved them, so a new kind of payment is told without a line of its own. Payer and payee read of
 * it (`toldResults.ts`); buying and selling is in the books of who bought and sold.
 */
import { ledgerPartyOfAccount, paymentWords, purposeOfReason } from './ledger/ledger';
import { accountingTransactions } from './moneyTrace';
import { PAYMENT_PURPOSE_LABELS, type PaymentPurpose } from '@aivilization/commerce';
import { enterprisePartyId, type WorldEvent } from '@aivilization/world';
import { recurringEvent, recurringOf, type Recurring } from './agreements/regularCharges';
import { WAGES_PAID } from './enterprise/wagesPaid';
import type { OpenSocietyCommit, OpenSocietyState } from './types';

/** Who paid whom: a resident, `enterprise:<id>`, `public`, or `outside`. */
export type Paid = { readonly from: string; readonly to: string; readonly cents: number };
export type PaidTogether = {
  readonly purpose: PaymentPurpose;
  /** What it was, in a word: 工钱, 养老金, 水费. */
  readonly what: string;
  /** The obligation, agreement or loan it was paid for. */
  readonly ref?: string;
  /** Paid as the agreement was signed, not at a due time. */
  readonly atSigning?: true;
  readonly payments: readonly Paid[];
  /** One of several like it: for what time, and when the next is. */
  readonly recurring?: Recurring;
};

/** The settlements that carry out what an agreement, or a judge, had the parties pay each other. */
const AGREED: ReadonlySet<string | undefined> = new Set(['agreement-leg', 'obligation', 'case']);

/**
 * Trade at a counter, a port or by order, moving in, and one's own purse on the way with one:
 * nothing that fell due. What goes between towns is told where it is told that it came (`toldResults.ts`).
 */
const NOT_DUE: ReadonlySet<string> = new Set<WorldEvent['type']>([
  'ResidentCommerceCommitted',
  'ResidentOrdersAutoConfirmed',
  'ResidentLogisticsCommitted',
  'PassersByServed',
  'PortTradeSettled',
  'OnlineOrderPlaced',
  'ResidentMovedIn',
  'InterTownOrderSent',
  'InterTownOrderRefunded',
  'ResidentDepartedForTown',
  'ResidentArrivedFromTown',
  'TownMailSent',
  'TownMailCame',
  'SocialInsuranceBenefitPaid',
]);

function partyOf(accountId: string, sector: string): string {
  const party = ledgerPartyOfAccount(accountId, sector);
  if (party.kind === 'enterprise') return enterprisePartyId(party.id);
  if (party.kind === 'resident') return party.id;
  return party.kind === 'other' ? 'outside' : 'public';
}

function refOf(event: WorldEvent): string | undefined {
  switch (event.type) {
    case 'ResidentAgreementSettled':
      return event.payload.ref;
    case 'LoanInstallmentCollected':
      return event.payload.loanId;
    default:
      return undefined;
  }
}

export function paidWithoutTheirHand(
  { world, agreements }: OpenSocietyState,
  commit: OpenSocietyCommit,
): readonly PaidTogether[] {
  const byClock = commit.actorId === 'system';
  return (commit.worldEvents ?? []).flatMap((event): readonly PaidTogether[] => {
    const settled = event.type === 'ResidentAgreementSettled' ? event.payload.reason : undefined;
    // By a resident's own call, only what an agreement or a ruling had them pay or be paid, and
    // the wages an owner paid for their firm.
    const told = commit.capability === WAGES_PAID || AGREED.has(settled);
    if (byClock ? NOT_DUE.has(event.type) : !told) return [];
    const ref = refOf(event);
    const debt = agreements?.obligations[ref ?? ''];
    const recurring =
      debt === undefined ? recurringEvent(world, event) : recurringOf(agreements, debt);
    const of = {
      ...(recurring === undefined ? {} : { recurring }),
      ...(ref === undefined ? {} : { ref }),
      ...(settled === 'agreement-leg' ? { atSigning: true as const } : {}),
    };
    // The bank keeps its own book: an instalment is no transaction between accounts.
    if (event.type === 'LoanInstallmentCollected') {
      const cents = event.payload.cashPaid + event.payload.depositSetOff;
      const payments = [{ from: event.payload.borrowerAgentId, to: 'public', cents }];
      return cents > 0 ? [{ ...of, purpose: 'debt', what: '贷款到期的一期', payments }] : [];
    }
    const byWhat = new Map<string, PaidTogether & { readonly payments: Paid[] }>();
    for (const { reason, entries } of accountingTransactions(event.payload)) {
      const from = entries.find(({ amount }) => amount < 0);
      if (from === undefined) continue;
      const purpose = purposeOfReason(reason, event.type);
      const what = paymentWords(reason, event) ?? PAYMENT_PURPOSE_LABELS[purpose];
      const together = byWhat.get(what) ?? { ...of, purpose, what, payments: [] };
      byWhat.set(what, together);
      for (const to of entries)
        if (to.amount > 0)
          together.payments.push({
            from: partyOf(from.account.accountId, from.account.sector),
            to: partyOf(to.account.accountId, to.account.sector),
            cents: to.amount,
          });
    }
    return [...byWhat.values()];
  });
}

/** The same payer and payee once, with what it comes to. */
export function addedUp(payments: readonly Paid[]): readonly Paid[] {
  const sums = new Map<string, Paid>();
  for (const one of payments) {
    const key = JSON.stringify([one.from, one.to]);
    sums.set(key, { ...one, cents: (sums.get(key)?.cents ?? 0) + one.cents });
  }
  return [...sums.values()];
}
