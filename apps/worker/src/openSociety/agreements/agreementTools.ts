/**
 * `agreements-v1` (gen2): the resident commands of the Agreement / Obligation / Case context.
 *
 * Decisions are the domain's (`@aivilization/agreements`); this adapter reads arguments through the
 * human-units port, numbers records with short ids (A12, A12.2, C3), and settles what moves money,
 * goods or rights through the town's own commands in the same commit (`settlement.ts`), so the
 * ledger stays conserved and a refusal anywhere leaves nothing committed.
 */
import { refusal, refusalCodeOf } from '@aivilization/sim-core';
import { bankLoansOf } from '@aivilization/agreements';
import {
  answerCase,
  creditorActs,
  debtorSettles,
  disputedSubject,
  enforceSecurity,
  fileCase,
  instantiateTemplate,
  legsWithPaid,
  moneyOwed,
  paidTowards,
  proposeAgreement,
  repeatOf,
  respondToAgreement,
  offerRevived,
  ruleCase,
  unsignedIn,
  withdrawAgreement,
  withdrawCase,
  type AgreementEvent,
  type AgreementLeg,
  type AgreementsState,
  type CaseRemedy,
  type CaseSubject,
  type Decision,
  type Obligation,
} from '@aivilization/agreements';
import {
  isEnterpriseOwnerOrManager,
  isStateOwnedEnterprise,
  unpaidEarnedCents,
} from '@aivilization/enterprise';
import {
  BUILDERS_PARTY,
  CASE_REMEDY_KINDS,
  firmStockOf,
  isAlive,
  parseEnterprisePartyId,
  type TownDefinition,
  TOWN_PARTY,
} from '@aivilization/world';
import { stringArrayArg, ToolRefusal } from '../arguments';
import { acceptRefusal, workOfAMinorRefusal } from '../lifeCourse/legalCapacity';
import { validateRoutineSpec } from '../routines/routineTools';
import { givenBack, leasesBetween } from '../housing/renting';
import { placesMeant } from '../body/bodyIntent';
import { stableJson } from '../jsonCommitments';
import { awayTownOf } from '../trade/deals';
import { residentIdentity } from '../residentIdentity';
import type { ToolExecution } from '../informationTools';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { readCents, readQuantity, readTime } from '../units/humanUnits';
import {
  agreementRulesOf,
  courtJudgeOf,
  dayLengthOf,
  firmAccountsOf,
  firmMoneyProblem,
  partyIdsFor,
  personOfParty,
  townHasCourt,
  townRepresentativeOf,
  townActor,
} from './agreementPolicy';

/** Who hears a filed case: its judge, or that it waits for the court's seat to be filled. */
function judgeData(c: { readonly judgeId?: string; readonly judgeKind: string }) {
  return c.judgeId === undefined
    ? { judgeKind: c.judgeKind, waitsForJudge: NO_JUDGE_YET }
    : { judge: c.judgeId, judgeKind: c.judgeKind };
}

/** The court's judge sitting now for a court case (`ruleCase` lets them rule it). */
function courtJudgeFor(
  world: Parameters<typeof courtJudgeOf>[0],
  c:
    | { readonly filerId: string; readonly respondentId: string; readonly judgeKind: string }
    | undefined,
): { readonly courtJudgeId?: string } {
  if (c === undefined || c.judgeKind !== 'court') return {};
  const judge = courtJudgeOf(world, [c.filerId, c.respondentId]);
  return judge === undefined ? {} : { courtJudgeId: judge };
}
import {
  borneLine,
  feeLine,
  NO_JUDGE_YET,
  transferLines,
  legTexts,
  termsText,
  openedObligationLines,
  countedText,
  waitingForText,
  performedLine,
} from './agreementViews';
import { mortgageAtStake } from '../mortgage/arrears';
import { courtSaleOfCase } from '../mortgage/courtSale';
import { nextAgreementId, nextCaseId } from './agreementIds';
import { bondsBetween } from './bonds';
import { isBillOfTheirHome, paymentsAmong, paymentsMeant } from './payments';
import { FIRM_DECISION } from '../enterprise/firmDecision';
import {
  enforcementEffects,
  mergeStepEffects,
  propertyFacts as propertyFactEffects,
  performObligation,
  settleLegs,
  settleTransfers,
  withSecurityReleases,
  type SettlementPorts,
} from './settlement';
import { applyOpenSocietyEffects } from '../state';
import { townSpendable } from './townDebt';

/** The party id `actorId` may act for: themselves, an enterprise they manage, or the town public account as its representative. */
function partyActorFor(
  state: OpenSocietyState,
  actorId: string,
  partyId: string,
): string | undefined {
  if (partyId === actorId) return partyId;
  if (partyId === TOWN_PARTY)
    return townRepresentativeOf(state.world) === actorId ? partyId : undefined;
  const enterpriseId =
    parseEnterprisePartyId(partyId) ??
    (state.world.agents[partyId] === undefined && state.world.enterprises[partyId] !== undefined
      ? partyId
      : undefined);
  if (enterpriseId === undefined) return undefined;
  const enterprise = state.world.enterprises[enterpriseId];
  return enterprise !== undefined &&
    enterprise.status === 'active' &&
    isEnterpriseOwnerOrManager(enterprise, actorId)
    ? partyId
    : undefined;
}

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (args: Readonly<Record<string, unknown>>, key: string): string => {
  const v = args[key];
  if (typeof v !== 'string' || v.trim() === '') throw new ToolRefusal(`${key}-required`);
  return v.trim();
};
const optional = (args: Readonly<Record<string, unknown>>, key: string): string | undefined => {
  const v = args[key];
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
};

export function agreementsOf(state: OpenSocietyState): AgreementsState {
  if (state.agreements === undefined) throw new ToolRefusal('agreements-not-enabled');
  return state.agreements;
}

const decided = <T>(d: Decision<T>): Extract<Decision<T>, { ok: true }> => {
  if (!d.ok) throw new ToolRefusal(d.reason);
  return d;
};

/** One row of a payment table: who pays whom, how much, when, and how often. */
function paymentRow(raw: unknown, now: number, dayLengthMs: number): AgreementLeg {
  if (!isRecord(raw)) throw new ToolRefusal('payment-row:must-be-an-object');
  const instant = (value: unknown): number => {
    const at = readTime(value, now, dayLengthMs);
    if (at === undefined) throw new ToolRefusal(refusal('due-unreadable'));
    return at;
  };
  const amountCents = readCents(raw.amount);
  if (amountCents === undefined) throw new ToolRefusal('payment-row:amount-in-yuan');
  const due = instant(raw.due);
  const { everyDays, count } = raw;
  const repeat = repeatOf({
    everyMs: typeof everyDays === 'number' ? Math.round(everyDays * dayLengthMs) : undefined,
    count: typeof count === 'number' ? count : undefined,
  });
  if (typeof repeat === 'string') throw new ToolRefusal(repeat);
  return { kind: 'pay', from: str(raw, 'from'), to: str(raw, 'to'), amountCents, due, ...repeat };
}

/** Template values read by each parameter's unit. */
function templateValues(
  template: NonNullable<TownDefinition['gen2']>['agreements'] extends infer A
    ? A extends { templates: readonly (infer T)[] }
      ? T
      : never
    : never,
  raw: unknown,
  now: number,
  dayLengthMs: number,
): Record<string, number | string> {
  if (!isRecord(raw))
    throw new ToolRefusal('template-values-required', {
      parameters: template.parameters,
      example: template.example,
    });
  const values: Record<string, number | string> = {};
  for (const p of template.parameters) {
    const v = raw[p.name] ?? p.default;
    if (v === undefined) continue;
    const read =
      p.unit === 'yuan'
        ? readCents(v)
        : p.unit === 'time'
          ? readTime(v, now, dayLengthMs)
          : p.unit === 'quantity'
            ? readQuantity(v)
            : typeof v === 'string' && v.trim() !== ''
              ? v.trim()
              : undefined;
    if (read === undefined)
      throw new ToolRefusal(refusal('template-value-unreadable'), {
        label: p.label,
        example: template.example,
      });
    values[p.name] = read;
  }
  return values;
}

function remediesOf(
  raw: unknown,
  now: number,
  dayLengthMs: number,
  /** What the pledged house is worth now, where the case is about one. */
  worthCents: () => number,
): CaseRemedy[] {
  if (!Array.isArray(raw)) throw new ToolRefusal(refusal('remedies-required'));
  return raw.map((r, index): CaseRemedy => {
    const at = `remedy-${index + 1}`;
    if (!isRecord(r)) throw new ToolRefusal(`${at}:must-be-an-object`);
    const cents = () => {
      const c = readCents(r.amount);
      if (c === undefined) throw new ToolRefusal(`${at}:amount-in-yuan`);
      return c;
    };
    const id = (key: string) => {
      if (typeof r[key] !== 'string') throw new ToolRefusal(`${at}:${key}`);
      return r[key];
    };
    switch (r.kind) {
      case 'transfer':
        return { kind: 'transfer', from: id('from'), to: id('to'), amountCents: cents() };
      case 'fine':
        return { kind: 'fine', from: id('from'), amountCents: cents() };
      case 'judgment-obligation': {
        const dueAt = readTime(r.due, now, dayLengthMs);
        if (dueAt === undefined) throw new ToolRefusal(refusal('due-unreadable'));
        return {
          kind: 'judgment-obligation',
          debtorId: id('debtor'),
          creditorId: id('creditor'),
          amountCents: cents(),
          dueAt,
        };
      }
      case 'foreclose':
        return { kind: 'foreclose', worthCents: worthCents() };
      case 'order': {
        const dueAt = readTime(r.due, now, dayLengthMs);
        if (dueAt === undefined) throw new ToolRefusal(refusal('due-unreadable'));
        return { kind: 'order', from: id('from'), to: id('to'), text: id('text'), dueAt };
      }
      case 'sign':
        return { kind: 'sign' };
      case 'discharge':
        return { kind: 'discharge', obligationId: id('obligation') };
      case 'dismiss':
        return { kind: 'dismiss' };
      default:
        throw new ToolRefusal(`${at}:kind`, {
          kinds: CASE_REMEDY_KINDS,
        });
    }
  });
}

type AgreementToolInput = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly definition: TownDefinition;
  readonly actorId: string;
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly requestId: string;
  readonly ports: SettlementPorts;
};

/** Whether somebody can still owe, be owed and be heard here: not dead, gone, or a closed firm. */
const isThere = ({ world }: OpenSocietyState, partyId: string): boolean => {
  const firm = world.enterprises[parseEnterprisePartyId(partyId) ?? partyId];
  return (
    partyId === TOWN_PARTY ||
    partyId === BUILDERS_PARTY ||
    isAlive(world, partyId) ||
    (firm !== undefined && firm.status !== 'closed')
  );
};

/**
 * One agreements-v1 call; a commit that closed the last secured obligation releases its right.
 * Whatever was asked, nobody comes to owe, be owed or be sued who is not there any more.
 */
export function executeAgreementTool(input: AgreementToolInput): ToolExecution {
  const out = executeAgreementCall(input);
  if (out.effects.agreementEvents === undefined) return out;
  // As the town is once this is done: what they sign may be what opens the firm that then owes.
  const after = applyOpenSocietyEffects(input.state, out.effects);
  for (const event of out.effects.agreementEvents) {
    const sides =
      event.type === 'ObligationChanged' && event.obligation.status === 'open'
        ? [event.obligation.debtorId, event.obligation.creditorId]
        : event.type === 'CaseChanged' && event.case.status === 'open'
          ? [event.case.filerId, event.case.respondentId]
          : [];
    const partyId = sides.find((id) => !isThere(after, id));
    if (partyId !== undefined) throw new ToolRefusal(refusal('party-not-there', { partyId }));
  }
  return {
    ...out,
    effects: withSecurityReleases({
      state: input.state,
      manifest: input.manifest,
      requestId: input.requestId,
      before: out.effects,
    }),
  };
}

function executeAgreementCall(input: AgreementToolInput): ToolExecution {
  const { state, manifest, definition, actorId, name, args, requestId, ports } = input;
  const agreements = agreementsOf(state);
  const rules = agreementRulesOf(definition, ports.policies);
  const dayLengthMs = dayLengthOf(ports.policies);
  const at = state.world.clock.now;
  const terms = definition.gen2!.agreements!;
  const actingFor = (partyId: string | undefined): string =>
    partyId === undefined ? actorId : (partyActorFor(state, actorId, partyId) ?? actorId);
  /** An obligation performed now, and what it moved, for the receipt. */
  const performed = (
    obligation: Obligation,
    by: 'debtor' | 'creditor',
    paidById?: string,
  ): ToolExecution => {
    const { effects, paid } = performObligation({
      state,
      manifest,
      ports,
      obligation,
      by,
      ...(paidById === undefined ? {} : { paidById }),
      graceMs: rules.graceMs,
      requestId,
    });
    return {
      data: {
        ref: obligation.id,
        status: 'fulfilled',
        did: performedLine(state, manifest, obligation, paid, actorId, paidById),
      },
      effects,
    };
  };
  switch (name) {
    case 'agreements.propose': {
      const others = stringArrayArg(args, 'to');
      for (const to of others)
        if (state.world.agents[to] === undefined || state.residents[to] === undefined)
          throw new ToolRefusal(refusal('agreement:unknown-resident'), { to });
      const templateId = optional(args, 'template');
      let legs: readonly AgreementLeg[];
      let canonicalTemplateId: string | undefined;
      if (templateId === undefined) {
        if (!Array.isArray(args.payments)) throw new ToolRefusal('agreement:template-or-payments');
        legs = args.payments.map((row) => paymentRow(row, at, dayLengthMs));
      } else {
        const [to, more] = others;
        if (to === undefined || more !== undefined)
          throw new ToolRefusal('agreement:a-template-is-between-two');
        // A template is named by its id or by its label, as the tools present both ("雇人干活 hire").
        const bare = (label: string) => label.replace(/[（(].*$/u, '').trim();
        const template =
          terms.templates.find((t) => t.id === templateId) ??
          terms.templates.find((t) => t.label === templateId || bare(t.label) === templateId);
        if (template === undefined)
          throw new ToolRefusal(refusal('agreement:unknown-template'), {
            templates: terms.templates.map((t) => t.id),
          });
        canonicalTemplateId = template.id;
        const values = templateValues(template, args.values, at, dayLengthMs);
        const filled = instantiateTemplate(
          template,
          {
            proposerId: actorId,
            counterpartyId: to,
            ...(template.eitherSide === true ? dealSides(state, actorId, to, args) : {}),
          },
          values,
          dayLengthMs,
          at,
        );
        if ('refused' in filled) throw new ToolRefusal(filled.refused);
        if ('missing' in filled)
          throw new ToolRefusal('agreement:template-values-missing', {
            missing: filled.missing,
            // Every value the template takes, by name and meaning (round 3: residents wrote the
            // words of their offer, unitPrice, hours, when, and were told only what was missing).
            values: Object.fromEntries(template.parameters.map((p) => [p.name, p.label])),
            example: template.example,
          });
        legs = employingFirm(state, filled.legs, actorId, optional(args, 'firm'));
      }
      // A shift is kept at a place the town knows: a habit with a name or a made-up place would
      // never run (live run 4: shifts "at 镇生猪屠宰点" were accepted and then clashed with the
      // keeper's own habit at county-slaughter). Refused with the places the words may mean.
      for (const leg of legs) {
        if (
          leg.kind === 'deed' &&
          leg.placeId !== undefined &&
          state.world.locations[leg.placeId] === undefined
        )
          throw new ToolRefusal(refusal('agreement:unknown-place'), {
            place: leg.placeId,
            meant: placesMeant(state.world.locations, leg.placeId),
          });
        if (
          leg.kind === 'habit' &&
          typeof leg.spec.placeId === 'string' &&
          state.world.locations[leg.spec.placeId] === undefined
        )
          throw new ToolRefusal(refusal('agreement:unknown-place'), {
            place: leg.spec.placeId,
            meant: placesMeant(state.world.locations, leg.spec.placeId),
          });
        if (leg.kind === 'habit')
          // A habit leg the keeper could not confirm is no offer: refuse it here (the same
          // completeness rules as routines.set), not after it sits unanswerable in their brief.
          validateRoutineSpec(
            state,
            manifest,
            leg.from,
            typeof leg.spec.kind === 'string' ? leg.spec.kind : '',
            leg.spec,
          );
      }
      // An offer the other side could not accept is no offer: the world's own capacity check on
      // their answer, asked now, refuses it to the proposer with the reason (live run 7: adults
      // offered contracts to minors, one accepted 16 times and was refused 16 times).
      for (const to of others) {
        const cannotSign = acceptRefusal(state, to, legs);
        if (cannotSign !== undefined && refusalCodeOf(cannotSign.reason) === 'light-work-only')
          throw new ToolRefusal(
            refusal('agreement:their-light-work-only', {
              personId: to,
              maxHoursPerDay: state.childhood!.work!.lightWorkMaxHoursPerDay,
              heavy: state.childhood!.work!.heavyOccupations,
            }),
          );
        if (cannotSign !== undefined)
          throw new ToolRefusal(
            refusal('agreement:counterparty-cannot-sign', {
              personId: to,
              forWork: refusalCodeOf(cannotSign.reason) === 'too-young-to-work',
            }),
            { ...cannotSign.data },
          );
      }
      for (const leg of legs) {
        if (leg.kind !== 'deliver' || leg.due !== undefined) continue;
        // What is handed over at the signing is in hand now, and they are in one town.
        if ([leg.from, leg.to].some((id) => awayTownOf(state, id) !== undefined))
          throw new ToolRefusal(refusal('agreement:no-hand-over-between-towns'));
        const firm = state.world.enterprises[parseEnterprisePartyId(leg.from) ?? ''];
        const stock = firm && firmStockOf(state.world, firm, leg.commodity);
        const held =
          stock === undefined
            ? (state.world.agents[leg.from]?.inventory[leg.commodity] ?? 0)
            : stock.warehouse + stock.counter;
        if (partyIdsFor(state, actorId).includes(leg.from) && held + 1e-9 < leg.quantity)
          throw new ToolRefusal(
            refusal('agreement:goods-not-in-hand', {
              commodity: leg.commodity,
              held,
              whose: firm?.name ?? null,
            }),
          );
      }
      const alone = firmMoneyProblem(state, actorId, legs);
      if (alone !== undefined) throw new ToolRefusal(alone);
      const childs = workOfAMinorRefusal(
        state,
        str(args, 'text'),
        legs,
        (id) => residentIdentity(state, manifest, id)?.displayName ?? id,
      );
      if (childs !== undefined) throw new ToolRefusal(childs);
      const payments = paymentsAmong(state);
      const paid = paymentsMeant(
        state,
        args.paid === undefined ? undefined : stringArrayArg(args, 'paid'),
      );
      if (paid !== undefined && 'refused' in paid) throw new ToolRefusal(paid.refused);
      const counted = legsWithPaid(agreements, legs, payments, paid?.ids);
      if ('refused' in counted) throw new ToolRefusal(counted.refused);
      // The same offer to the same people still waiting for their answer is that offer: a second
      // copy only makes them answer twice (live run 4: 13 of 112 offers repeated an earlier one).
      const waiting = agreements.openAgreements
        .map((id) => agreements.agreements[id]!)
        .find(
          (a) =>
            a.proposerId === actorId &&
            stableJson([...a.counterpartyIds].sort()) === stableJson([...others].sort()) &&
            a.status === 'open' &&
            stableJson(a.legs) === stableJson(counted.legs),
        );
      if (waiting !== undefined)
        return {
          data: {
            proposed: waiting.id,
            status: 'waiting-for-their-answer',
            already: 'same-offer-waiting',
            note: `你已经提过同样的约（${waiting.id}），还在等答复，这次没有再发。`,
          },
          effects: {},
        };
      const expiresText = optional(args, 'expires');
      const expiresAt =
        expiresText === undefined ? undefined : readTime(expiresText, at, dayLengthMs);
      if (expiresText !== undefined && expiresAt === undefined)
        throw new ToolRefusal(refusal('agreement:expires-unreadable'));
      const arbitratorId = optional(args, 'arbitrator');
      if (arbitratorId !== undefined && state.world.agents[arbitratorId] === undefined)
        throw new ToolRefusal(refusal('agreement:unknown-arbitrator'));
      const replaces = optional(args, 'replaces');
      // A lease gives back a place and a deposit when it ends (`housing/renting.ts`).
      if (
        others.some((id) => leasesBetween(state, actorId, id).some((l) => l.leaseId === replaces))
      )
        throw new ToolRefusal(refusal('rent:ends-by-itself'));
      // An offer to do something (found a firm, sell a house) is lost in one that only pays for it.
      const offered = replaces === undefined ? undefined : agreements.agreements[replaces];
      const deed = offered?.legs.find((leg) => leg.kind === 'act');
      if (offered?.status === 'open' && deed !== undefined)
        throw new ToolRefusal(
          refusal('agreement:that-offer-does-more', {
            id: offered.id,
            what: deed.summary,
            firm: deed.operation === FIRM_DECISION,
          }),
        );
      const d = decided(
        proposeAgreement({
          state: agreements,
          rules,
          id: nextAgreementId(agreements),
          at,
          proposerId: actorId,
          counterpartyIds: others,
          text: str(args, 'text'),
          legs,
          payments,
          ...(paid === undefined ? {} : { paidIds: paid.ids }),
          ...townActor(state),
          firmAccounts: firmAccountsOf(state, [actorId, ...others]),
          ...(canonicalTemplateId === undefined ? {} : { templateId: canonicalTemplateId }),
          ...(expiresAt === undefined ? {} : { expiresAt }),
          ...(arbitratorId === undefined ? {} : { arbitratorId }),
          ...(replaces === undefined ? {} : { replaces }),
        }),
      );
      return {
        data: {
          proposed: d.agreement.id,
          status: 'waiting-for-their-answer',
          terms: termsText(state, manifest, ports.policies, d.agreement, actorId),
        },
        effects: { agreementEvents: d.events },
      };
    }
    case 'agreements.respond': {
      const accept = args.answer === 'accept';
      const respondRef = str(args, 'ref');
      const pending = agreements.agreements[respondRef];
      const respondingParty =
        pending === undefined
          ? actorId
          : (unsignedIn(pending).find((id) => partyActorFor(state, actorId, id) !== undefined) ??
            actorId);
      const d = decided(
        respondToAgreement({
          state: agreements,
          rules,
          agreementId: respondRef,
          actorId: respondingParty,
          accept,
          at,
          payments: paymentsAmong(state),
        }),
      );
      const alone = accept ? firmMoneyProblem(state, actorId, d.agreement.legs) : undefined;
      if (alone !== undefined) throw new ToolRefusal(alone);
      // What the clock will settle later, said now from this resident's side ("不用再给").
      const later = accept
        ? [
            ...openedObligationLines(state, manifest, ports.policies, d.events, actorId),
            ...(d.agreement.status === 'accepted'
              ? countedText(state, manifest, ports.policies, d.agreement.legs, actorId)
              : []),
          ]
        : [];
      const laterData = later.length === 0 ? {} : { later };
      if (!accept || d.immediate.length === 0)
        return {
          data: {
            ref: d.agreement.id,
            status: d.agreement.status,
            ...(accept && d.agreement.status === 'open'
              ? { waitingFor: waitingForText(state, manifest, d.agreement, actorId) }
              : {}),
            ...laterData,
          },
          effects: { agreementEvents: d.events },
        };
      // What settles now runs as the town's ordinary commands, after the acceptance is recorded,
      // in this one commit; any refusal refuses the acceptance itself.
      const settled = settleLegs({
        state,
        manifest,
        legs: d.immediate,
        agreementId: d.agreement.id,
        proposerId: d.agreement.proposerId,
        counterpartyIds: d.agreement.counterpartyIds,
        requestId,
        ports,
        before: { agreementEvents: d.events },
        agreementLegs: d.agreement.legs,
      });
      return {
        data: {
          ref: d.agreement.id,
          status: 'accepted',
          settled: legTexts(state, manifest, ports.policies, d.immediate, actorId),
          ...(settled.acts.length === 0 ? {} : { acts: settled.acts }),
          ...laterData,
        },
        effects: settled.effects,
      };
    }
    case 'agreements.withdraw': {
      const withdrawRef = str(args, 'ref');
      const own = agreements.agreements[withdrawRef];
      const withdrawActor =
        own === undefined ? actorId : (partyActorFor(state, actorId, own.proposerId) ?? actorId);
      const d = decided(
        withdrawAgreement({
          state: agreements,
          agreementId: withdrawRef,
          actorId: withdrawActor,
          at,
        }),
      );
      return {
        data: { ref: str(args, 'ref'), status: 'withdrawn' },
        effects: { agreementEvents: d.events },
      };
    }
    case 'obligations.settle': {
      const settleRef = str(args, 'ref');
      const debtorObligation = agreements.obligations[settleRef];
      // The bill of their home is theirs to pay, out of their own pocket.
      const paysForHome =
        debtorObligation !== undefined &&
        debtorObligation.debtorId !== actorId &&
        isBillOfTheirHome(state, manifest, actorId, debtorObligation);
      const payer = debtorObligation && moneyOwed(debtorObligation);
      const cents = args.amount === undefined ? undefined : readCents(args.amount);
      if (args.amount !== undefined && cents === undefined)
        throw new ToolRefusal('obligation:amount-in-yuan');
      // Some of a debt, or the price of what is still to come.
      if (
        debtorObligation !== undefined &&
        payer !== undefined &&
        cents !== undefined &&
        (debtorObligation.content.kind !== 'money' || cents !== payer.cents)
      ) {
        const part = decided(
          paidTowards({
            state: agreements,
            obligationId: settleRef,
            actorId: paysForHome
              ? payer.from
              : (partyActorFor(state, actorId, payer.from) ?? actorId),
            cents,
          }),
        );
        const { content } = debtorObligation;
        return {
          data: { ref: settleRef, paid: cents / 100, left: (payer.cents - cents) / 100 },
          effects: settleTransfers({
            state,
            manifest,
            ref: settleRef,
            reason: 'obligation',
            transfers: [
              {
                from: paysForHome ? actorId : part.pays.from,
                to: part.pays.to,
                amountCents: cents,
                ...(content.kind !== 'money'
                  ? { what: 'price' }
                  : content.deposit === true
                    ? { what: 'deposit' }
                    : {}),
              },
            ],
            requestId,
            before: { agreementEvents: part.events },
          }),
        };
      }
      const settlingActor =
        debtorObligation === undefined
          ? actorId
          : paysForHome
            ? debtorObligation.debtorId
            : (partyActorFor(state, actorId, debtorObligation.debtorId) ?? actorId);
      const d = decided(
        debtorSettles({ state: agreements, obligationId: settleRef, actorId: settlingActor, at }),
      );
      return performed(d.obligation, 'debtor', paysForHome ? actorId : undefined);
    }
    case 'obligations.release': {
      const act = args.act;
      const ref = str(args, 'ref');
      if (act === 'enforce') {
        // The holder of a security right, after a default: the asset satisfies what it secured.
        const security = Object.values(agreements.securities ?? {}).find(
          (entry) => entry.secures.includes(ref) && entry.status === 'active',
        );
        const holderActor =
          security === undefined
            ? actorId
            : (partyActorFor(state, actorId, security.holderId) ?? actorId);
        const e = decided(
          enforceSecurity({ state: agreements, obligationId: ref, actorId: holderActor, at }),
        );
        const enforced = enforcementEffects({
          state,
          manifest,
          security: e.security,
          requestId,
          before: { agreementEvents: e.events },
        });
        return {
          data: { ref, act, security: e.security.id, taken: enforced.taken },
          effects: enforced.effects,
        };
      }
      const claimObligation = agreements.obligations[ref];
      const creditorActor =
        claimObligation === undefined
          ? actorId
          : (partyActorFor(state, actorId, claimObligation.creditorId) ?? actorId);
      const d = decided(
        creditorActs({
          state: agreements,
          rules,
          obligationId: ref,
          actorId: creditorActor,
          at,
          act:
            act === 'extend'
              ? (() => {
                  const dueAt = readTime(args.due, at, dayLengthMs);
                  if (dueAt === undefined)
                    throw new ToolRefusal(refusal('obligation:due-unreadable'));
                  return { kind: 'extend' as const, dueAt };
                })()
              : act === 'assign'
                ? (() => {
                    const toId = str(args, 'to');
                    if (state.world.agents[toId] === undefined)
                      throw new ToolRefusal(refusal('obligation:unknown-resident'));
                    return { kind: 'assign' as const, toId };
                  })()
                : act === 'forgive'
                  ? { kind: 'forgive' as const }
                  : act === 'confirm'
                    ? { kind: 'confirm' as const }
                    : (() => {
                        throw new ToolRefusal('obligation:act');
                      })(),
        }),
      );
      if (act === 'confirm') return performed(claimObligation!, 'creditor');
      return { data: { ref, act }, effects: { agreementEvents: d.events } };
    }
    case 'cases.file': {
      const against = optional(args, 'against');
      const cite = Array.isArray(args.cite)
        ? args.cite.filter((c): c is string => typeof c === 'string' && c.trim() !== '')
        : [];
      let subject: CaseSubject;
      if (against !== undefined) {
        // The town can be sued too (`public`): the mayor answers for it, the treasury pays.
        subject = { kind: 'wrong', respondentId: against, refs: cite.map((c) => c.trim()) };
      } else {
        subject = disputedSubject(agreements, str(args, 'ref'));
      }
      // The town's own claim (a debt owed to `public`, such as an unpaid rent of its land) is filed
      // by the mayor in office, for the town: the case is the town's, the fee is the treasury's
      // own (it moves nothing), what the ruling orders paid goes into the treasury.
      const cited = subject.kind === 'obligation' ? agreements.obligations[subject.id] : undefined;
      const citedEntId = parseEnterprisePartyId(cited?.creditorId);
      const citedStateOwned =
        citedEntId !== undefined ? state.world.enterprises[citedEntId] : undefined;
      const forStateOwned =
        cited !== undefined &&
        citedStateOwned !== undefined &&
        isStateOwnedEnterprise(citedStateOwned) &&
        (citedStateOwned.ownerAgentId === actorId || townRepresentativeOf(state.world) === actorId);
      // Likewise a firm's claim is the firm's, filed by whoever runs it.
      const filerId = forStateOwned
        ? cited.creditorId
        : ([actorId, cited?.creditorId, cited?.debtorId]
            .filter(
              (id) => id !== undefined && (id === cited?.creditorId || id === cited?.debtorId),
            )
            .find((id) => partyActorFor(state, actorId, id!) !== undefined) ?? actorId);
      const forTown = filerId === TOWN_PARTY;
      const judgeNow = courtJudgeOf(state.world, [filerId, actorId]);
      const d = decided(
        fileCase({
          state: agreements,
          id: nextCaseId(agreements),
          at,
          filerId,
          subject,
          claim: str(args, 'claim'),
          ...(judgeNow === undefined ? {} : { courtJudgeId: judgeNow }),
          answerMs: rules.answerMs,
          court: townHasCourt(state.world),
          feeCents: state.world.treasury === undefined ? 0 : terms.filingFee,
          // Whoever has not got the fee is heard all the same: the loser pays it at the ruling.
          feeLater:
            (state.world.agents[filerId]?.balance ?? Infinity) < terms.filingFee ||
            filerId === TOWN_PARTY ||
            forStateOwned ||
            citesUnpaidWages(state, subject, filerId),
        }),
      );
      // The town's court has no hold on somebody outside the town; its leases end when asked.
      if (d.case.respondentId === BUILDERS_PARTY)
        throw new ToolRefusal(
          refusal('case:outside-the-town', {
            placeId:
              leasesBetween(state, actorId, BUILDERS_PARTY).find(({ leaseId }) =>
                [cited?.source.id, 'id' in subject ? subject.id : undefined].includes(leaseId),
              )?.placeId ?? null,
          }),
        );
      const effects: OpenSocietyEffects = { agreementEvents: d.events };
      const { fee } = d.case;
      const data = {
        case: d.case.id,
        ...judgeData(d.case),
        answerBy: d.case.answerBy,
        ...(forTown || forStateOwned ? { forTown: true } : {}),
        ...(fee === undefined ? {} : { fee: feeLine(fee) }),
      };
      if (fee?.paidByFiler !== true) return { data, effects };
      return {
        data,
        effects: settleTransfers({
          state,
          manifest,
          ref: d.case.id,
          reason: refusal('filing-fee'),
          transfers: [{ from: filerId, amountCents: fee.amountCents }],
          requestId,
          before: effects,
        }),
      };
    }
    case 'cases.answer': {
      const d = decided(
        answerCase({
          state: agreements,
          caseId: str(args, 'ref'),
          // The town's answer is given by whoever holds the mayor's seat now, a firm's by its head.
          actorId: actingFor(agreements.cases[str(args, 'ref')]?.respondentId),
          answer: str(args, 'text'),
        }),
      );
      return {
        data: { ref: str(args, 'ref'), status: 'answered' },
        effects: { agreementEvents: d.events },
      };
    }
    case 'cases.withdraw': {
      const filed = agreements.cases[str(args, 'ref')];
      const d = decided(
        withdrawCase({
          state: agreements,
          caseId: str(args, 'ref'),
          actorId: actingFor(filed?.filerId),
          at,
        }),
      );
      return {
        data: { ref: str(args, 'ref'), status: 'withdrawn' },
        effects: { agreementEvents: d.events },
      };
    }
    case 'cases.rule': {
      const ref = str(args, 'ref');
      const heard = agreements.cases[ref];
      const bonds =
        heard === undefined ? [] : bondsBetween(state, heard.filerId, heard.respondentId);
      const houseWorth = (): number => {
        const [loanId] = heard === undefined ? [] : bankLoansOf(heard, TOWN_PARTY);
        // Of no house at all: the ruling is refused for what it is.
        if (loanId === undefined) return 1;
        const stake = mortgageAtStake({ state, manifest, policies: ports.policies, loanId });
        if (stake === undefined) throw new ToolRefusal(refusal('case:loan-is-paid'));
        return stake.worthCents;
      };
      const d = decided(
        ruleCase({
          state: agreements,
          rules,
          caseId: ref,
          actorId,
          text: str(args, 'text'),
          remedies: remediesOf(args.remedies, at, dayLengthMs, houseWorth),
          at,
          // The town pays from its treasury, up to what an installment may take (town-debt-v1);
          // the rest becomes the town's judgment debt, paid in installments.
          available: (id) =>
            id === TOWN_PARTY
              ? townSpendable(state, definition)
              : (state.world.agents[id]?.balance ??
                state.world.enterprises[parseEnterprisePartyId(id) ?? id]?.balance ??
                0),
          ...(state.world.treasury === undefined ? {} : { treasuryId: TOWN_PARTY }),
          ...courtJudgeFor(state.world, heard),
          bonds: bonds.map(({ id }) => id),
        }),
      );
      let effects: OpenSocietyEffects = { agreementEvents: d.events };
      if (d.transfers.length > 0)
        effects = settleTransfers({
          state,
          manifest,
          ref,
          reason: 'case',
          transfers: d.transfers,
          requestId,
          before: effects,
        });
      for (const leaseId of d.ended)
        effects = mergeStepEffects(effects, {
          worldEvents: givenBack(
            {
              state: applyOpenSocietyEffects(state, effects),
              manifest,
              requestId: `${requestId}:${leaseId}`,
            },
            leaseId,
          ),
        });
      // The ruling stands for the signatures of those who gave none.
      for (const { id, operation, payload, counterpartyIds } of bonds)
        if (d.parted.includes(id))
          effects = mergeStepEffects(
            effects,
            ports.performAct({
              state: applyOpenSocietyEffects(state, effects),
              proposerId: heard!.filerId,
              counterpartyIds,
              agreementId: ref,
              operation,
              payload,
              requestId: `${requestId}:${id}`,
            }).effects,
          );
      // What the court signed for the respondent is carried out like any other acceptance.
      const signed = d.signed === undefined ? undefined : heard!.respondentId;
      let terms: string | undefined;
      if (signed !== undefined) {
        const after = applyOpenSocietyEffects(state, effects);
        const offer = offerRevived(after.agreements!, d.signed!, at);
        terms = termsText(state, manifest, ports.policies, offer, actorId);
        const done = executeAgreementCall({
          ...input,
          state: {
            ...after,
            agreements: {
              ...after.agreements!,
              agreements: { ...after.agreements!.agreements, [offer.id]: offer },
            },
          },
          actorId: personOfParty(state.world, signed),
          name: 'agreements.respond',
          args: { ref: offer.id, answer: 'accept' },
          requestId: `${requestId}:signed`,
        });
        effects = mergeStepEffects(effects, done.effects);
      }
      const sale = courtSaleOfCase(applyOpenSocietyEffects(state, effects), manifest, ref);
      return {
        data: {
          ref,
          status: 'ruled',
          ...(d.transfers.length === 0
            ? {}
            : { paid: transferLines(state, manifest, d.transfers, actorId) }),
          ...(d.fee === undefined ? {} : { fee: borneLine(state, manifest, d.fee, actorId) }),
          ...(terms === undefined ? {} : { signed: `${d.signed} 当场生效，${terms}` }),
          ...(sale === undefined ? {} : { sale }),
        },
        effects,
      };
    }
    default:
      throw new ToolRefusal('unknown-agreement-command');
  }
}

/**
 * An employ leg names where the work is, and the offer which firm it is for (absent: the one that
 * does business there); refused when the employer does not run it. The job is the one the two agree on.
 */
function employingFirm(
  state: OpenSocietyState,
  legs: readonly AgreementLeg[],
  actorId: string,
  named: string | undefined,
): readonly AgreementLeg[] {
  const employ = legs.find((leg) => leg.kind === 'employ');
  if (employ === undefined || employ.kind !== 'employ') return legs;
  // The employer is the leg's `from`: the proposer offering a job, or the owner an applicant asks.
  const firm = Object.values(state.world.enterprises).find(
    (e) =>
      e.status !== 'closed' &&
      (named === undefined
        ? e.enterpriseId === employ.enterpriseId || e.placeId === employ.enterpriseId
        : e.enterpriseId === named) &&
      e.ownerAgentId === employ.from,
  );
  if (firm === undefined)
    throw new ToolRefusal(
      employ.from === actorId
        ? refusal('agreement:employ-at-a-firm-you-run')
        : refusal('agreement:apply-at-a-firm-they-run'),
      { place: employ.enterpriseId },
    );
  // A public post's name is the town's, and so is its pay.
  if (
    employ.occupation !== firm.occupationName &&
    Object.hasOwn(state.world.publicLabor?.configuration.occupationWages ?? {}, employ.occupation)
  )
    throw new ToolRefusal(refusal('job-named-as-a-public-post', { occupation: employ.occupation }));
  return legs.map((leg) =>
    leg.kind === 'employ' ? { ...leg, enterpriseId: firm.enterpriseId } : leg,
  );
}

/** Whether a claim cites wages the filer earned and was not paid (`wage:<claim>`). */
function citesUnpaidWages(state: OpenSocietyState, subject: CaseSubject, filerId: string): boolean {
  if (subject.kind !== 'wrong') return false;
  const cited = new Set(subject.refs);
  return Object.values(state.world.enterprises).some((firm) =>
    Object.values(firm.earnedPayroll?.claims ?? {}).some(
      (claim) =>
        claim.actorId === filerId && cited.has(`wage:${claim.id}`) && unpaidEarnedCents(claim) > 0,
    ),
  );
}

/**
 * Who provides and who pays in a deal either may propose: each side is the person, or the firm of
 * theirs they were named with. A firm nobody named is not in it.
 */
function dealSides(
  state: OpenSocietyState,
  me: string,
  them: string,
  args: Readonly<Record<string, unknown>>,
): { readonly providerId: string; readonly payerId: string } {
  const side = args.side;
  if (side !== 'provide' && side !== 'pay') throw new ToolRefusal('agreement:side');
  const account = (personId: string, named: string | undefined): string => {
    if (named === undefined || named === personId) return personId;
    if (partyIdsFor(state, personId).includes(named)) return named;
    const firms = firmAccountsOf(state, [personId]).map((id) => {
      const firm = state.world.enterprises[parseEnterprisePartyId(id)!]!;
      return `${firm.name}（${firm.enterpriseId}）`;
    });
    throw new ToolRefusal(
      refusal('agreement:not-their-firm', { whose: personId === me ? 'mine' : 'theirs', firms }),
    );
  };
  const mine = account(me, optional(args, 'mine'));
  const theirs = account(them, optional(args, 'theirs'));
  return side === 'provide'
    ? { providerId: mine, payerId: theirs }
    : { providerId: theirs, payerId: mine };
}
