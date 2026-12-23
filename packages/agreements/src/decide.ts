/**
 * Pure decisions of the agreements context. Each returns the events to commit or a stable refusal
 * reason; none moves money. Settlement of the legs that move money, goods or rights is the
 * caller's, through the town's ordinary commands, in the same commit as these events.
 */
import { refusal } from '@aivilization/sim-core';
import type {
  Agreement,
  AgreementEvent,
  AgreementLeg,
  AgreementRules,
  AgreementsState,
  Case,
  CaseRemedy,
  CaseSubject,
  Obligation,
  ObligationContent,
  RecurringPaymentFact,
  SecurityRight,
} from './model';

export type Decision<T = object> =
  | ({ readonly ok: true; readonly events: readonly AgreementEvent[] } & T)
  | { readonly ok: false; readonly reason: string };

const refuse = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });
const cents = (value: number) => Number.isSafeInteger(value) && value > 0;
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
/** How many times one leg may be done at most (said in the refusal's words too). */
const MAX_REPEATS = 366;
const isText = (value: string, max: number) =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max;

export const MAX_AGREEMENT_TEXT = 2000;
export const MAX_AGREEMENT_LEGS = 8;

/** Why a leg list cannot bind these two parties, or undefined. */
export function legProblem(
  legs: readonly AgreementLeg[],
  proposerId: string,
  counterpartyId: string,
  at: number,
): string | undefined {
  if (legs.length === 0) return 'agreement:no-legs';
  if (legs.length > MAX_AGREEMENT_LEGS) return 'agreement:too-many-legs';
  const parties = new Set([proposerId, counterpartyId]);
  for (const [index, leg] of legs.entries()) {
    const at_ = `agreement:leg-${index + 1}`;
    if (leg.kind === 'act') {
      if (leg.by !== proposerId) return `${at_}:act-by-proposer-only`;
      if (!isText(leg.operation, 96) || !isText(leg.summary, 400)) return `${at_}:act-shape`;
      continue;
    }
    if (leg.kind === 'pay-every' || leg.kind === 'deliver') {
      // A periodic payment may name any party able to hold an account (a resident, a firm
      // `enterprise:<id>`, or the town `public`), not only the two who signed the agreement; so may
      // a delivery name the account the goods leave and the one they enter.
      if (leg.from === leg.to) return refusal('agreement:same-account');
      if (!isText(leg.from, 200) || !isText(leg.to, 200)) return `${at_}:parties`;
    } else if (leg.kind === 'pay' || leg.kind === 'deed') {
      // Money is promised by who signs; the work may be done, and its pay received, by a firm.
      const [payer, other] = leg.kind === 'pay' ? [leg.from, leg.to] : [leg.to, leg.from];
      if (!parties.has(payer) || payer === other || !isText(other, 200)) return `${at_}:parties`;
      if (!parties.has(other) && !other.startsWith('enterprise:')) return `${at_}:parties`;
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
          ((other.kind === 'pay' || other.kind === 'deliver') &&
            other.from === leg.from &&
            other.to === leg.to &&
            other.due !== undefined) ||
          (other.kind === 'pay-every' && other.from === leg.from && other.to === leg.to),
      );
      if (!secured) return `${at_}:pledge-secures-nothing`;
      continue;
    }
    if (leg.kind === 'pay-every') {
      if (!cents(leg.amountCents)) return `${at_}:amount`;
      if (!Number.isSafeInteger(leg.everyMs) || leg.everyMs < 3_600_000)
        return `${at_}:pay-every-period`;
      if (!Number.isSafeInteger(leg.start) || leg.start <= at) return `${at_}:pay-every-start`;
      if (leg.until !== undefined && (!Number.isSafeInteger(leg.until) || leg.until < leg.start))
        return refusal('pay-every-needs-an-end');
      if (
        leg.count !== undefined &&
        (!Number.isSafeInteger(leg.count) || leg.count < 1 || leg.count > 1_200)
      )
        return `${at_}:pay-every-count`;
      continue;
    }
    if (leg.due !== undefined && (!Number.isSafeInteger(leg.due) || leg.due <= at))
      return `${at_}:due-in-the-past`;
    if (leg.kind === 'pay' && !cents(leg.amountCents)) return `${at_}:amount`;
    if (leg.kind !== 'pay') {
      if (leg.priceCents !== undefined && !cents(leg.priceCents)) return `${at_}:amount`;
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
    }
    if (leg.kind === 'deliver') {
      if (!isText(leg.commodity, 96)) return `${at_}:commodity`;
      if (!(Number.isFinite(leg.quantity) && leg.quantity > 0)) return `${at_}:quantity`;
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
  readonly counterpartyId: string;
  readonly text: string;
  readonly legs: readonly AgreementLeg[];
  readonly templateId?: string;
  readonly expiresAt?: number;
  readonly arbitratorId?: string;
  readonly counterOf?: string;
}): Decision<{ readonly agreement: Agreement }> {
  const { state, rules, at } = input;
  if (state.agreements[input.id] !== undefined) return refuse('agreement:id-taken');
  if (input.counterpartyId === input.proposerId) return refuse(refusal('agreement:with-yourself'));
  if (!isText(input.text, MAX_AGREEMENT_TEXT)) return refuse('agreement:text');
  const problem = legProblem(input.legs, input.proposerId, input.counterpartyId, at);
  if (problem !== undefined) return refuse(problem);
  if (
    input.arbitratorId !== undefined &&
    (input.arbitratorId === input.proposerId || input.arbitratorId === input.counterpartyId)
  )
    return refuse('agreement:arbitrator-is-a-party');
  const open = state.openAgreements.filter(
    (id) => state.agreements[id]?.proposerId === input.proposerId,
  ).length;
  if (open >= rules.maxOpenProposals) return refuse(refusal('agreement:too-many-open-proposals'));
  // Nobody can accept what should have happened already: an offer lapses with its first date.
  const firstDate = Math.min(
    ...input.legs.map((leg) =>
      leg.kind === 'pay-every' ? leg.start : 'due' in leg ? (leg.due ?? Infinity) : Infinity,
    ),
  );
  const expiresAt = Math.min(input.expiresAt ?? at + rules.defaultProposalMs, firstDate);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= at || expiresAt > at + rules.maxProposalMs)
    return refuse('agreement:expiry');
  const events: AgreementEvent[] = [];
  if (input.counterOf !== undefined) {
    const countered = state.agreements[input.counterOf];
    if (
      countered === undefined ||
      countered.status !== 'open' ||
      countered.counterpartyId !== input.proposerId ||
      countered.proposerId !== input.counterpartyId
    )
      return refuse(refusal('agreement:counter-needs-an-open-offer-to-you'));
    events.push({
      type: 'AgreementChanged',
      change: 'countered',
      agreement: { ...countered, status: 'countered', decidedAt: at, counteredBy: input.id },
    });
  }
  const agreement: Agreement = {
    id: input.id,
    proposerId: input.proposerId,
    counterpartyId: input.counterpartyId,
    text: input.text,
    ...(input.templateId === undefined ? {} : { templateId: input.templateId }),
    legs: input.legs,
    ...(input.arbitratorId === undefined ? {} : { arbitratorId: input.arbitratorId }),
    ...(input.counterOf === undefined ? {} : { counterOf: input.counterOf }),
    status: 'open',
    proposedAt: at,
    expiresAt,
  };
  events.push({ type: 'AgreementChanged', change: 'proposed', agreement });
  return { ok: true, events, agreement };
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
      ? { kind: 'money', amountCents: leg.amountCents }
      : leg.kind === 'deliver'
        ? { kind: 'goods', commodity: leg.commodity, quantity: leg.quantity }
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
 * The counterparty's answer. Accepting returns the legs to settle now (in order) and the
 * obligations created for the rest; the caller commits both or neither.
 */
export function respondToAgreement(input: {
  readonly state: AgreementsState;
  readonly rules: AgreementRules;
  readonly agreementId: string;
  readonly actorId: string;
  readonly accept: boolean;
  readonly at: number;
}): Decision<{ readonly immediate: readonly AgreementLeg[]; readonly agreement: Agreement }> {
  const agreement = input.state.agreements[input.agreementId];
  if (agreement === undefined) return refuse(refusal('agreement:unknown'));
  if (agreement.counterpartyId !== input.actorId)
    return refuse(refusal('agreement:not-addressed-to-you'));
  if (agreement.status !== 'open') return refuse(refusal('agreement:already-answered'));
  if (agreement.expiresAt <= input.at) return refuse(refusal('agreement:expired'));
  if (!input.accept) {
    const declined: Agreement = { ...agreement, status: 'declined', decidedAt: input.at };
    return {
      ok: true,
      events: [{ type: 'AgreementChanged', change: 'declined', agreement: declined }],
      immediate: [],
      agreement: declined,
    };
  }
  const accepted: Agreement = { ...agreement, status: 'accepted', decidedAt: input.at };
  const events: AgreementEvent[] = [
    { type: 'AgreementChanged', change: 'accepted', agreement: accepted },
  ];
  const immediate: AgreementLeg[] = [];
  const created: Obligation[] = [];
  agreement.legs.forEach((leg, index) => {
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
    if (leg.kind === 'pay-every') {
      // The schedule is now in force and its first period is an ordinary money obligation.
      const obligation: Obligation = {
        id: recurringObligationId(agreement.id, index, 0),
        source: { kind: 'agreement', id: agreement.id },
        debtorId: leg.from,
        creditorId: leg.to,
        content: { kind: 'money', amountCents: leg.amountCents },
        dueAt: leg.start,
        graceUntil: leg.start + input.rules.graceMs,
        status: 'open',
        createdAt: input.at,
      };
      created.push(obligation);
      events.push({ type: 'ObligationChanged', change: 'created', obligation });
      return;
    }
    if (leg.kind === 'act' || leg.due === undefined) {
      immediate.push(leg);
      return;
    }
    const obligation = legObligation(
      agreement.id,
      leg,
      index,
      leg.due,
      input.at,
      input.rules.graceMs,
      leg.kind === 'pay' || leg.repeat === undefined ? undefined : 0,
    );
    created.push(obligation);
    events.push({ type: 'ObligationChanged', change: 'created', obligation });
  });
  agreement.legs.forEach((leg, index) => {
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

/**
 * A party is gone from the town (dead, or left for good): offers between them and anybody lapse,
 * their agreements end (nothing more falls due), what was owed to them is released, and what they
 * still owe is broken, a fact the creditor sees.
 */
export function agreementsWithoutParty(
  state: AgreementsState,
  partyId: string,
  at: number,
): AgreementEvent[] {
  const ended = Object.values(state.agreements)
    .filter(
      (one) =>
        (one.status === 'open' || one.status === 'accepted') &&
        (one.proposerId === partyId || one.counterpartyId === partyId),
    )
    .sort((a, b) => a.id.localeCompare(b.id, 'en'))
    .map((one): AgreementEvent => {
      const status = one.status === 'open' ? 'expired' : 'ended';
      return {
        type: 'AgreementChanged',
        change: status,
        agreement: { ...one, status, decidedAt: one.decidedAt ?? at },
      };
    });
  const owed = state.openObligations.flatMap((id): AgreementEvent[] => {
    const one = state.obligations[id]!;
    if (one.creditorId === partyId)
      return [
        {
          type: 'ObligationChanged',
          change: 'discharged',
          obligation: { ...one, status: 'discharged', closedAt: at },
          by: 'party-gone',
        },
      ];
    return one.debtorId === partyId && one.status === 'open' ? [obligationDefaulted(one, at)] : [];
  });
  return [...ended, ...owed];
}

/** One period's obligation id: `<agreementId>.<legIndex + 1>.<period + 1>`. */
export const recurringObligationId = (
  agreementId: string,
  legIndex: number,
  period: number,
): string => `${agreementId}.${legIndex + 1}.${period + 1}`;

/** The due instant of a periodic leg's period (0-based), or undefined past its term. */
export function recurringDueAt(
  leg: Extract<AgreementLeg, { kind: 'pay-every' }>,
  period: number,
): number | undefined {
  if (!Number.isSafeInteger(period) || period < 0) return undefined;
  if (leg.count !== undefined && period >= leg.count) return undefined;
  const dueAt = leg.start + period * leg.everyMs;
  if (leg.until !== undefined && dueAt > leg.until) return undefined;
  return Number.isSafeInteger(dueAt) ? dueAt : undefined;
}

/** How many periods a periodic leg schedules, or undefined when it is open-ended. */
export function recurringTotalPeriods(
  leg: Extract<AgreementLeg, { kind: 'pay-every' }>,
): number | undefined {
  const byCount = leg.count;
  const byUntil =
    leg.until === undefined ? undefined : Math.floor((leg.until - leg.start) / leg.everyMs) + 1;
  if (byCount !== undefined && byUntil !== undefined) return Math.min(byCount, byUntil);
  return byCount ?? byUntil;
}

const periodOfObligation = (
  agreementId: string,
  legIndex: number,
  id: string,
): number | undefined => {
  const prefix = `${agreementId}.${legIndex + 1}.`;
  if (!id.startsWith(prefix)) return undefined;
  const tail = id.slice(prefix.length);
  if (!/^\d+$/u.test(tail)) return undefined;
  const period = Number(tail) - 1;
  return Number.isSafeInteger(period) && period >= 0 ? period : undefined;
};

/** Each later performance of a leg done several times, and when it is due (the first is 0). */
function* laterPerformances(leg: AgreementLeg) {
  if ((leg.kind !== 'deliver' && leg.kind !== 'deed') || leg.repeat === undefined) return;
  for (let period = 1; period < leg.repeat.count; period += 1)
    yield { leg, period, dueAt: leg.due! + period * leg.repeat.everyMs };
}

/**
 * Creates the obligations of accepted periodic-payment legs whose periods have fallen due by
 * `at`, and the next performance of a repeated delivery or deed once the one before fell due (so
 * the next is always on record before its day). The caller applies these events before settling obligations at the same instant, so a
 * period that can be paid is paid at its due instant and one that cannot stays owed and follows
 * the ordinary grace/default path. Each period is created once (its id is deterministic).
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
      if (leg.kind !== 'pay-every') return;
      for (let period = 0; ; period += 1) {
        const dueAt = recurringDueAt(leg, period);
        if (dueAt === undefined || dueAt > at) break;
        const id = recurringObligationId(agreement.id, index, period);
        if (state.obligations[id] !== undefined) continue;
        out.push({
          id,
          source: { kind: 'agreement', id: agreement.id },
          debtorId: leg.from,
          creditorId: leg.to,
          content: { kind: 'money', amountCents: leg.amountCents },
          dueAt,
          graceUntil: dueAt + graceMs,
          status: 'open',
          createdAt: at,
        });
      }
    });
  }
  return out;
}

/** The next instant a periodic payment or another performance opens, or undefined when none does. */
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
      if (leg.kind !== 'pay-every') return;
      for (let period = 0; ; period += 1) {
        const dueAt = recurringDueAt(leg, period);
        if (dueAt === undefined) break;
        if (state.obligations[recurringObligationId(agreement.id, index, period)] !== undefined)
          continue;
        if (dueAt > after && (next === undefined || dueAt < next)) next = dueAt;
        break;
      }
    });
  }
  return next;
}

const closedObligation = (o: Obligation | undefined): boolean =>
  o !== undefined && o.status !== 'open' && o.status !== 'defaulted';

/**
 * Every periodic payment either side of which is `partyId`, as facts: who pays whom, how much,
 * how often, the next due instant and how many periods remain (absent when open-ended). Finished
 * finite schedules are omitted.
 */
export function recurringPaymentsOf(
  state: AgreementsState,
  partyId: string,
): RecurringPaymentFact[] {
  const facts: RecurringPaymentFact[] = [];
  for (const agreement of Object.values(state.agreements)) {
    if (agreement.status !== 'accepted') continue;
    agreement.legs.forEach((leg, legIndex) => {
      if (leg.kind !== 'pay-every') return;
      if (leg.from !== partyId && leg.to !== partyId) return;
      const byPeriod = new Map<number, Obligation>();
      for (const o of Object.values(state.obligations)) {
        if (o.source.kind !== 'agreement' || o.source.id !== agreement.id) continue;
        const period = periodOfObligation(agreement.id, legIndex, o.id);
        if (period !== undefined) byPeriod.set(period, o);
      }
      const total = recurringTotalPeriods(leg);
      const nextOwed = [...byPeriod.values()]
        .filter((o) => !closedObligation(o))
        .sort((a, b) => a.dueAt - b.dueAt || a.id.localeCompare(b.id, 'en'))[0];
      const firstMissing = (() => {
        for (let period = 0; ; period += 1) {
          const dueAt = recurringDueAt(leg, period);
          if (dueAt === undefined) return undefined;
          if (!byPeriod.has(period)) return { period, dueAt };
        }
      })();
      const nextDue = nextOwed?.dueAt ?? firstMissing?.dueAt;
      if (nextDue === undefined) return;
      let remaining: number | undefined;
      if (total !== undefined) {
        let left = 0;
        for (let period = 0; period < total; period += 1) {
          if (!closedObligation(byPeriod.get(period))) left += 1;
        }
        if (left === 0) return;
        remaining = left;
      }
      facts.push({
        agreementId: agreement.id,
        legIndex,
        from: leg.from,
        to: leg.to,
        amountCents: leg.amountCents,
        everyMs: leg.everyMs,
        start: leg.start,
        ...(leg.until === undefined ? {} : { until: leg.until }),
        ...(leg.count === undefined ? {} : { count: leg.count }),
        nextDue,
        ...(nextOwed === undefined
          ? firstMissing === undefined
            ? {}
            : {
                nextObligationId: recurringObligationId(
                  agreement.id,
                  legIndex,
                  firstMissing.period,
                ),
              }
          : { nextObligationId: nextOwed.id }),
        ...(remaining === undefined ? {} : { remaining }),
        ...(total === undefined ? {} : { total }),
        overdue: nextOwed?.status === 'defaulted',
      });
    });
  }
  return facts.sort(
    (a, b) =>
      a.nextDue - b.nextDue ||
      a.agreementId.localeCompare(b.agreementId, 'en') ||
      a.legIndex - b.legIndex,
  );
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
    if (o.status !== 'open' || o.content.kind === 'deed' || o.dueAt > at) continue;
    due.push(o);
    if (o.graceUntil <= at) lapsed.push(o);
  }
  return { due, lapsed };
}

export function obligationFulfilled(
  obligation: Obligation,
  at: number,
  by: 'auto' | 'debtor' | 'creditor',
): AgreementEvent {
  return {
    type: 'ObligationChanged',
    change: 'fulfilled',
    obligation: { ...obligation, status: 'fulfilled', closedAt: at },
    by,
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
): AgreementEvent[] {
  const met = obligationFulfilled(obligation, at, by);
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

/** Goods their buyer could not pay for stay with the seller, who does not owe them any more. */
export function deliveryUnpaid(obligation: Obligation, at: number): AgreementEvent {
  return {
    type: 'ObligationChanged',
    change: 'discharged',
    obligation: { ...obligation, status: 'discharged', closedAt: at },
    by: 'unpaid',
  };
}

export function obligationDefaulted(obligation: Obligation, at: number): AgreementEvent {
  return {
    type: 'ObligationChanged',
    change: 'defaulted',
    obligation: { ...obligation, status: 'defaulted', defaultedAt: at },
  };
}

/**
 * A wages obligation settled on its payday: the next payday within the term (`extended`, the same
 * claim due again), or met for good when the term is over.
 */
export function wagesSettled(obligation: Obligation, at: number, graceMs: number): AgreementEvent {
  const c = obligation.content;
  if (c.kind !== 'wages') throw new Error('obligation:not-wages');
  if (obligation.dueAt >= c.until) return obligationFulfilled(obligation, at, 'auto');
  const dueAt = Math.min(obligation.dueAt + c.everyMs, c.until);
  return {
    type: 'ObligationChanged',
    change: 'extended',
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
    return refuse(refusal('obligation:not-your-claim'));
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
    return refuse('obligation:assign-to-a-third-party');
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
    if (a.status !== 'accepted') return refusal('case:agreement-not-in-force');
    if (filerId !== a.proposerId && filerId !== a.counterpartyId)
      return refusal('case:not-a-party');
    return {
      respondentId: filerId === a.proposerId ? a.counterpartyId : a.proposerId,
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
  if (o.content.kind === 'wages') return o.creditorId === workerId;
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
  };
  return { ok: true, events: [{ type: 'CaseChanged', change: 'filed', case: filed }], case: filed };
}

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

/** The side a ruling goes against: the one ordered to pay, else the one whose claim fell. */
function losesCase(c: Case, remedies: readonly CaseRemedy[], state: AgreementsState): string {
  const pays = remedies.flatMap((r) =>
    r.kind === 'transfer' || r.kind === 'fine'
      ? [r.from]
      : r.kind === 'judgment-obligation'
        ? [r.debtorId]
        : [],
  );
  if (pays.length > 0) return pays.includes(c.respondentId) ? c.respondentId : c.filerId;
  // Nobody pays: the filer got a share bought out, or was let off what they owed; else nothing.
  const won = remedies.some(
    (r) =>
      r.kind === 'share-transfer' ||
      (r.kind === 'discharge' && state.obligations[r.obligationId]?.debtorId === c.filerId),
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
}): Decision<{
  readonly transfers: readonly {
    readonly from: string;
    /** A party, or absent: the public treasury (a fine). */
    readonly to?: string;
    readonly amountCents: number;
  }[];
  /** Shares the ruling moves (court-ordered buyouts), for the caller to register. */
  readonly shareOrders: readonly {
    readonly propertyId: string;
    readonly from: string;
    readonly to: string;
  }[];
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
  const parties = new Set([c.filerId, c.respondentId]);
  const allowed = new Set(input.rules.remedies);
  const canDischarge = dischargeable(input.state, c.subject);
  const events: AgreementEvent[] = [];
  const transfers: { from: string; to?: string; amountCents: number }[] = [];
  const shareOrders: { propertyId: string; from: string; to: string }[] = [];
  const held = new Map<string, number>();
  const take = (party: string, amount: number) => {
    const left = held.get(party) ?? Math.max(0, Math.floor(input.available(party)));
    const paid = Math.min(left, amount);
    held.set(party, left - paid);
    return paid;
  };
  let judgment = 0;
  const judgmentDebt = (debtorId: string, creditorId: string, amountCents: number, dueAt: number) =>
    events.push({
      type: 'ObligationChanged',
      change: 'created',
      obligation: {
        id: `${c.id}.${++judgment}`,
        source: { kind: 'case', id: c.id },
        debtorId,
        creditorId,
        content: { kind: 'money', amountCents },
        dueAt,
        graceUntil: dueAt + input.rules.graceMs,
        status: 'open',
        createdAt: input.at,
      },
    });
  if (input.remedies.some((r) => r.kind === 'dismiss') && input.remedies.length > 1)
    return refuse(refusal('case:dismiss-stands-alone'));
  for (const remedy of input.remedies) {
    if (!allowed.has(remedy.kind)) return refuse(refusal('case:remedy-not-allowed'));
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
    } else if (remedy.kind === 'share-transfer') {
      if (!parties.has(remedy.from) || !parties.has(remedy.to) || remedy.from === remedy.to)
        return refuse(refusal('case:share-parties'));
      if (!cents(remedy.amountCents)) return refuse(refusal('case:amount'));
      // A buyout stands only when paid in full: the share and its price move together.
      const paid = take(remedy.to, remedy.amountCents);
      if (paid < remedy.amountCents) return refuse(refusal('case:share-buyer-cannot-pay'));
      transfers.push({ from: remedy.to, to: remedy.from, amountCents: paid });
      shareOrders.push({ propertyId: remedy.propertyId, from: remedy.from, to: remedy.to });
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
  const loser = losesCase(c, input.remedies, input.state);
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
    shareOrders,
    ...(fee === undefined ? {} : { fee }),
  };
}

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
