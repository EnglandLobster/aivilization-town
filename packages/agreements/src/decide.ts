/**
 * Pure decisions of the agreements context. Each returns the events to commit or a stable refusal
 * reason; none moves money. Settlement of the legs that move money, goods or rights is the
 * caller's, through the town's ordinary commands, in the same commit as these events.
 */
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import { agreementParties, isBetweenSeveral, othersIn, unsignedIn } from './model';
import { applyAgreementEvents } from './apply';
import { legsAsSigned, legsWithPaid, moneyOf, moneyOwed, paidBefore, withPart } from './paid';
import type {
  Agreement,
  AgreementEnding,
  AgreementEvent,
  AgreementLeg,
  AgreementRules,
  AgreementsState,
  Case,
  CaseRemedy,
  CaseSubject,
  Obligation,
  ObligationContent,
  Payment,
  SecurityRight,
} from './model';

export type Decision<T = object> =
  | ({ readonly ok: true; readonly events: readonly AgreementEvent[] } & T)
  | { readonly ok: false; readonly reason: RefusalReason };

const refuse = (reason: RefusalReason): { ok: false; reason: RefusalReason } => ({
  ok: false,
  reason,
});
const cents = (value: number) => Number.isSafeInteger(value) && value > 0;
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
/** How many times one leg may be done at most (said in the refusal's words too). */
const MAX_REPEATS = 366;
const isText = (value: string, max: number) =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max;

export const MAX_AGREEMENT_TEXT = 2000;
export const MAX_AGREEMENT_LEGS = 8;
/** Between several people: how many sign, the rows of their table, and the payments these come to. */
const MAX_SIGNERS = 8;
const MAX_TABLE_ROWS = 24;
export const MAX_TABLE_PAYMENTS = 60;

/** Every payment a leg comes to, and when each is due. */
const paymentsOf = (leg: Extract<AgreementLeg, { kind: 'pay' }>): readonly number[] =>
  Array.from(
    { length: leg.repeat?.count ?? 1 },
    (_, n) => leg.due! + n * (leg.repeat?.everyMs ?? 0),
  );

const TOWN = 'public';
/** The town's account takes money by an agreement that whoever acts for the town signs. */
const isTownsBy = (partyId: string, forTownId: string | undefined): boolean =>
  partyId === TOWN && forTownId !== undefined;

/**
 * Why several people cannot sign these legs, or undefined. They agree on dated payments between
 * each other, each with a part in them, or on one act of an institution.
 */
function tableProblem(
  legs: readonly AgreementLeg[],
  parties: readonly string[],
  at: number,
  /** Which of them signs for the town: what is paid to its account is paid to them for it. */
  forTownId: string | undefined,
): RefusalReason | undefined {
  if (legs.every((leg) => leg.kind === 'act')) return undefined;
  if (parties.length > MAX_SIGNERS)
    return refusal('agreement:too-many-people', { max: MAX_SIGNERS });
  const due = new Set<string>();
  for (const leg of legs) {
    if (leg.kind !== 'pay') return 'agreement:several-sign-payments-only';
    for (const personId of [leg.from, leg.to])
      if (!parties.includes(personId) && !(personId === leg.to && isTownsBy(personId, forTownId)))
        return refusal('agreement:payment-between-others', { personId });
    if (leg.due === undefined) return refusal('agreement:payment-needs-a-date');
    if (leg.due <= at) return refusal('agreement:date-passed', { at: leg.due });
    if (due.size + (leg.repeat?.count ?? 1) > MAX_TABLE_PAYMENTS)
      return refusal('agreement:payments-too-many', { max: MAX_TABLE_PAYMENTS });
    for (const day of paymentsOf(leg)) {
      const key = `${leg.from}>${leg.to}@${day}`;
      if (due.has(key))
        return refusal('agreement:same-payment-twice', { from: leg.from, to: leg.to, at: day });
      due.add(key);
    }
  }
  const idle = parties.find((id) =>
    legs.every(
      (leg) =>
        leg.kind !== 'pay' ||
        (leg.from !== id && leg.to !== id && !(id === forTownId && leg.to === TOWN)),
    ),
  );
  return idle === undefined
    ? undefined
    : refusal('agreement:signer-without-payment', { personId: idle });
}

/** Why a leg list cannot bind these parties (the proposer first), or undefined. */
export function legProblem(
  legs: readonly AgreementLeg[],
  signers: readonly string[],
  at: number,
  forTownId?: string,
  /** The accounts of firms whose money the signers may promise. */
  firmAccounts: ReadonlySet<string> = new Set(),
): RefusalReason | undefined {
  const several = signers.length > 2;
  if (legs.length === 0) return 'agreement:no-legs';
  if (legs.length > (several ? MAX_TABLE_ROWS : MAX_AGREEMENT_LEGS))
    return several
      ? refusal('agreement:payments-too-many', { max: MAX_TABLE_PAYMENTS })
      : 'agreement:too-many-legs';
  const problem = several ? tableProblem(legs, signers, at, forTownId) : undefined;
  if (problem !== undefined) return problem;
  const [proposerId] = signers;
  const parties = new Set(signers);
  // The town's money is promised only for an act of an institution, which has its own limits on it.
  const townOrders = forTownId !== undefined && legs.some((leg) => leg.kind === 'act');
  for (const [index, leg] of legs.entries()) {
    const at_ = `agreement:leg-${index + 1}`;
    if (leg.kind === 'act') {
      if (leg.by !== proposerId) return `${at_}:act-by-proposer-only`;
      if (!isText(leg.operation, 96) || !isText(leg.summary, 800)) return `${at_}:act-shape`;
      continue;
    }
    if (leg.kind === 'deliver') {
      // Goods may leave and enter an account a signer answers for (`enterprise:<id>`, `public`).
      if (leg.from === leg.to) return refusal('agreement:same-account');
      if (!isText(leg.from, 200) || !isText(leg.to, 200)) return `${at_}:parties`;
    } else if (leg.kind === 'pay' || leg.kind === 'deed') {
      // Money is promised by who signs, their own or that of a firm they run; the work may be done,
      // and its pay received, by a firm.
      const [payer, other] = leg.kind === 'pay' ? [leg.from, leg.to] : [leg.to, leg.from];
      // A deposit goes back from the account it was given to, which may be a firm's or the town's.
      const givesBack = leg.kind === 'pay' && leg.deposit === 'returned';
      if (payer === other) return refusal('agreement:same-account');
      if (!isText(other, 200)) return `${at_}:parties`;
      for (const personId of [payer, other])
        if (
          !parties.has(personId) &&
          !firmAccounts.has(personId) &&
          ((personId === payer && !givesBack && !(personId === TOWN && townOrders)) ||
            !(personId.startsWith('enterprise:') || isTownsBy(personId, forTownId)))
        )
          return refusal('agreement:payment-between-others', { personId });
    } else if (!parties.has(leg.from) || !parties.has(leg.to) || leg.from === leg.to)
      return `${at_}:parties`;
    if (leg.kind === 'habit') {
      if (!isRecord(leg.spec) || typeof leg.spec.kind !== 'string') return `${at_}:habit-spec`;
      if (!isText(leg.summary, 400)) return `${at_}:habit-summary`;
      continue;
    }
    if (leg.kind === 'employ') {
      if (!isText(leg.enterpriseId, 96) || !isText(leg.occupation, 100))
        return `${at_}:employ-firm`;
      if (!cents(leg.dailyCents)) return `${at_}:employ-wage`;
      if (!Number.isSafeInteger(leg.everyMs) || leg.everyMs < 3_600_000)
        return `${at_}:employ-pay-period`;
      if (!Number.isSafeInteger(leg.until) || leg.until <= at) return `${at_}:employ-until`;
      continue;
    }
    if (leg.kind === 'pledge') {
      const a = leg.asset;
      if (a.kind === 'goods') {
        if (!isText(a.commodity, 96)) return `${at_}:commodity`;
        if (!(Number.isFinite(a.quantity) && a.quantity > 0)) return `${at_}:quantity`;
      } else if (a.kind !== 'property' || !isText(a.propertyId, 160)) return `${at_}:asset`;
      // A security secures something: a later money or goods leg the grantor owes the holder.
      const secured = legs.some(
        (other) =>
          (other.kind === 'pay' || other.kind === 'deliver') &&
          other.from === leg.from &&
          other.to === leg.to &&
          other.due !== undefined,
      );
      if (!secured) return `${at_}:pledge-secures-nothing`;
      continue;
    }
    if (leg.due !== undefined && !Number.isSafeInteger(leg.due)) return `${at_}:due`;
    if (leg.due !== undefined && leg.due <= at)
      return refusal('agreement:date-passed', { at: leg.due });
    if (leg.kind === 'pay' && !cents(leg.amountCents)) return `${at_}:amount`;
    if (leg.kind !== 'pay' && leg.priceCents !== undefined && !cents(leg.priceCents))
      return `${at_}:amount`;
    const { repeat } = leg;
    if (
      repeat !== undefined &&
      (leg.due === undefined ||
        !Number.isSafeInteger(repeat.everyMs) ||
        repeat.everyMs < 3_600_000 ||
        !Number.isSafeInteger(repeat.count) ||
        repeat.count < 2 ||
        repeat.count > MAX_REPEATS)
    )
      return refusal('agreement:repeat-shape');
    if (leg.kind === 'deliver') {
      if (!isText(leg.commodity, 96)) return `${at_}:commodity`;
      if (!(Number.isFinite(leg.quantity) && leg.quantity > 0)) return `${at_}:quantity`;
      if (leg.stays === true && leg.priceCents !== undefined)
        return refusal('agreement:what-stays-yours-has-no-price');
    }
    if (leg.kind === 'deed' && !isText(leg.text, 400)) return `${at_}:text`;
  }
  return undefined;
}

export function proposeAgreement(input: {
  readonly state: AgreementsState;
  readonly rules: AgreementRules;
  readonly id: string;
  readonly at: number;
  readonly proposerId: string;
  readonly counterpartyIds: readonly string[];
  readonly text: string;
  readonly legs: readonly AgreementLeg[];
  readonly templateId?: string;
  readonly expiresAt?: number;
  readonly arbitratorId?: string;
  readonly replaces?: string;
  /** Who acts for the town now (the mayor), if anybody does. */
  readonly townActorId?: string;
  /** The accounts of the firms the signers run and deal for here. */
  readonly firmAccounts?: readonly string[];
  /** What was paid outside any deal, and which of it the proposer says is part of this one. */
  readonly payments?: readonly Payment[];
  readonly paidIds?: readonly string[];
}): Decision<{ readonly agreement: Agreement }> {
  const { state, rules, at } = input;
  if (state.agreements[input.id] !== undefined) return refuse('agreement:id-taken');
  if (input.counterpartyIds.length === 0) return refuse('agreement:with-nobody');
  if (input.counterpartyIds.includes(input.proposerId))
    return refuse(refusal('agreement:with-yourself'));
  const signers = agreementParties(input);
  const twice = signers.find((id, index) => signers.indexOf(id) !== index);
  if (twice !== undefined)
    return refuse(refusal('agreement:person-named-twice', { personId: twice }));
  if (!isText(input.text, MAX_AGREEMENT_TEXT)) return refuse('agreement:text');
  const forTownId = signers.find((id) => id === input.townActorId);
  const named = input.replaces === undefined ? undefined : replacedBy(state, input);
  if (named !== undefined && 'refused' in named) return refuse(named.refused);
  // Other terms answering a change or a call-off are still about what that one was about.
  const countered = named?.kind === 'offer' ? named.offer : undefined;
  const replaces =
    countered !== undefined && isInForce(state, countered.replaces)
      ? countered.replaces
      : input.replaces;
  const replaced =
    replaces === input.replaces ? named : replacedBy(state, { ...input, replaces: replaces! });
  if (replaced !== undefined && 'refused' in replaced) return refuse(replaced.refused);
  // Nothing in the place of a deal in force: they agree that it is over.
  const callsOff = input.legs.length === 0 && replaced !== undefined && replaced.kind !== 'offer';
  const problem = callsOff
    ? undefined
    : legProblem(input.legs, signers, at, forTownId, new Set(input.firmAccounts));
  if (problem !== undefined) return refuse(problem);
  const counted = legsWithPaid(state, input.legs, input.payments ?? [], input.paidIds);
  if ('refused' in counted) return refuse(counted.refused);
  if (input.arbitratorId !== undefined && signers.includes(input.arbitratorId))
    return refuse('agreement:arbitrator-is-a-party');
  const open = state.openAgreements.filter(
    (id) => state.agreements[id]?.proposerId === input.proposerId,
  ).length;
  if (open >= rules.maxOpenProposals) return refuse(refusal('agreement:too-many-open-proposals'));
  // Nobody can accept what should have happened already: an offer lapses with its first date.
  const firstDate = Math.min(
    ...input.legs.map((leg) =>
      'due' in leg && !(leg.kind === 'pay' && leg.orAtSigning === true)
        ? (leg.due ?? Infinity)
        : Infinity,
    ),
  );
  const expiresAt = Math.min(input.expiresAt ?? at + rules.defaultProposalMs, firstDate);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= at || expiresAt > at + rules.maxProposalMs)
    return refuse(refusal('agreement:expiry'));
  const events: AgreementEvent[] = [];
  // The signatures under the old version of an offer were for that version.
  if (countered !== undefined)
    events.push({
      type: 'AgreementChanged',
      change: 'countered',
      agreement: { ...countered, status: 'countered', decidedAt: at, counteredBy: input.id },
    });
  const agreement: Agreement = {
    id: input.id,
    proposerId: input.proposerId,
    counterpartyIds: input.counterpartyIds,
    text: input.text,
    ...(input.templateId === undefined ? {} : { templateId: input.templateId }),
    legs: counted.legs,
    ...(input.arbitratorId === undefined ? {} : { arbitratorId: input.arbitratorId }),
    ...(replaces === undefined ? {} : { replaces }),
    status: 'open',
    proposedAt: at,
    expiresAt,
  };
  events.push({ type: 'AgreementChanged', change: 'proposed', agreement });
  return { ok: true, events, agreement };
}

/** Whether a deal, or one time of it, is still there to be changed or called off. */
function isInForce(state: AgreementsState, id: string | undefined): boolean {
  if (id === undefined) return false;
  const time = state.obligations[id];
  return time === undefined ? state.agreements[id]?.status === 'accepted' : !closed(time);
}

/** What an offer would take the place of, or why it cannot. */
function replacedBy(
  state: AgreementsState,
  {
    replaces,
    proposerId,
    counterpartyIds,
    legs,
  }: Pick<Agreement, 'replaces' | 'proposerId' | 'counterpartyIds' | 'legs'>,
):
  | { readonly kind: 'offer'; readonly offer: Agreement }
  | { readonly kind: 'deal'; readonly deal: Agreement }
  | { readonly kind: 'time'; readonly time: Obligation }
  | { readonly refused: RefusalReason } {
  const signers = [proposerId, ...counterpartyIds];
  const time = state.obligations[replaces!];
  const deal = state.agreements[time?.source.kind === 'agreement' ? time.source.id : replaces!];
  if (deal === undefined || !agreementParties(deal).includes(proposerId))
    return { refused: refusal('agreement:replaces-nothing-of-yours') };
  // Anybody in an offer may put other terms in its place, whoever offered it first still being asked.
  if (deal.status === 'open')
    return signers.includes(deal.proposerId)
      ? { kind: 'offer', offer: deal }
      : { refused: refusal('agreement:replaces-nothing-of-yours') };
  const parties = agreementParties(deal);
  if (parties.length !== signers.length || parties.some((id) => !signers.includes(id)))
    return { refused: refusal('agreement:replaced-by-its-own-signers', { personIds: parties }) };
  const job = deal.legs.find((leg) => leg.kind === 'employ');
  const goesOn = legs.some(
    (leg) => leg.kind === 'employ' && leg.enterpriseId === job?.enterpriseId && leg.to === job.to,
  );
  if (job !== undefined && !goesOn) return { refused: refusal('agreement:a-job-ends-by-leaving') };
  if (time !== undefined)
    return closed(time)
      ? { refused: refusal('agreement:already-over', { id: time.id }) }
      : { kind: 'time', time };
  return deal.status === 'accepted'
    ? { kind: 'deal', deal }
    : { refused: refusal('agreement:already-over', { id: deal.id }) };
}

/**
 * Both signed that something else, or nothing, is in the place of a deal in force: all it still had
 * them do is off. What fell due and was not done stays owed, for somebody may have had the other
 * side of it, but for goods against their price: those change hands together, so nobody has had
 * anything. One time of a deal is off whatever its state, and the rest goes on. The same thing done
 * over on other terms from a later day leaves what comes before that day as it was.
 */
export function calledOff(
  state: AgreementsState,
  agreement: Pick<Agreement, 'replaces' | 'proposerId' | 'counterpartyIds' | 'legs'>,
  at: number,
  graceMs: number,
): AgreementEvent[] {
  if (agreement.replaces === undefined) return [];
  const replaced = replacedBy(state, agreement);
  if ('refused' in replaced || replaced.kind === 'offer') return [];
  if (replaced.kind === 'time') return dischargedByBoth(replaced.time, at, graceMs);
  const { deal } = replaced;
  const until = untilTheNewBegins(deal, agreement.legs, at);
  if (until !== undefined)
    return [
      { type: 'AgreementChanged', change: 'shortened', agreement: until.deal },
      ...state.openObligations.flatMap((id): AgreementEvent[] => {
        const one = state.obligations[id]!;
        const { source, dueAt } = one;
        return source.kind === 'agreement' && source.id === deal.id && dueAt >= until.begins
          ? dischargedByBoth(one, at, graceMs)
          : [];
      }),
    ];
  const swaps = (one: Obligation) =>
    one.content.kind === 'goods' && one.priceCents !== undefined && one.dueAt <= at;
  return [
    ...endedEarly(state, {
      agreementId: deal.id,
      at,
      by: agreement.legs.length === 0 ? 'agreed' : 'renewed',
      graceMs,
    }),
    ...state.openObligations.flatMap((id): AgreementEvent[] => {
      const one = state.obligations[id]!;
      return one.source.kind === 'agreement' && one.source.id === deal.id && swaps(one)
        ? dischargedByBoth(one, at, graceMs)
        : [];
    }),
  ];
}

/** A deal of many times with only those that come before another of many begins; none come: nothing. */
function untilTheNewBegins(
  deal: Agreement,
  legs: readonly AgreementLeg[],
  at: number,
): { readonly deal: Agreement; readonly begins: number } | undefined {
  const begins = Math.min(
    ...legs.map((leg) => ('repeat' in leg && leg.repeat !== undefined ? leg.due! : Infinity)),
  );
  if (begins === Infinity) return undefined;
  const kept = deal.legs.flatMap((leg) => {
    if (!('repeat' in leg) || leg.repeat === undefined) return [];
    const { everyMs, count } = leg.repeat;
    const left = Math.min(count, Math.ceil((begins - leg.due!) / everyMs));
    return left > 0 && leg.due! + (left - 1) * everyMs > at
      ? [{ ...leg, repeat: { everyMs, count: left } }]
      : [];
  });
  return kept.length === deal.legs.length ? { deal: { ...deal, legs: kept }, begins } : undefined;
}

const dischargedByBoth = (one: Obligation, at: number, graceMs: number): AgreementEvent[] => [
  {
    type: 'ObligationChanged',
    change: 'discharged',
    obligation: { ...one, status: 'discharged', closedAt: at },
    by: 'agreed',
  },
  ...advanceBack(one, at, graceMs),
];

/**
 * What was paid in advance for goods or work that are not to come any more goes back to whoever
 * paid it: owed from now on. A debt paid in part was paid; nothing of that goes back.
 */
function advanceBack(one: Obligation, at: number, graceMs: number): AgreementEvent[] {
  const { content, paidCents = 0 } = one;
  if (paidCents === 0 || (content.kind !== 'goods' && content.kind !== 'deed')) return [];
  return [
    {
      type: 'ObligationChanged',
      change: 'created',
      obligation: {
        id: `${one.id}.back`,
        source: one.source,
        debtorId: one.debtorId,
        creditorId: one.creditorId,
        content: { kind: 'money', amountCents: paidCents },
        dueAt: at,
        graceUntil: at + graceMs,
        status: 'open',
        createdAt: at,
      },
    },
  ];
}

type DatedLeg = Extract<AgreementLeg, { kind: 'pay' | 'deliver' | 'deed' }>;

/** One performance of a dated leg as an obligation: `<agreement>.<leg>`, or `….<n>` of several. */
function legObligation(
  agreementId: string,
  leg: DatedLeg,
  index: number,
  dueAt: number,
  createdAt: number,
  graceMs: number,
  period?: number,
): Obligation {
  const content: ObligationContent =
    leg.kind === 'pay'
      ? {
          kind: 'money',
          amountCents: leg.amountCents,
          ...(leg.deposit === 'returned' ? { deposit: true as const } : {}),
        }
      : leg.kind === 'deliver'
        ? {
            kind: 'goods',
            commodity: leg.commodity,
            quantity: leg.quantity,
            ...(leg.stays === true ? { stays: true as const } : {}),
          }
        : {
            kind: 'deed',
            text: leg.text,
            ...(leg.placeId === undefined ? {} : { placeId: leg.placeId }),
          };
  return {
    id:
      period === undefined
        ? `${agreementId}.${index + 1}`
        : recurringObligationId(agreementId, index, period),
    source: { kind: 'agreement', id: agreementId },
    debtorId: leg.from,
    creditorId: leg.to,
    content,
    ...(leg.kind === 'pay' || leg.priceCents === undefined ? {} : { priceCents: leg.priceCents }),
    dueAt,
    graceUntil: dueAt + graceMs,
    status: 'open',
    createdAt,
  };
}

/**
 * One counterparty's answer. A no ends the offer for everybody. A yes signs this version; the last
 * signature puts it in force and returns the legs to settle now (in order) and the obligations
 * created for the rest, which the caller commits both or neither. Before that nobody owes anything.
 */
export function respondToAgreement(input: {
  readonly state: AgreementsState;
  readonly rules: AgreementRules;
  readonly agreementId: string;
  readonly actorId: string;
  readonly accept: boolean;
  readonly at: number;
  /** What was paid outside any deal, by anybody in this one to another. */
  readonly payments?: readonly Payment[];
}): Decision<{ readonly immediate: readonly AgreementLeg[]; readonly agreement: Agreement }> {
  const agreement = input.state.agreements[input.agreementId];
  if (agreement === undefined) return refuse(refusal('agreement:unknown'));
  if (!agreement.counterpartyIds.includes(input.actorId))
    return refuse(refusal('agreement:not-addressed-to-you'));
  if (agreement.status !== 'open') return refuse(refusal('agreement:already-answered'));
  if (agreement.expiresAt <= input.at) return refuse(refusal('agreement:expired'));
  if (!input.accept) {
    const declined: Agreement = {
      ...agreement,
      status: 'declined',
      decidedAt: input.at,
      declinedBy: input.actorId,
    };
    return {
      ok: true,
      events: [{ type: 'AgreementChanged', change: 'declined', agreement: declined }],
      immediate: [],
      agreement: declined,
    };
  }
  const waitingFor = unsignedIn(agreement);
  if (!waitingFor.includes(input.actorId))
    return refuse(refusal('agreement:already-signed', { waitingFor }));
  const signedIds = [...(agreement.signedIds ?? []), input.actorId];
  if (waitingFor.length > 1) {
    const signed: Agreement = { ...agreement, signedIds };
    return {
      ok: true,
      events: [{ type: 'AgreementChanged', change: 'signed', agreement: signed }],
      immediate: [],
      agreement: signed,
    };
  }
  const several = isBetweenSeveral(agreement);
  const counted = legsAsSigned(input.state, agreement, input.payments ?? []);
  if ('refused' in counted) return refuse(counted.refused);
  const { legs } = counted;
  const accepted: Agreement = {
    ...agreement,
    legs,
    ...(several ? { signedIds } : {}),
    status: 'accepted',
    decidedAt: input.at,
  };
  const events: AgreementEvent[] = [
    { type: 'AgreementChanged', change: 'accepted', agreement: accepted },
    ...calledOff(input.state, agreement, input.at, input.rules.graceMs),
  ];
  const immediate: AgreementLeg[] = [];
  const created: Obligation[] = [];
  legs.forEach((leg, index) => {
    if (leg.kind === 'pledge' || leg.kind === 'habit') {
      immediate.push(leg);
      return;
    }
    if (leg.kind === 'employ') {
      // The worker joins now; the town settles the wages on each payday until the term ends.
      immediate.push(leg);
      const dueAt = Math.min(input.at + leg.everyMs, leg.until);
      const obligation: Obligation = {
        id: `${agreement.id}.${index + 1}`,
        source: { kind: 'agreement', id: agreement.id },
        debtorId: leg.from,
        creditorId: leg.to,
        content: {
          kind: 'wages',
          enterpriseId: leg.enterpriseId,
          everyMs: leg.everyMs,
          until: leg.until,
        },
        dueAt,
        graceUntil: dueAt + input.rules.graceMs,
        status: 'open',
        createdAt: input.at,
      };
      created.push(obligation);
      events.push({ type: 'ObligationChanged', change: 'created', obligation });
      return;
    }
    if (
      leg.kind === 'act' ||
      leg.due === undefined ||
      (leg.kind === 'pay' && leg.orAtSigning === true && leg.due <= input.at)
    ) {
      immediate.push(...leftAtSigning(leg));
      return;
    }
    const { due, repeat } = leg;
    // Between two, the next of several opens when the one before falls due. Between more, each is
    // owed from the start, so that whatever becomes of one person ends nothing between the others.
    // So is each that was paid, whole or in part, before.
    const open = several ? (repeat?.count ?? 1) : 1;
    const each = moneyOf(leg) === undefined ? 0 : moneyOf(leg)!.cents / (repeat?.count ?? 1);
    let paidCents = paidBefore(leg);
    for (let period = 0; period < open || paidCents > 0; period += 1) {
      const part = Math.min(paidCents, each);
      paidCents -= part;
      const obligation = withPart(
        legObligation(
          agreement.id,
          leg,
          index,
          due + period * (repeat?.everyMs ?? 0),
          input.at,
          input.rules.graceMs,
          repeat === undefined ? undefined : period,
        ),
        part,
      );
      created.push(obligation);
      events.push({ type: 'ObligationChanged', change: 'created', obligation });
      if (leg.kind === 'pay' && part > 0 && part === each)
        events.push(obligationFulfilled(obligation, input.at, 'debtor'));
    }
  });
  legs.forEach((leg, index) => {
    if (leg.kind !== 'pledge') return;
    const security: SecurityRight = {
      id: `${agreement.id}.${index + 1}`,
      agreementId: agreement.id,
      grantorId: leg.from,
      holderId: leg.to,
      asset: leg.asset,
      secures: created
        .filter(
          (o) => o.debtorId === leg.from && o.creditorId === leg.to && o.content.kind !== 'deed',
        )
        .map((o) => o.id),
      status: 'active',
      createdAt: input.at,
    };
    events.push({ type: 'SecurityChanged', change: 'granted', security });
  });
  return { ok: true, events, immediate, agreement: accepted };
}

/** What a leg that settles at the signing still moves: nothing, where all of it was paid before. */
function leftAtSigning(leg: AgreementLeg): readonly AgreementLeg[] {
  const before = paidBefore(leg);
  if (before === 0 || leg.kind === 'act') return [leg];
  if (leg.kind === 'pay') {
    const { paid: _counted, ...rest } = leg;
    void _counted;
    return before < leg.amountCents ? [{ ...rest, amountCents: leg.amountCents - before }] : [];
  }
  if (leg.kind !== 'deliver') return [leg];
  const { paid: _counted, priceCents = 0, ...rest } = leg;
  void _counted;
  return [{ ...rest, ...(before < priceCents ? { priceCents: priceCents - before } : {}) }];
}

export function withdrawAgreement(input: {
  readonly state: AgreementsState;
  readonly agreementId: string;
  readonly actorId: string;
  readonly at: number;
}): Decision {
  const agreement = input.state.agreements[input.agreementId];
  if (agreement === undefined) return refuse(refusal('agreement:unknown'));
  if (agreement.proposerId !== input.actorId) return refuse(refusal('agreement:not-yours'));
  if (agreement.status !== 'open') return refuse(refusal('agreement:already-answered'));
  return {
    ok: true,
    events: [
      {
        type: 'AgreementChanged',
        change: 'withdrawn',
        agreement: { ...agreement, status: 'withdrawn', decidedAt: input.at },
      },
    ],
  };
}

/** Open proposals past their expiry, closed as expired. */
export function expireAgreements(state: AgreementsState, at: number): AgreementEvent[] {
  return state.openAgreements.flatMap((id) => {
    const agreement = state.agreements[id]!;
    return agreement.expiresAt <= at
      ? [
          {
            type: 'AgreementChanged' as const,
            change: 'expired' as const,
            agreement: { ...agreement, status: 'expired' as const, decidedAt: at },
          },
        ]
      : [];
  });
}

/** The firms an offer cannot do without: where the job is, whose money or goods, whose decision. */
const firmsNeeded = (legs: readonly AgreementLeg[]): readonly string[] =>
  legs.flatMap((leg) => {
    if (leg.kind === 'act') {
      const { enterpriseId } = leg.payload;
      return typeof enterpriseId === 'string' ? [enterpriseId] : [];
    }
    return [
      ...(leg.kind === 'employ' ? [leg.enterpriseId] : []),
      ...[leg.from, leg.to].flatMap((id) =>
        id.startsWith('enterprise:') ? [id.slice('enterprise:'.length)] : [],
      ),
    ];
  });

/** Whether what an offer would change or call off is no longer as the offer found it. */
function subjectGone(state: AgreementsState, offer: Agreement): boolean {
  if (offer.replaces === undefined) return false;
  const time = state.obligations[offer.replaces];
  const deal = state.agreements[time?.source.id ?? offer.replaces];
  // What takes the place of another offer was settled when it was made (`countered`).
  if (deal?.status !== 'accepted' && deal?.status !== 'ended') return false;
  // New terms for a whole deal that ran out stand by themselves.
  if (time === undefined && offer.legs.length > 0 && deal.status === 'ended') return false;
  return 'refused' in replacedBy(state, offer);
}

/**
 * Offers that nobody can answer any more: the one time they were about is done or off, the deal they
 * would stop is over or has passed to other people, or a firm they need has closed.
 */
export function offersOvertaken(
  state: AgreementsState,
  at: number,
  closedFirms: ReadonlySet<string>,
): AgreementEvent[] {
  return state.openAgreements.flatMap((id): AgreementEvent[] => {
    const offer = state.agreements[id]!;
    return subjectGone(state, offer) || firmsNeeded(offer.legs).some((one) => closedFirms.has(one))
      ? [
          {
            type: 'AgreementChanged',
            change: 'overtaken',
            agreement: { ...offer, status: 'overtaken', decidedAt: at },
          },
        ]
      : [];
  });
}

/** A deposit still to be given back under an agreement. */
export const depositsHeld = (
  state: AgreementsState,
  agreementId: string,
): readonly (Obligation & {
  readonly content: { readonly kind: 'money'; amountCents: number };
})[] =>
  state.openObligations.flatMap((id) => {
    const one = state.obligations[id]!;
    const { source, content } = one;
    return source.kind === 'agreement' &&
      source.id === agreementId &&
      content.kind === 'money' &&
      content.deposit === true
      ? [{ ...one, content }]
      : [];
  });

/**
 * An agreement over before its time: what was not yet due under it is owed no more. The deposit of a
 * lease is due back now (`party-gone`: the tenant moved away; `judge`: a ruling ended it), or is
 * settled by the two who signed that the lease is over (`agreed`: their own agreement pays back what
 * they agreed on). Of a job signed again (`renewed`), its paydays are those of the new contract.
 */
type JobEnding = 'term' | 'laid-off' | 'resigned' | 'retired' | 'firm-closed';

export function endedEarly(
  state: AgreementsState,
  input: {
    readonly agreementId: string;
    readonly at: number;
    readonly by: Exclude<AgreementEnding['why'], JobEnding>;
    readonly graceMs: number;
  },
): AgreementEvent[] {
  const { agreementId, at, by, graceMs } = input;
  const agreement = state.agreements[agreementId]!;
  const deposits = new Set(depositsHeld(state, agreementId).map(({ id }) => id));
  const signed = by === 'agreed' || by === 'renewed';
  return [
    agreementEnded(agreement, { at, why: by }),
    ...state.openObligations
      .map((id) => state.obligations[id]!)
      .filter(({ source }) => source.kind === 'agreement' && source.id === agreementId)
      .flatMap((one): AgreementEvent[] => {
        const isDeposit = deposits.has(one.id);
        if (isDeposit ? !signed && one.dueAt <= at : one.status !== 'open' || one.dueAt <= at)
          return [];
        return isDeposit && !signed
          ? [
              {
                type: 'ObligationChanged',
                change: 'brought-forward',
                obligation: { ...one, dueAt: at, graceUntil: at + graceMs },
              },
            ]
          : [
              ...(signed ? advanceBack(one, at, graceMs) : []),
              {
                type: 'ObligationChanged',
                change: 'discharged',
                obligation: { ...one, status: 'discharged', closedAt: at },
                by: signed ? 'agreed' : by === 'judge' || by === 'unpaid' ? 'judge' : 'party-gone',
              },
            ];
      }),
  ];
}

export const agreementEnded = (agreement: Agreement, ended: AgreementEnding): AgreementEvent => ({
  type: 'AgreementChanged',
  change: 'ended',
  agreement: { ...agreement, status: 'ended', ended },
});

/**
 * A job is over, however it came to be. Its last payday is now: what is still owed for work done
 * falls due at once and is settled or defaulted like any payday; where nothing is, that is that.
 */
export function jobEnded(
  state: AgreementsState,
  input: {
    readonly agreementId: string;
    readonly ended: AgreementEnding;
    readonly owesWages: boolean;
    readonly graceMs: number;
  },
): AgreementEvent[] {
  const { agreementId, ended, owesWages, graceMs } = input;
  const { at } = ended;
  return [
    agreementEnded(state.agreements[agreementId]!, ended),
    ...state.openObligations.flatMap((id): AgreementEvent[] => {
      const one = state.obligations[id]!;
      const { source, content } = one;
      if (source.kind !== 'agreement' || source.id !== agreementId || content.kind !== 'wages')
        return [];
      if (!owesWages) return [obligationFulfilled(one, at, 'auto')];
      const due = one.dueAt <= at ? {} : { dueAt: at, graceUntil: at + graceMs };
      return [
        {
          type: 'ObligationChanged',
          change: 'brought-forward',
          obligation: { ...one, ...due, content: { ...content, until: at } },
        },
      ];
    }),
  ];
}

/**
 * Somebody takes the place of a side of an agreement between two (whoever is `leaving` it), and the
 * other stays: all that is still to come under it is theirs, and so are a deposit that was handed over and a case
 * over it. What had fallen due before stays with whom it fell due.
 */
export function agreementPassed(
  state: AgreementsState,
  input: {
    readonly agreementId: string;
    /** Whether a party or an account of the agreement is of the side that leaves it. */
    readonly leaving: (id: string) => boolean;
    readonly toId: string;
    readonly at: number;
  },
): AgreementEvent[] {
  const { agreementId, leaving, toId, at } = input;
  const agreement = state.agreements[agreementId]!;
  const side = (id: string) => (leaving(id) ? toId : id);
  const passes = new Set(
    state.openObligations.filter((id) => {
      const { source, content, status, dueAt } = state.obligations[id]!;
      return (
        source.kind === 'agreement' &&
        source.id === agreementId &&
        ((content.kind === 'money' && content.deposit === true) ||
          (status === 'open' && dueAt > at))
      );
    }),
  );
  return [
    {
      type: 'AgreementChanged',
      change: 'passed',
      fromId: agreementParties(agreement).find(leaving)!,
      agreement: {
        ...agreement,
        proposerId: side(agreement.proposerId),
        counterpartyIds: agreement.counterpartyIds.map(side),
        legs: agreement.legs.map((leg) =>
          leg.kind === 'act' ? leg : { ...leg, from: side(leg.from), to: side(leg.to) },
        ),
      },
    },
    ...[...passes].map((id): AgreementEvent => {
      const one = state.obligations[id]!;
      return {
        type: 'ObligationChanged',
        change: 'passed',
        obligation: { ...one, debtorId: side(one.debtorId), creditorId: side(one.creditorId) },
      };
    }),
    ...(state.openSecurities ?? []).flatMap((id): AgreementEvent[] => {
      const right = state.securities![id]!;
      return right.agreementId === agreementId && leaving(right.holderId)
        ? [{ type: 'SecurityChanged', change: 'assigned', security: { ...right, holderId: toId } }]
        : [];
    }),
    ...state.openCases.flatMap((id): AgreementEvent[] => {
      const one = state.cases[id]!;
      const { subject } = one;
      const over =
        (subject.kind === 'agreement' && subject.id === agreementId) ||
        (subject.kind === 'obligation' && passes.has(subject.id));
      return over
        ? [
            {
              type: 'CaseChanged',
              change: 'passed',
              case: { ...one, filerId: side(one.filerId), respondentId: side(one.respondentId) },
            },
          ]
        : [];
    }),
  ];
}

/** Whether a case that may decide over an obligation is still to be ruled on. */
export const isBeforeAJudge = (state: AgreementsState, { id, source }: Obligation): boolean =>
  state.openCases.some((caseId) => {
    const { subject } = state.cases[caseId]!;
    return (
      (subject.kind === 'obligation' && subject.id === id) ||
      (subject.kind === 'agreement' && source.kind === 'agreement' && subject.id === source.id)
    );
  });

/** Offers somebody made or was made lapse; what is signed stands (they live in another town now). */
export const offersWithoutParty = (
  state: AgreementsState,
  partyId: string,
  at: number,
): AgreementEvent[] => endedWithoutParty(state, partyId, at, (one) => one.status === 'open');

/** Who comes into what somebody, or a firm, had when they are no more. */
type Succession = {
  readonly partyId: string;
  /** Who takes what cannot be divided. */
  readonly headId: string;
  readonly divide: (cents: number) => readonly { readonly id: string; readonly amount: number }[];
  readonly at: number;
};

/**
 * What somebody who is no more was owed (and, of a firm, owed) is their successors', on the terms it
 * had: money by their shares; goods, deeds, what is pledged for and what is before a judge whole to
 * one of them, and with it the pledge and the case. What a successor and the other side owed each
 * other ends with it. A case over nothing that passes is over, but for a firm's, whose head answers.
 */
function sidePassed(
  state: AgreementsState,
  { partyId, headId, divide, at }: Succession,
  passes: (one: Obligation) => boolean,
  answersForAll: boolean,
): AgreementEvent[] {
  const side = (id: string) => (id === partyId ? headId : id);
  const whole = new Set<string>();
  const passed = state.openObligations.flatMap((id): AgreementEvent[] => {
    const one = state.obligations[id]!;
    if ((one.debtorId !== partyId && one.creditorId !== partyId) || !passes(one)) return [];
    const { content } = one;
    const owes = one.debtorId === partyId;
    const parts =
      content.kind === 'money' &&
      one.source.kind !== 'certificate' &&
      !isBeforeAJudge(state, one) &&
      !securityFor(state, id)
        ? divide(content.amountCents).map(({ id: holder, amount }) => ({
            holder,
            content: { ...content, amountCents: amount },
          }))
        : [{ holder: headId, content }];
    const [only] = parts;
    if (parts.length !== 1 || only!.holder === (owes ? one.creditorId : one.debtorId))
      return dividedAmong(one, parts, at, owes);
    whole.add(id);
    return [
      {
        type: 'ObligationChanged',
        change: 'passed',
        fromId: partyId,
        obligation: {
          ...one,
          ...(owes ? { debtorId: only!.holder } : { creditorId: only!.holder }),
        },
      },
    ];
  });
  const pledges = (state.openSecurities ?? []).flatMap((id): AgreementEvent[] => {
    const right = state.securities![id]!;
    return right.holderId === partyId && right.secures.some((one) => whole.has(one))
      ? [{ type: 'SecurityChanged', change: 'assigned', security: { ...right, holderId: headId } }]
      : [];
  });
  const cases = state.openCases.flatMap((id): AgreementEvent[] => {
    const one = state.cases[id]!;
    if (one.filerId !== partyId && one.respondentId !== partyId) return [];
    const [filerId, respondentId] = [side(one.filerId), side(one.respondentId)];
    const { subject } = one;
    const goesOn =
      answersForAll ||
      (subject.kind === 'obligation' && whole.has(subject.id)) ||
      (subject.kind === 'agreement' &&
        [...whole].some((debt) => {
          const { source } = state.obligations[debt]!;
          return source.kind === 'agreement' && source.id === subject.id;
        }));
    return [
      filerId === respondentId || !goesOn
        ? { type: 'CaseChanged', change: 'withdrawn', case: { ...one, status: 'withdrawn' } }
        : { type: 'CaseChanged', change: 'passed', case: { ...one, filerId, respondentId } },
    ];
  });
  return [...passed, ...pledges, ...cases];
}

/** Whether an agreement only goes on paying `partyId`, or bringing them goods, for nothing more. */
function onlyOwes(
  state: AgreementsState,
  agreement: Agreement,
  partyId: string,
  at: number,
): boolean {
  const goesOn = (leg: AgreementLeg) =>
    'repeat' in leg &&
    leg.repeat !== undefined &&
    leg.due! + (leg.repeat.count - 1) * leg.repeat.everyMs > at;
  return (
    agreement.legs.some(
      (leg) =>
        (leg.kind === 'pay' || (leg.kind === 'deliver' && leg.priceCents === undefined)) &&
        leg.to === partyId &&
        goesOn(leg),
    ) &&
    agreement.legs.every(
      (leg) =>
        ['pay', 'deliver', 'pledge', 'act'].includes(leg.kind) &&
        !('from' in leg && leg.from === partyId && goesOn(leg)),
    ) &&
    !state.openObligations.some((id) => {
      const { source, debtorId } = state.obligations[id]!;
      return source.kind === 'agreement' && source.id === agreement.id && debtorId === partyId;
    })
  );
}

/**
 * A party is gone from the town (dead, or left for good): offers they are in lapse, and their
 * agreements with one other end (nothing more falls due). What was owed to them is property like
 * their house, and goes the way it goes: money and goods to their heirs, or to the town, and an
 * agreement that only goes on paying them goes on paying the heir. What they were to be given only
 * against a price, or to have done for them, is over. What they owe stays for their estate
 * (`debtClosedByEstate`). What several others signed with them goes on between those others.
 */
export function agreementsWithoutParty(
  state: AgreementsState,
  partyId: string,
  at: number,
  heirIds: readonly string[],
): AgreementEvent[] {
  const headId = heirIds[0]!;
  const events: AgreementEvent[] = [];
  let running = state;
  const add = (more: readonly AgreementEvent[]) => {
    running = applyAgreementEvents(running, more);
    events.push(...more);
  };
  for (const { id } of Object.values(state.agreements)) {
    const one = running.agreements[id]!;
    if (one.status !== 'accepted' || isBetweenSeveral(one)) continue;
    const [staysId] = othersIn(one, partyId);
    if (
      agreementParties(one).includes(partyId) &&
      staysId !== undefined &&
      staysId !== headId &&
      onlyOwes(running, one, partyId, at)
    )
      add(
        agreementPassed(running, {
          agreementId: id,
          leaving: (one) => one !== staysId,
          toId: headId,
          at,
        }),
      );
  }
  add(
    endedWithoutParty(
      running,
      partyId,
      at,
      (one) => one.status === 'open' || (one.status === 'accepted' && !isBetweenSeveral(one)),
    ),
  );
  add(
    running.openObligations.flatMap((id): AgreementEvent[] => {
      const { creditorId, content, priceCents } = running.obligations[id]!;
      return creditorId === partyId && (priceCents !== undefined || !isGoods(content))
        ? dividedAmong(running.obligations[id]!, [], at)
        : [];
    }),
  );
  add(
    sidePassed(
      running,
      {
        partyId,
        headId,
        divide: (cents) =>
          heirIds.map((id, index) => ({ id, amount: evenPart(cents, heirIds, index) })),
        at,
      },
      (one) => one.creditorId === partyId,
      false,
    ),
  );
  return events;
}
const isGoods = ({ kind }: ObligationContent) => kind === 'money' || kind === 'goods';

/**
 * A debt of somebody dead after their estate paid `paidCents` of it: met, or else over for the rest.
 * What a house is pledged for stays a default, for the creditor to take the house.
 */
export function debtClosedByEstate(
  state: AgreementsState,
  one: Obligation,
  paidCents: number,
  at: number,
): AgreementEvent[] {
  const { content } = one;
  const leftCents = content.kind === 'money' ? content.amountCents - paidCents : 0;
  if (content.kind === 'money' && leftCents <= 0) return [obligationFulfilled(one, at, 'auto')];
  const left: Obligation =
    content.kind === 'money' && paidCents > 0
      ? { ...one, content: { ...content, amountCents: leftCents } }
      : one;
  const reduced: AgreementEvent[] =
    left === one ? [] : [{ type: 'ObligationChanged', change: 'reduced', obligation: left }];
  if (securityFor(state, one.id)?.asset.kind === 'property')
    return left.status === 'defaulted' ? reduced : [...reduced, obligationDefaulted(left, at)];
  return [...reduced, ...dividedAmong(left, [], at)];
}

const endedWithoutParty = (
  state: AgreementsState,
  partyId: string,
  at: number,
  ends: (one: Agreement) => boolean,
): AgreementEvent[] =>
  Object.values(state.agreements)
    .filter((one) => ends(one) && agreementParties(one).includes(partyId))
    .sort((a, b) => a.id.localeCompare(b.id, 'en'))
    .map((one): AgreementEvent => {
      if (one.status !== 'open') return agreementEnded(one, { at, why: 'party-gone' });
      const lapsed: Agreement = { ...one, status: 'expired', decidedAt: at };
      return { type: 'AgreementChanged', change: 'expired', agreement: lapsed };
    });

/**
 * A firm ends, and what it still owed or was owed is its holders': money by their shares (`divide`),
 * goods and deeds in the person who ran it. Nothing new falls due under its agreements. A case it is
 * a side of goes on with the person who ran it, and so does, whole, what the case is over: the ruling
 * takes the place of that one debt. Their own case against it is over.
 */
export function agreementsWithoutFirm(state: AgreementsState, input: Succession): AgreementEvent[] {
  const { partyId, at } = input;
  const names = (leg: AgreementLeg) =>
    'from' in leg && 'to' in leg && (leg.from === partyId || leg.to === partyId);
  const ended = Object.values(state.agreements)
    .filter((one) => one.status === 'accepted' && one.legs.some(names))
    .sort((a, b) => a.id.localeCompare(b.id, 'en'))
    .map((one) => agreementEnded(one, { at, why: 'party-gone' }));
  const cleared = state.openObligations.flatMap((id): AgreementEvent[] => {
    const one = state.obligations[id]!;
    return one.debtorId !== partyId
      ? []
      : [
          {
            type: 'ObligationChanged',
            change: 'discharged',
            obligation: { ...one, status: 'discharged', closedAt: at },
            by: 'party-gone',
          },
        ];
  });
  return [...ended, ...cleared, ...sidePassed(state, input, (o) => o.debtorId !== partyId, false)];
}

/** An obligation of somebody who is no more, over for them and owed by or to these from now on. */
function dividedAmong(
  one: Obligation,
  parts: readonly { readonly holder: string; readonly content: ObligationContent }[],
  at: number,
  owes = false,
): AgreementEvent[] {
  return [
    {
      type: 'ObligationChanged',
      change: 'discharged',
      obligation: { ...one, status: 'discharged', closedAt: at },
      by: 'party-gone',
    },
    ...parts.flatMap(({ holder, content }, index): AgreementEvent[] => {
      // What one of them and the other side owed each other ends with it, for their own part.
      if (holder === (owes ? one.creditorId : one.debtorId)) return [];
      if (content.kind === 'money' && content.amountCents <= 0) return [];
      return [
        {
          type: 'ObligationChanged',
          change: 'passed',
          fromId: owes ? one.debtorId : one.creditorId,
          obligation: {
            ...one,
            id: `${one.id}.s${index + 1}`,
            ...(owes ? { debtorId: holder } : { creditorId: holder }),
            content,
            createdAt: at,
          },
        },
      ];
    }),
  ];
}
/** An equal part of a sum in whole cents, the first ones a cent more. */
const evenPart = (cents: number, among: readonly string[], index: number): number =>
  Math.floor(cents / among.length) + (index < cents % among.length ? 1 : 0);

/** One period's obligation id: `<agreementId>.<legIndex + 1>.<period + 1>`. */
export const recurringObligationId = (
  agreementId: string,
  legIndex: number,
  period: number,
): string => `${agreementId}.${legIndex + 1}.${period + 1}`;

/** Each later performance of a leg done several times, and when it is due (the first is 0). */
function* laterPerformances(leg: AgreementLeg) {
  if (!('repeat' in leg) || leg.repeat === undefined) return;
  for (let period = 1; period < leg.repeat.count; period += 1)
    yield { leg, period, dueAt: leg.due! + period * leg.repeat.everyMs };
}

/**
 * The next performance of a repeated payment, delivery or deed, opened once the one before fell due
 * (so the next is always on record before its day). The caller applies these events before settling
 * obligations at the same instant. Each is created once (its id is deterministic).
 */
export function recurringObligationsToCreate(
  state: AgreementsState,
  at: number,
  graceMs: number,
): Obligation[] {
  const out: Obligation[] = [];
  for (const agreement of Object.values(state.agreements).sort((a, b) =>
    a.id.localeCompare(b.id, 'en'),
  )) {
    if (agreement.status !== 'accepted') continue;
    agreement.legs.forEach((leg, index) => {
      for (const next of laterPerformances(leg)) {
        const opensAt = next.dueAt - next.leg.repeat!.everyMs;
        if (opensAt > at) break;
        if (state.obligations[recurringObligationId(agreement.id, index, next.period)]) continue;
        out.push(
          legObligation(agreement.id, next.leg, index, next.dueAt, opensAt, graceMs, next.period),
        );
      }
    });
  }
  return out;
}

/** The next instant another performance opens, or undefined when none does. */
export function recurringNextBoundary(state: AgreementsState, after: number): number | undefined {
  let next: number | undefined;
  for (const agreement of Object.values(state.agreements)) {
    if (agreement.status !== 'accepted') continue;
    agreement.legs.forEach((leg, index) => {
      for (const { leg: again, period, dueAt } of laterPerformances(leg)) {
        if (state.obligations[recurringObligationId(agreement.id, index, period)]) continue;
        const opensAt = dueAt - again.repeat!.everyMs;
        if (opensAt > after && (next === undefined || opensAt < next)) next = opensAt;
        break;
      }
    });
  }
  return next;
}

/**
 * What a time step owes the open obligations: money and goods ones that are due (to settle as
 * agreed, when the debtor can), and those past their grace that are still unmet (to record as
 * defaulted). Deeds are never settled or defaulted by the clock: the creditor confirms them, or a
 * judge finds them broken.
 */
export function obligationsToSettle(
  state: AgreementsState,
  at: number,
): { readonly due: readonly Obligation[]; readonly lapsed: readonly Obligation[] } {
  const due: Obligation[] = [];
  const lapsed: Obligation[] = [];
  for (const id of state.openObligations) {
    const o = state.obligations[id]!;
    if (o.content.kind === 'deed' || o.dueAt > at) continue;
    // Wages a payday was missed for are looked at until they are paid, and then the paydays go on.
    if (o.status !== 'open' && o.content.kind !== 'wages') continue;
    // Nobody hands a deposit back while a judge is still to say whose it is.
    if (o.content.kind === 'money' && o.content.deposit === true && isBeforeAJudge(state, o))
      continue;
    due.push(o);
    if (o.status === 'open' && o.graceUntil <= at) lapsed.push(o);
  }
  return { due, lapsed };
}

export function obligationFulfilled(
  obligation: Obligation,
  at: number,
  by: 'auto' | 'debtor' | 'creditor',
  paidById?: string,
): AgreementEvent {
  return {
    type: 'ObligationChanged',
    change: 'fulfilled',
    obligation: { ...obligation, status: 'fulfilled', closedAt: at },
    by,
    ...(paidById === undefined ? {} : { paidById }),
  };
}

/**
 * An obligation performed: met, and its price paid in the same commit (`paid`) or, when the
 * creditor does not have it, owed from now on as a money debt of its own.
 */
export function obligationPerformed(
  obligation: Obligation,
  at: number,
  by: 'auto' | 'debtor' | 'creditor',
  paid: boolean,
  graceMs: number,
  paidById?: string,
): AgreementEvent[] {
  const met = obligationFulfilled(obligation, at, by, paidById);
  if (paid || obligation.priceCents === undefined) return [met];
  return [
    met,
    {
      type: 'ObligationChanged',
      change: 'created',
      obligation: {
        id: `${obligation.id}.pay`,
        source: obligation.source,
        debtorId: obligation.creditorId,
        creditorId: obligation.debtorId,
        content: { kind: 'money', amountCents: obligation.priceCents },
        dueAt: at,
        graceUntil: at + graceMs,
        status: 'open',
        createdAt: at,
      },
    },
  ];
}

/**
 * Goods their buyer could not pay for stay with the seller, who does not owe them any more, but for
 * what the buyer had paid of their price.
 */
export function deliveryUnpaid(
  obligation: Obligation,
  at: number,
  graceMs: number,
): AgreementEvent[] {
  return [
    {
      type: 'ObligationChanged',
      change: 'discharged',
      obligation: { ...obligation, status: 'discharged', closedAt: at },
      by: 'unpaid',
    },
    ...advanceBack(obligation, at, graceMs),
  ];
}

export function obligationDefaulted(obligation: Obligation, at: number): AgreementEvent {
  return {
    type: 'ObligationChanged',
    change: 'defaulted',
    obligation: { ...obligation, status: 'defaulted', defaultedAt: at },
  };
}

/**
 * A wages obligation settled on its payday: the next payday within the term (`settled`, the same
 * claim due again), or met for good when the term is over.
 */
export function wagesSettled(obligation: Obligation, at: number, graceMs: number): AgreementEvent {
  const c = obligation.content;
  if (c.kind !== 'wages') throw new Error('obligation:not-wages');
  if (Math.max(obligation.dueAt, at) >= c.until) return obligationFulfilled(obligation, at, 'auto');
  // Paid late, the paydays that went by meanwhile were settled with it.
  const passed = Math.floor((at - obligation.dueAt) / c.everyMs) + 1;
  const dueAt = Math.min(obligation.dueAt + passed * c.everyMs, c.until);
  return {
    type: 'ObligationChanged',
    change: 'settled',
    obligation: { ...obligation, status: 'open', dueAt, graceUntil: dueAt + graceMs },
    by: 'auto',
  };
}

/**
 * Whether the debtor may meet an obligation now (money or goods; late after a default is still
 * meeting it). The caller moves what it takes and records it (`obligationPerformed`).
 */
export function debtorSettles(input: {
  readonly state: AgreementsState;
  readonly obligationId: string;
  readonly actorId: string;
  readonly at: number;
}): Decision<{ readonly obligation: Obligation }> {
  const o = input.state.obligations[input.obligationId];
  if (o === undefined) return refuse(refusal('obligation:unknown'));
  if (o.debtorId !== input.actorId) return refuse(refusal('obligation:not-your-debt'));
  if (o.status !== 'open' && o.status !== 'defaulted')
    return refuse(refusal('obligation:already-closed'));
  if (o.content.kind === 'deed')
    return refuse(refusal('obligation:a-deed-is-confirmed-by-the-creditor'));
  return { ok: true, events: [], obligation: o };
}

type CreditorAct =
  | { readonly kind: 'confirm' }
  | { readonly kind: 'forgive' }
  | { readonly kind: 'extend'; readonly dueAt: number }
  | { readonly kind: 'assign'; readonly toId: string };

/**
 * Money paid towards one thing that was agreed, before the town takes it: some of a debt, or the
 * price of goods or work still to come, or some of that. The caller moves it. All that is left of a
 * debt is its settlement (`debtorSettles`).
 */
export function paidTowards(input: {
  readonly state: AgreementsState;
  readonly obligationId: string;
  readonly actorId: string;
  readonly cents: number;
}): Decision<{ readonly pays: { readonly from: string; readonly to: string } }> {
  const { state, obligationId: id, actorId, cents } = input;
  const one = state.obligations[id];
  if (one === undefined) return refuse(refusal('obligation:unknown'));
  const money = moneyOwed(one);
  if (money?.from !== actorId) return refuse(refusal('obligation:not-your-debt'));
  const isDebt = one.content.kind === 'money';
  if (one.status !== 'open' && !(isDebt && one.status === 'defaulted'))
    return refuse(refusal('obligation:already-closed'));
  if (!(Number.isSafeInteger(cents) && cents > 0) || cents > money.cents)
    return refuse(refusal('obligation:part-too-large', { id, leftCents: money.cents }));
  // A certificate pays by the unit, out of what was put by for it.
  if (isDebt && (cents === money.cents || one.source.kind === 'certificate'))
    return refuse(refusal('obligation:paid-whole-only', { id, leftCents: money.cents }));
  return {
    ok: true,
    pays: { from: money.from, to: money.to },
    events: [
      {
        type: 'ObligationChanged',
        change: isDebt ? 'reduced' : 'prepaid',
        obligation: withPart(one, cents),
      },
    ],
  };
}

/** What only the creditor may do: confirm a deed done, forgive, extend, assign the claim. */
export function creditorActs(input: {
  readonly state: AgreementsState;
  readonly rules: AgreementRules;
  readonly obligationId: string;
  readonly actorId: string;
  readonly at: number;
  readonly act: CreditorAct;
}): Decision {
  const o = input.state.obligations[input.obligationId];
  if (o === undefined) return refuse(refusal('obligation:unknown'));
  const act = input.act;
  // Whoever did the work may let its price go once its time is over; nobody else gives it up.
  const givesUpPay =
    act.kind === 'forgive' &&
    o.debtorId === input.actorId &&
    o.priceCents !== undefined &&
    o.content.kind === 'deed' &&
    o.dueAt <= input.at;
  if (o.creditorId !== input.actorId && !givesUpPay)
    return refuse(
      act.kind === 'confirm' && o.debtorId === input.actorId && o.content.kind === 'deed'
        ? refusal('obligation:a-deed-is-confirmed-by-the-creditor')
        : refusal('obligation:not-your-claim'),
    );
  if (o.status !== 'open' && o.status !== 'defaulted')
    return refuse(refusal('obligation:already-closed'));
  // The caller pays the price of what was confirmed and records it (`obligationPerformed`).
  if (act.kind === 'confirm')
    return o.content.kind === 'deed'
      ? { ok: true, events: [] }
      : refuse(refusal('obligation:money-and-goods-are-settled-not-confirmed'));
  // Letting the other side off, or passing the claim on, must not take away what they are to be paid.
  if (o.priceCents !== undefined && !givesUpPay) {
    if (act.kind === 'assign') return refuse(refusal('obligation:paid-work-stays-between-you'));
    if (act.kind === 'forgive' && o.status !== 'defaulted')
      return refuse(refusal('obligation:its-price-is-theirs'));
  }
  if (act.kind === 'forgive')
    return {
      ok: true,
      events: [
        {
          type: 'ObligationChanged',
          change: 'forgiven',
          obligation: { ...o, status: 'forgiven', closedAt: input.at },
        },
      ],
    };
  if (act.kind === 'extend') {
    if (!Number.isSafeInteger(act.dueAt) || act.dueAt <= Math.max(input.at, o.dueAt))
      return refuse(refusal('obligation:extension-must-be-later'));
    return {
      ok: true,
      events: [
        {
          type: 'ObligationChanged',
          change: 'extended',
          // An extension reopens a defaulted debt; the default it had stays recorded.
          obligation: {
            ...o,
            status: 'open',
            dueAt: act.dueAt,
            graceUntil: act.dueAt + input.rules.graceMs,
          },
        },
      ],
    };
  }
  if (act.toId === o.creditorId || act.toId === o.debtorId)
    return refuse(refusal('obligation:assign-to-a-third-party'));
  const events: AgreementEvent[] = [
    {
      type: 'ObligationChanged',
      change: 'assigned',
      obligation: {
        ...o,
        creditorId: act.toId,
        assignedFrom: [...(o.assignedFrom ?? []), o.creditorId],
      },
    },
  ];
  // A security right follows the claim it secures (when it secures only claims now held by the
  // new creditor).
  const r = securityFor(input.state, o.id);
  if (
    r !== undefined &&
    r.secures.every(
      (id) =>
        id === o.id ||
        closed(input.state.obligations[id]) ||
        input.state.obligations[id]?.creditorId === act.toId,
    )
  )
    events.push({
      type: 'SecurityChanged',
      change: 'assigned',
      security: { ...r, holderId: act.toId },
    });
  return { ok: true, events };
}

/** The two parties of a subject, filer first, or a refusal. */
function subjectParties(
  state: AgreementsState,
  subject: CaseSubject,
  filerId: string,
): { readonly respondentId: string; readonly arbitratorId?: string } | string {
  if (subject.kind === 'wrong') {
    if (subject.respondentId === filerId) return refusal('case:against-yourself');
    if (
      subject.refs.length === 0 ||
      subject.refs.length > 20 ||
      !subject.refs.every((r) => isText(r, 200))
    )
      return 'case:wrong-needs-refs';
    return { respondentId: subject.respondentId };
  }
  if (subject.kind === 'agreement') {
    const a = state.agreements[subject.id];
    if (a === undefined) return refusal('case:unknown-agreement');
    const parties = agreementParties(a);
    if (!parties.includes(filerId)) return refusal('case:not-a-party');
    // A dispute may be over what is in force, over what was, or over an offer the other did not sign.
    if (a.status !== 'accepted' && a.status !== 'ended' && !courtMaySign(a, filerId))
      return refusal('case:nothing-to-judge');
    // Between several, a claim is against whoever owes one payment, not against everybody.
    if (parties.length > 2) return refusal('case:name-one-payment');
    return {
      respondentId: parties.find((id) => id !== filerId)!,
      ...(a.arbitratorId === undefined ? {} : { arbitratorId: a.arbitratorId }),
    };
  }
  const o = state.obligations[subject.id];
  if (o === undefined) return refusal('case:unknown-obligation');
  if (filerId !== o.creditorId && filerId !== o.debtorId) return refusal('case:not-a-party');
  const arbitratorId =
    o.source.kind === 'agreement' ? state.agreements[o.source.id]?.arbitratorId : undefined;
  return {
    respondentId: filerId === o.creditorId ? o.debtorId : o.creditorId,
    ...(arbitratorId === undefined ? {} : { arbitratorId }),
  };
}

/** What an institution does that a court may order done: a place let, a title passed. */
const COURT_SIGNS = ['place.rent', 'property.sell'];

/**
 * Whether a court may sign an offer for the one it was made to: theirs who sue, unanswered, refused
 * or lapsed, over money, goods, a place or a title. Nobody is made to work, marry or hold a firm.
 */
export const courtMaySign = (offer: Agreement, filerId: string): boolean =>
  offer.proposerId === filerId &&
  offer.counterpartyIds.length === 1 &&
  ['open', 'declined', 'expired'].includes(offer.status) &&
  offer.legs.length > 0 &&
  offer.legs.every(
    (leg) =>
      leg.kind === 'pay' ||
      leg.kind === 'deliver' ||
      (leg.kind === 'act' && COURT_SIGNS.includes(leg.operation)),
  );

/** The judge a case would go to, or why it cannot be filed. */
export function caseJudge(input: {
  readonly state: AgreementsState;
  readonly subject: CaseSubject;
  readonly filerId: string;
  /** The judge in office now, if the town has one. */
  readonly courtJudgeId?: string;
  /** Whether the town has a court (a judge's seat, held or vacant). */
  readonly court?: boolean;
}):
  | {
      readonly respondentId: string;
      readonly judgeId?: string;
      readonly judgeKind: 'arbitrator' | 'court';
    }
  | string {
  const parties = subjectParties(input.state, input.subject, input.filerId);
  if (typeof parties === 'string') return parties;
  const isParty = (id: string) => id === input.filerId || id === parties.respondentId;
  if (parties.arbitratorId !== undefined) {
    if (isParty(parties.arbitratorId)) return 'case:judge-is-a-party';
    return {
      respondentId: parties.respondentId,
      judgeId: parties.arbitratorId,
      judgeKind: 'arbitrator',
    };
  }
  // The court hears it: now if its judge sits and is not a party, else when the seat is filled.
  if (input.court !== true && input.courtJudgeId === undefined) return 'case:no-judge';
  const judgeId =
    input.courtJudgeId === undefined || isParty(input.courtJudgeId)
      ? undefined
      : input.courtJudgeId;
  return {
    respondentId: parties.respondentId,
    ...(judgeId === undefined ? {} : { judgeId }),
    judgeKind: 'court',
  };
}

/** Who may rule a case now: its arbitrator, or for a court case the judge sitting now. */
export function caseJudgeNow(c: Case, courtJudgeId: string | undefined): string | undefined {
  if (c.judgeKind === 'arbitrator') return c.judgeId;
  return courtJudgeId === undefined || courtJudgeId === c.filerId || courtJudgeId === c.respondentId
    ? c.actingJudgeId
    : courtJudgeId;
}

/** Somebody else is named to hear a court case whose judge is a party to it. */
export function referCase(c: Case, actingJudgeId: string): AgreementEvent {
  return { type: 'CaseChanged', change: 'referred', case: { ...c, actingJudgeId } };
}

/** Whether an obligation is what somebody is to be paid for their work. */
function paysForWork(state: AgreementsState, id: string, workerId: string): boolean {
  const o = state.obligations[id];
  if (o === undefined) return false;
  if (o.content.kind === 'wages' || o.source.kind === 'wage') return o.creditorId === workerId;
  if (o.content.kind === 'deed') return o.priceCents !== undefined && o.debtorId === workerId;
  // The pay for a deed confirmed when its payer was short of money (`obligationPerformed`).
  const done = id.endsWith('.pay') ? state.obligations[id.slice(0, -'.pay'.length)] : undefined;
  return done?.content.kind === 'deed' && o.creditorId === workerId;
}

/**
 * What a dispute that names an agreement or an obligation is about: an agreement of which one paid
 * performance is unfinished is that one.
 */
export function disputedSubject(state: AgreementsState, id: string): CaseSubject {
  if (state.obligations[id] !== undefined) return { kind: 'obligation', id };
  const subject: CaseSubject = { kind: 'agreement', id };
  const unfinished = Object.values(state.obligations).filter(
    (o) => o.source.kind === 'agreement' && o.source.id === subject.id && !closed(o),
  );
  return unfinished.length === 1 && unfinished[0]!.priceCents !== undefined
    ? { kind: 'obligation', id: unfinished[0]!.id }
    : subject;
}

export function fileCase(input: {
  readonly state: AgreementsState;
  readonly id: string;
  readonly at: number;
  readonly filerId: string;
  readonly subject: CaseSubject;
  readonly claim: string;
  readonly courtJudgeId?: string;
  readonly court?: boolean;
  /** The town's filing fee; absent or 0: none. */
  readonly feeCents?: number;
  /** The fee is not asked in advance: the town's own claim, or wages the caller knows are unpaid. */
  readonly feeLater?: boolean;
  /** How long the respondent has to answer. */
  readonly answerMs: number;
}): Decision<{ readonly case: Case }> {
  const { state } = input;
  if (state.cases[input.id] !== undefined) return refuse('case:id-taken');
  if (!isText(input.claim, MAX_AGREEMENT_TEXT)) return refuse('case:claim');
  const judge = caseJudge(input);
  if (typeof judge === 'string') return refuse(judge);
  const key = subjectKey(input.subject);
  if (state.openCases.some((id) => subjectKey(state.cases[id]!.subject) === key))
    return refuse(refusal('case:already-open-on-this-subject'));
  const { subject, filerId, feeCents = 0 } = input;
  const debt = subject.kind === 'obligation' ? state.obligations[subject.id] : undefined;
  if (debt !== undefined && filerId === debt.creditorId && notDueYet(debt, input.at))
    return refuse(refusal('case:not-due-yet', { id: debt.id, dueAt: debt.dueAt }));
  const cited =
    subject.kind === 'wrong' ? subject.refs : subject.kind === 'obligation' ? [subject.id] : [];
  const later = input.feeLater === true || cited.some((id) => paysForWork(state, id, filerId));
  const filed: Case = {
    ...(feeCents > 0 ? { fee: { amountCents: feeCents, paidByFiler: !later } } : {}),
    id: input.id,
    filerId: input.filerId,
    respondentId: judge.respondentId,
    subject: input.subject,
    claim: input.claim,
    ...(judge.judgeId === undefined ? {} : { judgeId: judge.judgeId }),
    judgeKind: judge.judgeKind,
    status: 'open',
    filedAt: input.at,
    answerBy: input.at + input.answerMs,
  };
  return { ok: true, events: [{ type: 'CaseChanged', change: 'filed', case: filed }], case: filed };
}

/** A debt in money or goods nobody has to pay yet. */
const notDueYet = ({ status, content, dueAt }: Obligation, at: number): boolean =>
  status === 'open' && (content.kind === 'money' || content.kind === 'goods') && dueAt > at;

/** Whether both sides were heard, or could have been: then it may be ruled. */
export const isHeard = (c: Case, at: number): boolean =>
  c.answer !== undefined || c.unanswered === true || at >= c.answerBy;

/** The cases whose respondent let the time to answer go by, as that fact; their judge is told. */
export const casesUnanswered = (state: AgreementsState, at: number): AgreementEvent[] =>
  state.openCases.flatMap((id): AgreementEvent[] => {
    const c = state.cases[id]!;
    return c.answer === undefined && c.unanswered !== true && at >= c.answerBy
      ? [{ type: 'CaseChanged', change: 'unanswered', case: { ...c, unanswered: true } }]
      : [];
  });

export function answerCase(input: {
  readonly state: AgreementsState;
  readonly caseId: string;
  readonly actorId: string;
  readonly answer: string;
}): Decision {
  const c = input.state.cases[input.caseId];
  if (c === undefined) return refuse(refusal('case:unknown'));
  if (c.respondentId !== input.actorId) return refuse(refusal('case:not-the-respondent'));
  if (c.status !== 'open') return refuse(refusal('case:already-closed'));
  if (!isText(input.answer, MAX_AGREEMENT_TEXT)) return refuse('case:answer');
  return {
    ok: true,
    events: [{ type: 'CaseChanged', change: 'answered', case: { ...c, answer: input.answer } }],
  };
}

export function withdrawCase(input: {
  readonly state: AgreementsState;
  readonly caseId: string;
  readonly actorId: string;
  readonly at: number;
}): Decision {
  const c = input.state.cases[input.caseId];
  if (c === undefined) return refuse(refusal('case:unknown'));
  if (c.filerId !== input.actorId) return refuse(refusal('case:not-the-filer'));
  if (c.status !== 'open') return refuse(refusal('case:already-closed'));
  return {
    ok: true,
    events: [{ type: 'CaseChanged', change: 'withdrawn', case: { ...c, status: 'withdrawn' } }],
  };
}

/** One open case per subject: an agreement, an obligation, or a wrong's parties and refs. */
export function subjectKey(subject: CaseSubject): string {
  return subject.kind === 'wrong'
    ? `wrong:${subject.respondentId}:${subject.refs.join(',')}`
    : `${subject.kind}:${subject.id}`;
}

/** The obligations a ruling may discharge: the subject obligation, or the subject agreement's. */
function dischargeable(state: AgreementsState, subject: CaseSubject): ReadonlySet<string> {
  if (subject.kind === 'wrong') return new Set();
  if (subject.kind === 'obligation') return new Set([subject.id]);
  return new Set(
    Object.values(state.obligations)
      .filter((o) => o.source.kind === 'agreement' && o.source.id === subject.id)
      .map((o) => o.id),
  );
}

const LOAN_REF = 'loan:';
export const loanRef = (loanId: string): string => `${LOAN_REF}${loanId}`;

/** The loans the town's bank is suing over in this case, if it is one of its own. */
export const bankLoansOf = (c: Case, townId: string | undefined): readonly string[] =>
  c.subject.kind !== 'wrong' || c.filerId !== townId
    ? []
    : c.subject.refs.flatMap((ref) =>
        ref.startsWith(LOAN_REF) ? [ref.slice(LOAN_REF.length)] : [],
      );

/**
 * The agreement a case is about, which a ruling may end as a whole. A job ends as jobs do (`leave`,
 * `layoff`), not here.
 */
function endable(state: AgreementsState, subject: CaseSubject): Agreement | undefined {
  if (subject.kind === 'wrong') return undefined;
  const source = state.obligations[subject.id]?.source;
  const id =
    subject.kind === 'agreement'
      ? subject.id
      : source?.kind === 'agreement'
        ? source.id
        : undefined;
  const agreement = id === undefined ? undefined : state.agreements[id];
  return agreement?.status === 'accepted' && !agreement.legs.some((leg) => leg.kind === 'employ')
    ? agreement
    : undefined;
}

/** The side a ruling goes against: the one ordered to pay, else the one whose claim fell. */
function losesCase(
  c: Case,
  remedies: readonly CaseRemedy[],
  state: AgreementsState,
  parted: readonly string[],
): string {
  const pays = remedies.flatMap((r) =>
    r.kind === 'transfer' || r.kind === 'fine'
      ? [r.from]
      : r.kind === 'judgment-obligation'
        ? [r.debtorId]
        : [],
  );
  if (pays.length > 0) return pays.includes(c.respondentId) ? c.respondentId : c.filerId;
  // Paid once it was sued for: the suit was not for nothing.
  const debt = c.subject.kind === 'obligation' ? state.obligations[c.subject.id] : undefined;
  if (debt?.status === 'fulfilled' && debt.creditorId === c.filerId && debt.closedAt! >= c.filedAt)
    return c.respondentId;
  // Nobody pays: the filer got the pledged house, what they asked to be done or signed, was let off
  // what they owed, or was let out of the agreement or of what else bound them; else nothing.
  const won =
    parted.length > 0 ||
    remedies.some(
      (r) =>
        r.kind === 'foreclose' ||
        r.kind === 'sign' ||
        (r.kind === 'order' && r.from === c.respondentId) ||
        (r.kind === 'discharge' &&
          (state.agreements[r.obligationId] !== undefined ||
            state.obligations[r.obligationId]?.debtorId === c.filerId)),
    );
  return won ? c.respondentId : c.filerId;
}

/**
 * A ruling: the judge's words and remedies from the closed list. Money remedies are returned for
 * the caller to carry out up to what the payer holds (`available`); whatever a transfer cannot
 * cover becomes a judgment obligation due at once, so a ruling never creates money and never
 * leaves a debt unrecorded. A fine is carried out up to what the payer holds, the rest lapses.
 */
export function ruleCase(input: {
  readonly state: AgreementsState;
  readonly rules: AgreementRules;
  readonly caseId: string;
  readonly actorId: string;
  readonly text: string;
  readonly remedies: readonly CaseRemedy[];
  readonly at: number;
  /** Cents a party holds now, for carrying out money remedies. */
  readonly available: (partyId: string) => number;
  /** The party the town's treasury is (fines and fees go to it); absent: the town has none. */
  readonly treasuryId?: string;
  /** The town's judge sitting now (a court case is ruled by whoever holds the seat). */
  readonly courtJudgeId?: string;
  /** What binds the two sides besides agreements, by its ID: they are a couple, or hold a firm. */
  readonly bonds?: readonly string[];
}): Decision<{
  readonly transfers: readonly {
    readonly from: string;
    /** A party, or absent: the public treasury (a fine). */
    readonly to?: string;
    readonly amountCents: number;
  }[];
  /** The agreements that are over by this ruling: what they gave the use of goes back. */
  readonly ended: readonly string[];
  /** Those of `bonds` the filer is out of by this ruling, for the caller to carry out. */
  readonly parted: readonly string[];
  /** The offer that is signed by this ruling, for the caller to carry out. */
  readonly signed?: string;
  /** Who bears the filing fee, when it is still to be paid (to the filer, or to the treasury). */
  readonly fee?: { readonly from: string; readonly to: string; readonly amountCents: number };
}> {
  const c = input.state.cases[input.caseId];
  if (c === undefined) return refuse(refusal('case:unknown'));
  if (caseJudgeNow(c, input.courtJudgeId) !== input.actorId)
    return refuse(refusal('case:not-the-judge'));
  if (c.status !== 'open') return refuse(refusal('case:already-closed'));
  if (!isText(input.text, MAX_AGREEMENT_TEXT)) return refuse('case:ruling-text');
  if (input.remedies.length === 0 || input.remedies.length > 6)
    return refuse(refusal('case:remedies'));
  if (!isHeard(c, input.at) && input.remedies.some((r) => r.kind !== 'dismiss'))
    return refuse(refusal('case:answer-first', { answerBy: c.answerBy }));
  const debt = c.subject.kind === 'obligation' ? input.state.obligations[c.subject.id] : undefined;
  if (
    debt !== undefined &&
    notDueYet(debt, input.at) &&
    input.remedies.some(
      (r) =>
        (r.kind === 'transfer' && r.from === debt.debtorId) ||
        (r.kind === 'judgment-obligation' && r.debtorId === debt.debtorId && r.dueAt < debt.dueAt),
    )
  )
    return refuse(refusal('case:not-due-yet', { id: debt.id, dueAt: debt.dueAt }));
  // Paid while the case waited: ordered again, it would be paid twice.
  if (
    debt?.content.kind === 'money' &&
    debt.status === 'fulfilled' &&
    input.remedies.some(
      (r) =>
        (r.kind === 'transfer' && r.from === debt.debtorId) ||
        (r.kind === 'judgment-obligation' && r.debtorId === debt.debtorId),
    )
  )
    return refuse(refusal('case:paid-since', { id: debt.id }));
  const parties = new Set([c.filerId, c.respondentId]);
  const allowed = new Set(input.rules.remedies);
  const canDischarge = dischargeable(input.state, c.subject);
  const events: AgreementEvent[] = [];
  const transfers: { from: string; to?: string; amountCents: number }[] = [];
  const over = endable(input.state, c.subject);
  const ended: string[] = [];
  const parted: string[] = [];
  let signed: string | undefined;
  const loans = bankLoansOf(c, input.treasuryId);
  const held = new Map<string, number>();
  const take = (party: string, amount: number) => {
    const left = held.get(party) ?? Math.max(0, Math.floor(input.available(party)));
    const paid = Math.min(left, amount);
    held.set(party, left - paid);
    return paid;
  };
  let judgment = 0;
  const owed = (debtorId: string, creditorId: string, content: ObligationContent, dueAt: number) =>
    events.push({
      type: 'ObligationChanged',
      change: 'created',
      obligation: {
        id: `${c.id}.${++judgment}`,
        source: { kind: 'case', id: c.id },
        debtorId,
        creditorId,
        content,
        dueAt,
        graceUntil: dueAt + input.rules.graceMs,
        status: 'open',
        createdAt: input.at,
      },
    });
  const judgmentDebt = (debtorId: string, creditorId: string, amountCents: number, dueAt: number) =>
    owed(debtorId, creditorId, { kind: 'money', amountCents }, dueAt);
  if (input.remedies.some((r) => r.kind === 'dismiss') && input.remedies.length > 1)
    return refuse(refusal('case:dismiss-stands-alone'));
  for (const remedy of input.remedies) {
    if (!allowed.has(remedy.kind)) return refuse(refusal('case:remedy-not-allowed'));
    // The loan stands on the bank's books and the house stands for it: a sum ordered beside them
    // would be owed twice.
    if ((remedy.kind === 'foreclose') !== loans.length > 0 && remedy.kind !== 'dismiss')
      return refuse(refusal('case:foreclose-is-for-bank-loans'));
    if (remedy.kind === 'transfer') {
      if (!parties.has(remedy.from) || !parties.has(remedy.to) || remedy.from === remedy.to)
        return refuse(refusal('case:transfer-parties'));
      if (!cents(remedy.amountCents)) return refuse(refusal('case:amount'));
      const paid = take(remedy.from, remedy.amountCents);
      if (paid > 0) transfers.push({ from: remedy.from, to: remedy.to, amountCents: paid });
      if (paid < remedy.amountCents)
        judgmentDebt(remedy.from, remedy.to, remedy.amountCents - paid, input.at);
    } else if (remedy.kind === 'fine') {
      if (input.treasuryId === undefined) return refuse('case:no-treasury-for-a-fine');
      if (!parties.has(remedy.from)) return refuse(refusal('case:fine-party'));
      if (!cents(remedy.amountCents)) return refuse(refusal('case:amount'));
      const paid = take(remedy.from, remedy.amountCents);
      if (paid > 0) transfers.push({ from: remedy.from, amountCents: paid });
    } else if (remedy.kind === 'judgment-obligation') {
      if (
        !parties.has(remedy.debtorId) ||
        !parties.has(remedy.creditorId) ||
        remedy.debtorId === remedy.creditorId
      )
        return refuse(refusal('case:judgment-parties'));
      if (!cents(remedy.amountCents)) return refuse(refusal('case:amount'));
      if (!Number.isSafeInteger(remedy.dueAt) || remedy.dueAt < input.at)
        return refuse(refusal('case:judgment-due'));
      judgmentDebt(remedy.debtorId, remedy.creditorId, remedy.amountCents, remedy.dueAt);
    } else if (remedy.kind === 'order') {
      if (!parties.has(remedy.from) || !parties.has(remedy.to) || remedy.from === remedy.to)
        return refuse(refusal('case:judgment-parties'));
      if (!isText(remedy.text, 400)) return refuse(refusal('case:order-text'));
      if (!Number.isSafeInteger(remedy.dueAt) || remedy.dueAt < input.at)
        return refuse(refusal('case:judgment-due'));
      owed(remedy.from, remedy.to, { kind: 'deed', text: remedy.text }, remedy.dueAt);
    } else if (remedy.kind === 'sign') {
      const offer =
        c.subject.kind === 'agreement' ? input.state.agreements[c.subject.id] : undefined;
      if (offer === undefined || !courtMaySign(offer, c.filerId))
        return refuse(refusal('case:no-offer-to-sign'));
      signed = offer.id;
    } else if (remedy.kind === 'foreclose') {
      // Its sale is read from the ruling, and carried out when somebody buys.
      if (!cents(remedy.worthCents)) return refuse(refusal('case:amount'));
    } else if (
      remedy.kind === 'discharge' &&
      over !== undefined &&
      remedy.obligationId === over.id
    ) {
      if (ended.includes(over.id)) continue;
      ended.push(over.id);
      // What the same ruling says of a single obligation of it goes for that one.
      const named = new Set(
        input.remedies.flatMap((r) => (r.kind === 'discharge' ? [r.obligationId] : [])),
      );
      events.push(
        ...endedEarly(input.state, {
          agreementId: over.id,
          at: input.at,
          by: 'judge',
          graceMs: input.rules.graceMs,
        }).filter((e) => e.type !== 'ObligationChanged' || !named.has(e.obligation.id)),
      );
    } else if (remedy.kind === 'discharge' && input.bonds?.includes(remedy.obligationId) === true) {
      if (!parted.includes(remedy.obligationId)) parted.push(remedy.obligationId);
    } else if (remedy.kind === 'discharge') {
      const o = input.state.obligations[remedy.obligationId];
      if (o === undefined || !canDischarge.has(o.id))
        return refuse(refusal('case:discharge-subject'));
      if (o.status !== 'open' && o.status !== 'defaulted')
        return refuse(refusal('case:discharge-already-closed'));
      events.push({
        type: 'ObligationChanged',
        change: 'discharged',
        obligation: { ...o, status: 'discharged', closedAt: input.at },
        by: 'judge',
      });
    }
  }
  // The loser bears the filing fee: to the filer who advanced it, else to the treasury.
  const loser = losesCase(c, input.remedies, input.state, parted);
  const feeTo = c.fee?.paidByFiler === true ? c.filerId : input.treasuryId;
  const fee =
    c.fee === undefined || feeTo === undefined || feeTo === loser
      ? undefined
      : { from: loser, to: feeTo, amountCents: c.fee.amountCents };
  if (fee !== undefined) {
    const paid = take(fee.from, fee.amountCents);
    if (paid > 0)
      transfers.push({
        from: fee.from,
        ...(fee.to === input.treasuryId ? {} : { to: fee.to }),
        amountCents: paid,
      });
    // Nothing is seized for a fee: what is missing falls due after a while.
    if (paid < fee.amountCents)
      judgmentDebt(fee.from, fee.to, fee.amountCents - paid, input.at + input.rules.graceMs);
  }
  // The ruling takes the place of what it was about, so that it is not paid a second time: a paid
  // performance whatever was ruled, a debt once its debtor was ordered to pay.
  const about = c.subject.kind === 'obligation' ? input.state.obligations[c.subject.id] : undefined;
  if (
    about !== undefined &&
    !closed(about) &&
    about.content.kind !== 'wages' &&
    !events.some((e) => e.type === 'ObligationChanged' && e.obligation.id === about.id) &&
    (about.priceCents !== undefined ||
      (about.content.kind !== 'money' && about.paidCents !== undefined) ||
      input.remedies.some(
        (r) =>
          (r.kind === 'transfer' && r.from === about.debtorId) ||
          (r.kind === 'judgment-obligation' && r.debtorId === about.debtorId),
      ))
  )
    events.push({
      type: 'ObligationChanged',
      change: 'discharged',
      obligation: { ...about, status: 'discharged', closedAt: input.at },
      by: 'judge',
    });
  const ruled: Case = {
    ...c,
    // A court case records the judge who ruled it (the seat's holder then).
    judgeId: input.actorId,
    status: 'ruled',
    ruling: { text: input.text, remedies: input.remedies, at: input.at },
  };
  return {
    ok: true,
    events: [{ type: 'CaseChanged', change: 'ruled', case: ruled }, ...events],
    transfers,
    ended,
    parted,
    ...(signed === undefined ? {} : { signed }),
    ...(fee === undefined ? {} : { fee }),
  };
}

/** The offer a ruling signs, as it stood when it was made: still there to be signed, now. */
export const offerRevived = (state: AgreementsState, offerId: string, at: number): Agreement => {
  const { decidedAt, declinedBy, ...offer } = state.agreements[offerId]!;
  void decidedAt;
  void declinedBy;
  return { ...offer, status: 'open', expiresAt: at + 1 };
};

const closed = (o: Obligation | undefined) =>
  o === undefined || (o.status !== 'open' && o.status !== 'defaulted');

/**
 * Security rights whose secured obligations have all closed (met, forgiven or discharged), as their
 * release events. The caller appends them to the commit that closed the last one; `state` is the
 * state after that commit's other events.
 */
export function securitiesToRelease(state: AgreementsState, at: number): AgreementEvent[] {
  return (state.openSecurities ?? []).flatMap((id) => {
    const r = state.securities![id]!;
    return r.secures.every((o) => closed(state.obligations[o]))
      ? [
          {
            type: 'SecurityChanged' as const,
            change: 'released' as const,
            security: { ...r, status: 'released' as const, closedAt: at },
          },
        ]
      : [];
  });
}

/** The active security right that secures an obligation, if any. */
export function securityFor(
  state: AgreementsState,
  obligationId: string,
): SecurityRight | undefined {
  for (const id of state.openSecurities ?? []) {
    const r = state.securities![id]!;
    if (r.secures.includes(obligationId)) return r;
  }
  return undefined;
}

/**
 * The holder enforces a security right after a default on an obligation it secures: the right is
 * enforced (the caller moves the asset to the holder in the same commit) and every still-open
 * obligation it secures is discharged, satisfied by the asset as the agreement said.
 */
export function enforceSecurity(input: {
  readonly state: AgreementsState;
  readonly obligationId: string;
  readonly actorId: string;
  readonly at: number;
}): Decision<{ readonly security: SecurityRight }> {
  const o = input.state.obligations[input.obligationId];
  if (o === undefined) return refuse(refusal('obligation:unknown'));
  const r = securityFor(input.state, o.id);
  if (r === undefined) return refuse(refusal('security:none-on-this-obligation'));
  if (r.holderId !== input.actorId) return refuse(refusal('security:not-the-holder'));
  if (o.status !== 'defaulted') return refuse(refusal('security:no-default-fact'));
  const enforced: SecurityRight = { ...r, status: 'enforced', closedAt: input.at };
  const events: AgreementEvent[] = [
    { type: 'SecurityChanged', change: 'enforced', security: enforced },
  ];
  for (const id of r.secures) {
    const secured = input.state.obligations[id];
    if (closed(secured)) continue;
    events.push({
      type: 'ObligationChanged',
      change: 'discharged',
      obligation: { ...secured!, status: 'discharged', closedAt: input.at },
      by: 'security',
    });
  }
  return { ok: true, events, security: enforced };
}

/**
 * A firm is liquidated: its remaining money and non-money obligations end — `fulfilled` for those
 * the estate paid in full, `discharged` by the liquidation for what the waterfall left unpaid.
 * What others owed the firm passes to `headId` (self-owed parts end), agreements with it end,
 * securities on it are released and open cases pass to `headId`. Nothing is moved to holders as
 * personal debt: limited recourse ends at the liquidation distribution.
 */
export function liquidateFirmAgreements(
  state: AgreementsState,
  input: {
    readonly partyId: string;
    readonly headId: string;
    readonly at: number;
    readonly fulfilledObligationIds: ReadonlySet<string>;
  },
): AgreementEvent[] {
  const { partyId, headId, at, fulfilledObligationIds } = input;
  const events: AgreementEvent[] = [];
  for (const id of [...state.openObligations].sort((a, b) => a.localeCompare(b, 'en'))) {
    const o = state.obligations[id]!;
    if (o.debtorId !== partyId && o.creditorId !== partyId) continue;
    if (o.debtorId === partyId) {
      events.push(
        fulfilledObligationIds.has(o.id)
          ? obligationFulfilled(o, at, 'auto')
          : {
              type: 'ObligationChanged',
              change: 'discharged',
              obligation: { ...o, status: 'discharged', closedAt: at },
              by: 'liquidation',
            },
      );
      continue;
    }
    if (o.debtorId === headId) {
      events.push({
        type: 'ObligationChanged',
        change: 'discharged',
        obligation: { ...o, status: 'discharged', closedAt: at },
        by: 'liquidation',
      });
    } else {
      events.push({
        type: 'ObligationChanged',
        change: 'passed',
        fromId: partyId,
        obligation: { ...o, creditorId: headId },
      });
    }
  }
  const firmDebtIds = new Set(
    Object.values(state.obligations)
      .filter((o) => o.debtorId === partyId)
      .map((o) => o.id),
  );
  for (const id of [...(state.openSecurities ?? [])].sort((a, b) => a.localeCompare(b, 'en'))) {
    const r = state.securities![id]!;
    if (
      r.grantorId !== partyId &&
      r.holderId !== partyId &&
      !r.secures.some((one) => firmDebtIds.has(one))
    )
      continue;
    events.push({
      type: 'SecurityChanged',
      change: 'released',
      security: { ...r, status: 'released', closedAt: at },
    });
  }
  const agreements = Object.values(state.agreements)
    .filter(
      (one) =>
        (one.status === 'open' || one.status === 'accepted') &&
        (agreementParties(one).includes(partyId) ||
          one.legs.some(
            (leg) => 'from' in leg && 'to' in leg && (leg.from === partyId || leg.to === partyId),
          )),
    )
    .sort((a, b) => a.id.localeCompare(b.id, 'en'));
  for (const one of agreements) {
    if (one.status !== 'open') {
      events.push(agreementEnded(one, { at, why: 'firm-closed' }));
    } else {
      const lapsed: Agreement = { ...one, status: 'expired', decidedAt: at };
      events.push({ type: 'AgreementChanged', change: 'expired', agreement: lapsed });
    }
  }
  for (const id of [...state.openCases].sort((a, b) => a.localeCompare(b, 'en'))) {
    const c = state.cases[id]!;
    if (c.filerId !== partyId && c.respondentId !== partyId) continue;
    const filerId = c.filerId === partyId ? headId : c.filerId;
    const respondentId = c.respondentId === partyId ? headId : c.respondentId;
    events.push(
      filerId === respondentId
        ? {
            type: 'CaseChanged',
            change: 'withdrawn',
            case: { ...c, status: 'withdrawn', filerId, respondentId },
          }
        : {
            type: 'CaseChanged',
            change: 'passed',
            case: { ...c, filerId, respondentId },
          },
    );
  }
  return events;
}
