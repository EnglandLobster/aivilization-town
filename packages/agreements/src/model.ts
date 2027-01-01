/**
 * The Agreement / Obligation / Case language (`agreements-v1`, owner decision 2026-12-12).
 *
 * An agreement is one party's offer to one or several others, in words (`text`, kept verbatim: it is
 * the fact of what was offered) plus legs from a closed set. It is in force when every one of them
 * has signed this very record, and binds nobody before; one who declines ends it, and changed terms
 * are another record that nobody has signed yet. Several people agree on dated payments among
 * themselves (or on one institution's act).
 * When it comes into force the immediate legs settle atomically (the worker's settlement port runs them as
 * the town's ordinary commands, so money and goods stay conserved) and every leg that falls due
 * later becomes an obligation. An obligation can be met, defaulted, forgiven, extended or assigned;
 * a default is a fact. A case puts an obligation, an agreement or a wrong before a resident judge
 * (the town's judge, or the arbitrator both parties named), who picks remedies from a closed list that
 * the engine carries out.
 *
 * Amounts are integer cents inside this context; the resident boundary reads and writes yuan.
 * Nothing here reads a clock, draws randomness or touches balances: callers pass `at` and ports.
 */

/** How often one leg is done over: the first at its `due`, then every `everyMs`, `count` in all. */
export type LegRepeat = { readonly everyMs: number; readonly count: number };

/** What the party receiving a delivery or a deed pays for it, each time, when it was performed. */
type Priced = Prepaid & { readonly priceCents?: number };

/** What of a leg's money was paid before the deal: both signed that these payments are part of it. */
type Prepaid = { readonly paid?: readonly CountedPayment[] };

/** How much of a payment is part of a deal. */
export type CountedPayment = { readonly paymentId: string; readonly cents: number };

/** Money somebody gave somebody outside any deal, as the town's receipt has it. */
export type Payment = {
  readonly id: string;
  /** Its number: what people call it by. */
  readonly no: number;
  readonly from: string;
  readonly to: string;
  readonly cents: number;
  readonly at: number;
  /** What whoever paid it wrote about it. */
  readonly note: string;
  /** The offer they said it was for. */
  readonly forId?: string;
};

/** One leg of an agreement: what one party owes the other. */
export type AgreementLeg =
  | (Prepaid & {
      /** Money, promised by one who signs. */
      readonly kind: 'pay';
      readonly from: string;
      readonly to: string;
      readonly amountCents: number;
      /** Absent: settles on acceptance. Present: an obligation due then. */
      readonly due?: number;
      readonly repeat?: LegRepeat;
      /** Signed after `due`, it settles on acceptance: the first rent of a time that has begun. */
      readonly orAtSigning?: true;
      /** Not a payment for anything: a deposit handed over to be kept, or that one given back. */
      readonly deposit?: 'given' | 'returned';
    })
  | (Priced & {
      /**
       * Goods. `from` and `to` are the accounts they leave and enter: the two parties, or firms
       * they run. With a price the goods and the money change hands together or not at all. Goods
       * that stay with `from` are in the hands of `to` to be kept, mended or worked on.
       */
      readonly kind: 'deliver';
      readonly from: string;
      readonly to: string;
      readonly commodity: string;
      readonly quantity: number;
      readonly stays?: true;
      readonly due?: number;
      readonly repeat?: LegRepeat;
    })
  | (Priced & {
      /**
       * A promised act in words; whether it happened is the creditor's word or a judge's finding,
       * and so is whether its price is owed: no clock pays for it. `placeId` is where it is done:
       * the town records when the promised party was there.
       */
      readonly kind: 'deed';
      readonly from: string;
      readonly to: string;
      readonly text: string;
      readonly placeId?: string;
      readonly due: number;
      readonly repeat?: LegRepeat;
    })
  | {
      /**
       * A security right (担保权利): the grantor pledges an asset for every obligation this
       * agreement leaves them owing the holder. Nothing moves on acceptance (a property is liened in
       * its registry); the right ends when those obligations close, and after a default the holder
       * may enforce it: the asset goes to the holder and the secured obligations are satisfied.
       */
      readonly kind: 'pledge';
      readonly from: string;
      readonly to: string;
      readonly asset: SecurityAsset;
    }
  | {
      /**
       * A habit the `from` party takes on for the other (a shift a manager proposes and an
       * employee accepts, a delivery round): on acceptance it is written as the keeper's own
       * habit, which their body then runs within its written terms. `spec` is the habit as the
       * keeper would write it (`habits.set` arguments).
       */
      readonly kind: 'habit';
      readonly from: string;
      readonly to: string;
      readonly spec: Readonly<Record<string, unknown>>;
      readonly summary: string;
    }
  | {
      /**
       * Continuing employment (持续雇佣): `from` (who runs a firm) employs `to` at the firm, at a
       * day wage, until `until`. On acceptance `to` joins the firm's roster at that wage; their
       * work is paid by the firm's payroll as it is earned (in proportion to the hours worked), and
       * every `everyMs` the town settles what the firm still owes them (a wages obligation):
       * what it cannot pay by the grace is a default, which the worker can claim and sue on.
       */
      readonly kind: 'employ';
      readonly from: string;
      readonly to: string;
      readonly enterpriseId: string;
      readonly occupation: string;
      readonly dailyCents: number;
      readonly everyMs: number;
      readonly until: number;
    }
  | (Prepaid & {
      /**
       * An institution's own act that others must consent to (a lease, a land grant, a partnership
       * …), performed by the institution's handler with the proposer's arguments once everybody has
       * signed. Signing this agreement is consent to exactly these arguments.
       */
      readonly kind: 'act';
      readonly by: string;
      readonly operation: string;
      readonly payload: Readonly<Record<string, unknown>>;
      readonly summary: string;
      /** What one pays the other as it is performed, where its handler moves that money itself. */
      readonly price?: { readonly from: string; readonly to: string; readonly cents: number };
    });

export type SecurityAsset =
  /** Goods the grantor keeps meanwhile; enforcement takes up to this many from what they hold. */
  | { readonly kind: 'goods'; readonly commodity: string; readonly quantity: number }
  /** A registered property (the property registry carries the lien). */
  | { readonly kind: 'property'; readonly propertyId: string };

export type SecurityRight = {
  /** `${agreementId}.${legIndex}`, like an obligation. */
  readonly id: string;
  readonly agreementId: string;
  readonly grantorId: string;
  readonly holderId: string;
  readonly asset: SecurityAsset;
  /** The grantor's obligations to the holder this right secures. */
  readonly secures: readonly string[];
  readonly status: 'active' | 'released' | 'enforced';
  readonly createdAt: number;
  readonly closedAt?: number;
};

export type AgreementStatus =
  | 'open'
  | 'accepted'
  | 'declined'
  | 'countered'
  | 'withdrawn'
  | 'expired'
  /** What it is about is gone (`offersOvertaken`). */
  | 'overtaken'
  /** Accepted, and over (`Agreement.ended` says how). */
  | 'ended';

/** How an agreement in force came to its end: each is a thing of its own to both sides. */
export type AgreementEnding = {
  readonly at: number;
  readonly why: /** The time it was made for ran out. */
    | 'term'
    /** Both signed that it is over. */
    | 'agreed'
    /** Another one between the same two took its place. */
    | 'renewed'
    | 'judge'
    /** A lease: the rent stayed unpaid past its grace; the place became the tenant's own. */
    | 'unpaid'
    | 'one-party'
    /** A side of it is gone: dead, moved away, a firm no more. */
    | 'party-gone'
    /** A job: whoever ran the firm let them go, or they gave notice, or retired; the firm closed. */
    | 'laid-off'
    | 'resigned'
    | 'retired'
    | 'firm-closed';
};

export type Agreement = {
  readonly id: string;
  readonly proposerId: string;
  /** Everybody else whose signature it needs. */
  readonly counterpartyIds: readonly string[];
  /** Those of them who have signed while others have not; the proposer signs by proposing. */
  readonly signedIds?: readonly string[];
  /** The words of the offer, verbatim. */
  readonly text: string;
  readonly templateId?: string;
  readonly legs: readonly AgreementLeg[];
  /** Named by the proposer; accepting the agreement accepts them as the judge of its disputes. */
  readonly arbitratorId?: string;
  /**
   * What this one takes the place of: an offer nobody has answered, a deal in force between the same
   * people, or one time of it. With no legs it puts nothing in its place: that is over.
   */
  readonly replaces?: string;
  readonly status: AgreementStatus;
  readonly proposedAt: number;
  readonly expiresAt: number;
  readonly decidedAt?: number;
  /** The version that took this one's place. */
  readonly counteredBy?: string;
  /** Whose no ended it. */
  readonly declinedBy?: string;
  /** With status `ended`. */
  readonly ended?: AgreementEnding;
};

export type ObligationContent =
  | {
      readonly kind: 'money';
      readonly amountCents: number;
      /** The creditor's own deposit, which the debtor keeps for them until then. */
      readonly deposit?: true;
    }
  /**
   * The wages a firm owes its worker under continuing employment, settled every `everyMs` until
   * `until`: what is owed is the worker's earned and unpaid wages at the firm on the day.
   */
  | {
      readonly kind: 'wages';
      readonly enterpriseId: string;
      readonly everyMs: number;
      readonly until: number;
    }
  | {
      readonly kind: 'goods';
      readonly commodity: string;
      readonly quantity: number;
      /** They stay the debtor's. */
      readonly stays?: true;
    }
  | { readonly kind: 'deed'; readonly text: string; readonly placeId?: string };

export type ObligationStatus = 'open' | 'fulfilled' | 'defaulted' | 'forgiven' | 'discharged';

export type Obligation = {
  readonly id: string;
  /**
   * The agreement it came from, the case whose ruling set it, or the town's opening (a debt that
   * existed before its records begin: the opening circumstances of the definition), or a lease of
   * the town's land whose rent was not paid when it fell due (opening-tenure-v1), or pay for work a
   * firm still owed somebody when they left it for good (`wage`, by its claim).
   */
  readonly source: {
    readonly kind:
      | 'agreement'
      | 'case'
      | 'opening'
      | 'lease'
      | 'utility'
      | 'support'
      | 'wage'
      | 'certificate';
    readonly id: string;
  };
  readonly debtorId: string;
  readonly creditorId: string;
  readonly content: ObligationContent;
  /** What the creditor pays the debtor when it is performed (goods handed over, a deed confirmed). */
  readonly priceCents?: number;
  /**
   * What was paid of it before: of a debt, or of the price of goods or a deed still to come. What is
   * in `content` or `priceCents` is what is left.
   */
  readonly paidCents?: number;
  readonly dueAt: number;
  /** After this, an unmet money or goods obligation is recorded as defaulted. */
  readonly graceUntil: number;
  readonly status: ObligationStatus;
  readonly createdAt: number;
  /** When it was met, defaulted, forgiven or discharged. */
  readonly closedAt?: number;
  /** A default stays a fact even when the debt is met later. */
  readonly defaultedAt?: number;
  /** Earlier creditors, oldest first (an assignment moves the claim, not the debt). */
  readonly assignedFrom?: readonly string[];
  /** A policy claim payout: the committed verifiable loss (`lossFacts` id) it compensates. */
  readonly lossId?: string;
};

export type CaseRemedy =
  /** From one party to the other, up to what the payer holds; the rest becomes a judgment debt. */
  | {
      readonly kind: 'transfer';
      readonly from: string;
      readonly to: string;
      readonly amountCents: number;
    }
  /** From one party to the public treasury, up to what they hold. */
  | { readonly kind: 'fine'; readonly from: string; readonly amountCents: number }
  | {
      readonly kind: 'judgment-obligation';
      readonly debtorId: string;
      readonly creditorId: string;
      readonly amountCents: number;
      readonly dueAt: number;
    }
  /** From one party to the other: something to do, in words, by a day; not done, a default. */
  | {
      readonly kind: 'order';
      readonly from: string;
      readonly to: string;
      readonly text: string;
      readonly dueAt: number;
    }
  /**
   * The offer the case is about is in force as if the respondent had signed it: the court signs for
   * them, and it is carried out on its own terms like any other.
   */
  | { readonly kind: 'sign' }
  /**
   * The house pledged for the bank loan the case is about is put up for sale for what is owed on it;
   * what it was worth that day is what its price is reckoned from.
   */
  | { readonly kind: 'foreclose'; readonly worthCents: number }
  /**
   * Releases an open or defaulted obligation of the case's subject; named by its agreement, ends
   * that as a whole; named by what else binds the two (their marriage, a firm both hold), lets the
   * filer out of it.
   */
  | { readonly kind: 'discharge'; readonly obligationId: string }
  | { readonly kind: 'dismiss' };

export type CaseSubject =
  | { readonly kind: 'agreement' | 'obligation'; readonly id: string }
  /**
   * A wrong the respondent did the filer outside any agreement: a promise to the land broken,
   * damage done, a bank loan not paid back (`loan:<id>`). `refs` cite the committed facts; the
   * town's judge hears it.
   */
  | { readonly kind: 'wrong'; readonly respondentId: string; readonly refs: readonly string[] };

export type Case = {
  readonly id: string;
  readonly filerId: string;
  readonly respondentId: string;
  readonly subject: CaseSubject;
  readonly claim: string;
  readonly answer?: string;
  /** Until then the respondent is waited for; from their answer or then on, it may be ruled. */
  readonly answerBy: number;
  /** They let that time go by without a word. */
  readonly unanswered?: true;
  /**
   * The arbitrator the agreement named; for a court case the judge in office when it was filed
   * (absent when the seat was empty or its holder a party). A court case is the court's: whoever
   * holds the judge's seat when it is ruled rules it (a term ends, a vacancy is filled).
   */
  readonly judgeId?: string;
  readonly judgeKind: 'arbitrator' | 'court';
  /** Who hears this one case in place of a judge who is a party to it (`referCase`). */
  readonly actingJudgeId?: string;
  /**
   * The filing fee, borne by whoever loses. Paid by the filer on filing, and then paid back to them
   * with what they win; claims for pay for work are heard first and the loser pays at the ruling.
   */
  readonly fee?: { readonly amountCents: number; readonly paidByFiler: boolean };
  readonly status: 'open' | 'ruled' | 'withdrawn';
  readonly filedAt: number;
  readonly ruling?: {
    readonly text: string;
    readonly remedies: readonly CaseRemedy[];
    readonly at: number;
  };
};

export type AgreementChange =
  | 'proposed'
  /** One of several signed; the others have not yet. */
  | 'signed'
  | 'accepted'
  | 'declined'
  | 'countered'
  | 'withdrawn'
  | 'expired'
  | 'overtaken'
  /** Somebody took the place of one of its sides: a lease goes with the house. */
  | 'passed'
  /** Both signed that from some day on something else is in its place: it runs until then. */
  | 'shortened'
  | 'ended';
export type ObligationChange =
  | 'created'
  | 'fulfilled'
  | 'defaulted'
  | 'forgiven'
  | 'extended'
  /** Wages on a payday: nothing of them is owed any more, and the same falls due again. */
  | 'settled'
  /** What was to be done later is due already. */
  | 'brought-forward'
  | 'assigned'
  /** Owed by or to whoever took a side's place in the agreement it comes from. */
  | 'passed'
  /** Its price, or some of it, is paid before it is performed: only the rest is paid then. */
  | 'prepaid'
  /** Paid in part: the same debt, for what is left. */
  | 'reduced'
  | 'discharged';
export type CaseChange =
  | 'passed'
  | 'filed'
  | 'referred'
  | 'answered'
  /** The time to answer in is over, and there was no answer. */
  | 'unanswered'
  | 'ruled'
  | 'withdrawn';
export type SecurityChange = 'granted' | 'assigned' | 'released' | 'enforced';

/** Each event carries the whole record after the change. */
export type CertificateEvent =
  | {
      readonly type: 'CertificateChanged';
      readonly change: 'issued' | 'bought' | 'passed' | 'resold' | 'closed';
      readonly certificate: Certificate;
    }
  | {
      readonly type: 'CertificateAskChanged';
      readonly change: 'listed' | 'repriced' | 'bought' | 'withdrawn' | 'filled';
      readonly ask: CertificateAsk;
    }
  | {
      readonly type: 'CertificateClaimRecorded';
      readonly certificate: Certificate;
      readonly lossId: string;
      readonly totalForLossCents: number;
    };

export type AgreementEvent =
  | CertificateEvent
  | {
      readonly type: 'AgreementChanged';
      readonly change: AgreementChange;
      readonly agreement: Agreement;
      /** `passed`: whose place it was. */
      readonly fromId?: string;
    }
  | {
      readonly type: 'ObligationChanged';
      readonly change: ObligationChange;
      readonly obligation: Obligation;
      /** `passed`: whose claim or debt it was. */
      readonly fromId?: string;
      /**
       * fulfilled: who met it (`auto` is the agreed settlement at the due time); discharged:
       * `judge` by a ruling, `security` by the enforcement of the right that secured it, `unpaid`
       * goods that stayed with their seller because the buyer could not pay for them,
       * `party-gone` when whoever it was owed to is gone from the town, `agreed` when both signed
       * that what it came from is over.
       */
      readonly by?:
        | 'auto'
        | 'debtor'
        | 'creditor'
        | 'judge'
        | 'security'
        | 'unpaid'
        | 'party-gone'
        | 'agreed'
        | 'liquidation';
      /** fulfilled: who paid it out of their own pocket, where that was not the debtor. */
      readonly paidById?: string;
    }
  | { readonly type: 'CaseChanged'; readonly change: CaseChange; readonly case: Case }
  | {
      readonly type: 'SecurityChanged';
      readonly change: SecurityChange;
      readonly security: SecurityRight;
    };

export type CertificateKind = 'bond' | 'share' | 'policy';
export type CoverKind = 'fire' | 'injury' | 'illness' | 'goods';

/** Units of a share or policy series one party holds (bond units are their obligations). */
export type CertificateLot = {
  readonly id: string;
  readonly holderId: string;
  readonly units: number;
  /** When this holder got these units: a policy never covers a loss before this. */
  readonly since: number;
  /** Loss fact ids this lot has already claimed on. */
  readonly claimed?: readonly string[];
};

export type CertificateTrade = {
  readonly at: number;
  readonly unitPriceCents: number;
  readonly units: number;
  readonly kind: 'issue' | 'resale';
};

/**
 * A transferable claim series (`certificates-v1`): a bond, a passive share offering or an insurance
 * policy. One record of terms, issuer collateral per unit, holdings and the last few trades. Its
 * cashflows are real obligations (`source.kind: 'certificate'`) or firm shares, never a side ledger.
 */
export type Certificate = {
  readonly id: string;
  readonly kind: CertificateKind;
  /** Party that owes the bond or stands behind the policy, or `enterprise:<id>` issuing shares. */
  readonly issuerId: string;
  readonly text: string;
  /** Price (or premium) of one unit when bought from the issuer. */
  readonly priceCents: number;
  readonly unitsTotal: number;
  readonly unitsSold: number;
  readonly offerUntil: number;
  readonly status: 'open' | 'closed';
  readonly createdAt: number;
  readonly closedAt?: number;
  /** Cash collateral locked on the issuer per unit sold (held separately until payout or release). */
  readonly depositCents: number;
  /** Bond: what one unit pays at `dueAt`. */
  readonly repayCents?: number;
  readonly dueAt?: number;
  /** Share: the firm and how many basis points of its ownership one unit carries. */
  readonly enterpriseId?: string;
  readonly shareBps?: number;
  /** Policy: covered verifiable loss kind, payout per unit per loss, and end of cover. */
  readonly coverFor?: CoverKind;
  readonly payoutCents?: number;
  readonly coverUntil?: number;
  readonly claimCount: number;
  readonly lotCount: number;
  readonly lots: readonly CertificateLot[];
  readonly trades: readonly CertificateTrade[];
  /** Town bond: the voted purpose and the approved proposal authorizing it. */
  readonly purpose?: string;
  readonly billId?: string;
};

/** Units a holder put up for resale at an ask price, or a slice of it still for sale. */
export type CertificateAsk = {
  readonly id: string;
  readonly seriesId: string;
  readonly sellerId: string;
  readonly units: number;
  readonly unitPriceCents: number;
  /** Bond unit obligations locked into this listing while it is open. */
  readonly obligationIds: readonly string[];
  readonly createdAt: number;
  readonly status: 'open' | 'filled' | 'withdrawn';
};

/** A loss already on the town's own ledgers, in the terms a policy can be paid on. */
export type VerifiableLoss = {
  readonly id: string;
  readonly kind: CoverKind;
  readonly subjectIds: readonly string[];
  readonly at: number;
  readonly amountCents: number;
};

export type CertificatesState = {
  readonly series: Readonly<Record<string, Certificate>>;
  readonly asks: Readonly<Record<string, CertificateAsk>>;
  /** By verifiable loss id: how much of its loss all policies together have already claimed. */
  readonly lossPaidCents: Readonly<Record<string, number>>;
  readonly lossFacts: readonly VerifiableLoss[];
};

export const EMPTY_CERTIFICATES_STATE: CertificatesState = {
  series: {},
  asks: {},
  lossPaidCents: {},
  lossFacts: [],
};

export type AgreementsState = {
  readonly agreements: Readonly<Record<string, Agreement>>;
  readonly obligations: Readonly<Record<string, Obligation>>;
  readonly cases: Readonly<Record<string, Case>>;
  /** IDs still open, in the order they opened: what a time step or a brief has to look at. */
  readonly openAgreements: readonly string[];
  readonly openObligations: readonly string[];
  readonly openCases: readonly string[];
  /** Security rights; absent on a state that never had one. */
  readonly securities?: Readonly<Record<string, SecurityRight>>;
  readonly openSecurities?: readonly string[];
  /** Transferable certificate series, resale asks and loss facts; absent until first issued. */
  readonly certificates?: CertificatesState;
  /** By obligation: the past stays of its debtor at the place an unfinished deed is done. */
  readonly attendance?: Readonly<Record<string, readonly Stay[]>>;
};

/** A stay at a place, from arriving to setting off. */
export type Stay = { readonly from: number; readonly to: number };

export const EMPTY_AGREEMENTS_STATE: AgreementsState = {
  agreements: {},
  obligations: {},
  cases: {},
  openAgreements: [],
  openObligations: [],
  openCases: [],
};

/** The definition's numbers this context reads (`gen2.agreements`), in engine units. */
export type AgreementRules = {
  readonly maxOpenProposals: number;
  readonly defaultProposalMs: number;
  readonly maxProposalMs: number;
  readonly graceMs: number;
  /** How long whoever is sued has to answer. */
  readonly answerMs: number;
  readonly remedies: readonly CaseRemedy['kind'][];
};

/** Everybody an agreement binds, its proposer first. */
export const agreementParties = (
  agreement: Pick<Agreement, 'proposerId' | 'counterpartyIds'>,
): readonly string[] => [agreement.proposerId, ...agreement.counterpartyIds];

/** Everybody in it but `partyId`. */
export const othersIn = (
  agreement: Pick<Agreement, 'proposerId' | 'counterpartyIds'>,
  partyId: string,
): readonly string[] => agreementParties(agreement).filter((id) => id !== partyId);

/** Between more than two: it binds nobody until the last of them has signed. */
export const isBetweenSeveral = (agreement: Pick<Agreement, 'counterpartyIds'>): boolean =>
  agreement.counterpartyIds.length > 1;

/** Whose signature an open agreement still waits for. */
export const unsignedIn = (agreement: Agreement): readonly string[] =>
  agreement.counterpartyIds.filter((id) => agreement.signedIds?.includes(id) !== true);

/** What each party pays and receives in all under the payments written in `legs`. */
export function paymentTotals(
  legs: readonly AgreementLeg[],
  parties: readonly string[],
): readonly { readonly id: string; readonly pays: number; readonly receives: number }[] {
  const sum = (id: string, side: 'from' | 'to') =>
    legs.reduce(
      (all, leg) =>
        leg.kind === 'pay' && leg[side] === id
          ? all + leg.amountCents * (leg.repeat?.count ?? 1)
          : all,
      0,
    );
  return parties.map((id) => ({ id, pays: sum(id, 'from'), receives: sum(id, 'to') }));
}

/**
 * The payments still to come after the next one of the same agreement between the same two: a rent
 * that runs for months is one thing to know about, by its next month.
 */
export function paymentsAfterTheNext(state: AgreementsState): ReadonlySet<string> {
  const next = new Map<string, Obligation>();
  const later = new Set<string>();
  for (const id of state.openObligations) {
    const one = state.obligations[id]!;
    const { source, content, status } = one;
    if (source.kind !== 'agreement' || content.kind !== 'money' || status !== 'open') continue;
    if (content.deposit === true) continue;
    const key = `${source.id}|${one.debtorId}|${one.creditorId}`;
    const first = next.get(key);
    if (first === undefined) next.set(key, one);
    else {
      const sooner = one.dueAt < first.dueAt;
      later.add(sooner ? first.id : one.id);
      if (sooner) next.set(key, one);
    }
  }
  return later;
}

/** When everything an agreement had its parties do was done; undefined: something is still to come. */
export function settledAt(
  agreement: Agreement,
  /** Every obligation that came of it. */
  obligations: readonly Obligation[],
): number | undefined {
  const performances = agreement.legs.reduce(
    (sum, leg) => sum + ('repeat' in leg ? (leg.repeat?.count ?? 1) : 1),
    0,
  );
  // Pledges and what is done at the signing come to no obligation.
  const immediate = agreement.legs.filter((leg) => !('due' in leg) || leg.due === undefined).length;
  if (
    agreement.legs.length === 0 ||
    agreement.legs.some(({ kind }) => !['pay', 'deliver', 'deed', 'pledge'].includes(kind)) ||
    obligations.some(({ status }) => status === 'open' || status === 'defaulted') ||
    obligations.length < performances - immediate
  )
    return undefined;
  return Math.max(agreement.decidedAt ?? 0, ...obligations.map(({ closedAt }) => closedAt ?? 0));
}
