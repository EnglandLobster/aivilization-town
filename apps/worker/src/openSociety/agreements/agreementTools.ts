/**
 * `agreements-v1` (gen2): the resident commands of the Agreement / Obligation / Case context.
 *
 * Decisions are the domain's (`@aivilization/agreements`); this adapter reads arguments through the
 * human-units port, numbers records with short ids (A12, A12.2, C3), and settles what moves money,
 * goods or rights through the town's own commands in the same commit (`settlement.ts`), so the
 * ledger stays conserved and a refusal anywhere leaves nothing committed.
 */
import { refusal } from '@aivilization/sim-core';
import {
  answerCase,
  creditorActs,
  debtorSettles,
  disputedSubject,
  enforceSecurity,
  fileCase,
  instantiateTemplate,
  proposeAgreement,
  respondToAgreement,
  ruleCase,
  withdrawAgreement,
  withdrawCase,
  obligationFulfilled,
  type AgreementEvent,
  type AgreementLeg,
  type AgreementsState,
  type CaseRemedy,
  type CaseSubject,
  type Decision,
  type Obligation,
} from '@aivilization/agreements';
import {
  enterpriseMayOperate,
  isStateOwnedEnterprise,
  unpaidEarnedCents,
} from '@aivilization/enterprise';
import { parseEnterprisePartyId, type TownDefinition } from '@aivilization/world';
import { ToolRefusal } from '../arguments';
import { acceptRefusal } from '../lifeCourse/legalCapacity';
import { validateRoutineSpec } from '../routines/routineTools';
import { PUBLIC_CREDITOR } from '../housing/publicRent';
import { placesMeant } from '../body/bodyIntent';
import { stableJson } from '../jsonCommitments';
import type { ToolExecution } from '../informationTools';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { readCents, readQuantity, readTime } from '../units/humanUnits';
import {
  agreementRulesOf,
  courtJudgeOf,
  dayLengthOf,
  partyIdsFor,
  townHasCourt,
  townRepresentativeOf,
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
  describeRecord,
  legTexts,
  listFor,
  offeredTerms,
  openedObligationLines,
  performedLine,
} from './agreementViews';
import { nextAgreementId, nextCaseId } from './agreementIds';
import {
  enforcementEffects,
  isMigrantWalletParty,
  mergeStepEffects,
  migrantWageSettlementEffects,
  propertyFacts as propertyFactEffects,
  performObligation,
  settleLegs,
  settleTransfers,
  withSecurityReleases,
  type SettlementPorts,
} from './settlement';
import { applyOpenSocietyEffects } from '../state';
import { courtShareTransferFact } from '@aivilization/world';
import { townSpendable } from './townDebt';

/** The party id `actorId` may act for: themselves, an enterprise they manage, or the town public account as its representative. */
function partyActorFor(
  state: OpenSocietyState,
  actorId: string,
  partyId: string,
): string | undefined {
  if (partyId === actorId) return partyId;
  if (partyId === PUBLIC_CREDITOR)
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
    enterpriseMayOperate(enterprise, actorId, 'trade')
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

/** A leg the resident wrote, sides as me/them, amounts in 元, due as a town time. */
function writtenLeg(
  state: OpenSocietyState,
  raw: unknown,
  index: number,
  me: string,
  them: string,
  now: number,
  dayLengthMs: number,
): AgreementLeg {
  const at = `leg-${index + 1}`;
  if (!isRecord(raw)) throw new ToolRefusal(`${at}:must-be-an-object`);
  if (raw.kind === 'act') {
    if (
      raw.operation !== 'partnership.dissolve' ||
      !isRecord(raw.payload) ||
      typeof raw.payload.partnershipId !== 'string' ||
      raw.payload.partnershipId.trim() === ''
    )
      throw new ToolRefusal(`${at}:unsupported-act`);
    const summary =
      typeof raw.summary === 'string' && raw.summary.trim() !== ''
        ? raw.summary.trim()
        : `办理 ${raw.operation}`;
    return {
      kind: 'act',
      by: me,
      operation: raw.operation,
      payload: { partnershipId: raw.payload.partnershipId.trim() },
      summary,
    };
  }
  const payEvery = raw.kind === 'pay-every' || raw.kind === 'payEvery';
  const partyRef = (value: unknown): string | undefined => {
    if (value === 'me') return me;
    if (value === 'them') return them;
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
  };
  const from = payEvery
    ? partyRef(raw.from)
    : raw.from === 'me'
      ? me
      : raw.from === 'them'
        ? them
        : undefined;
  if (from === undefined) throw new ToolRefusal(`${at}:from-is-me-or-them`);
  const to = payEvery ? partyRef(raw.to ?? (from === them ? me : them)) : from === me ? them : me;
  if (to === undefined) throw new ToolRefusal(`${at}:to-is-me-them-or-a-party`);
  const due =
    raw.due === undefined || raw.due === null || raw.due === ''
      ? undefined
      : readTime(raw.due, now, dayLengthMs);
  if (raw.due !== undefined && raw.due !== null && raw.due !== '' && due === undefined)
    throw new ToolRefusal(refusal('due-unreadable'), {
      example: '第 3 天 18:00 / 3 天后 / 明天 9:00',
    });
  const dueField = due === undefined ? {} : { due };
  if (raw.kind === 'pay') {
    const amountCents = readCents(raw.amount);
    if (amountCents === undefined)
      throw new ToolRefusal(`${at}:amount-in-yuan`, { example: '500 元' });
    return { kind: 'pay', from, to, amountCents, ...dueField };
  }
  if (raw.kind === 'deliver') {
    const quantity = readQuantity(raw.quantity);
    if (typeof raw.commodity !== 'string' || quantity === undefined)
      throw new ToolRefusal(`${at}:commodity-and-quantity`);
    return { kind: 'deliver', from, to, commodity: raw.commodity, quantity, ...dueField };
  }
  if (payEvery) {
    const enterpriseIdOf = (partyId: string): string | undefined => {
      const prefixed = parseEnterprisePartyId(partyId);
      if (prefixed !== undefined) return prefixed;
      return state.world.agents[partyId] === undefined &&
        state.world.enterprises[partyId] !== undefined
        ? partyId
        : undefined;
    };
    const knownParty = (partyId: string): boolean => {
      if (partyId === PUBLIC_CREDITOR || state.world.agents[partyId] !== undefined) return true;
      const enterpriseId = enterpriseIdOf(partyId);
      return (
        enterpriseId !== undefined && state.world.enterprises[enterpriseId]?.status === 'active'
      );
    };
    if (!knownParty(from)) throw new ToolRefusal(`${at}:unknown-party`, { party: from });
    if (!knownParty(to)) throw new ToolRefusal(`${at}:unknown-party`, { party: to });
    const canonicalParty = (partyId: string): string => {
      const enterpriseId = enterpriseIdOf(partyId);
      return enterpriseId === undefined ? partyId : `enterprise:${enterpriseId}`;
    };
    // Every non-resident account named by a leg must be represented by one of the two signers
    // (the proposer or the counterparty who accepts): the manager/controller of the enterprise,
    // or the town representative for `public`.
    const mayBind = (partyId: string): boolean => {
      if (partyId === me || partyId === them) return true;
      if (partyId === PUBLIC_CREDITOR)
        return (
          townRepresentativeOf(state.world) === me || townRepresentativeOf(state.world) === them
        );
      const enterpriseId = enterpriseIdOf(partyId);
      if (enterpriseId === undefined) return false;
      const enterprise = state.world.enterprises[enterpriseId];
      return (
        enterprise !== undefined &&
        enterprise.status === 'active' &&
        (enterpriseMayOperate(enterprise, me, 'trade') ||
          enterpriseMayOperate(enterprise, them, 'trade'))
      );
    };
    const boundFrom = canonicalParty(from);
    const boundTo = canonicalParty(to);
    if (!mayBind(boundFrom) || !mayBind(boundTo)) throw new ToolRefusal(refusal('from-not-yours'));
    const amountCents = readCents(raw.amount);
    if (amountCents === undefined)
      throw new ToolRefusal(`${at}:amount-in-yuan`, { example: '500 元' });
    const everyRaw = raw.everyDays ?? raw.every;
    const everyDays = readQuantity(everyRaw);
    if (everyDays === undefined)
      throw new ToolRefusal(`${at}:pay-every-everyDays`, { example: { everyDays: 7 } });
    const everyMs = Math.round(everyDays * dayLengthMs);
    if (!Number.isSafeInteger(everyMs) || everyMs < 3_600_000)
      throw new ToolRefusal(`${at}:pay-every-period`);
    const startRaw = raw.start ?? raw.firstDue ?? raw.due;
    const start = startRaw === undefined ? undefined : readTime(startRaw, now, dayLengthMs);
    if (start === undefined)
      throw new ToolRefusal(`${at}:pay-every-start`, {
        example: '第 3 天 18:00 / 3 天后 / 明天 9:00',
      });
    const untilRaw = raw.until ?? raw.end;
    const until =
      untilRaw === undefined || untilRaw === null || untilRaw === ''
        ? undefined
        : readTime(untilRaw, now, dayLengthMs);
    if (untilRaw !== undefined && untilRaw !== null && untilRaw !== '' && until === undefined)
      throw new ToolRefusal(refusal('pay-every-needs-an-end'), { example: '第 60 天 18:00' });
    const countRaw = raw.count;
    let count: number | undefined;
    if (countRaw !== undefined && countRaw !== null && countRaw !== '') {
      const parsed = typeof countRaw === 'number' ? countRaw : Number(countRaw);
      if (!Number.isSafeInteger(parsed) || parsed < 1)
        throw new ToolRefusal(`${at}:pay-every-count`, { example: 6 });
      count = parsed;
    }
    return {
      kind: 'pay-every',
      from: boundFrom,
      to: boundTo,
      amountCents,
      everyMs,
      start,
      ...(until === undefined ? {} : { until }),
      ...(count === undefined ? {} : { count }),
    };
  }
  if (raw.kind === 'deed') {
    if (typeof raw.text !== 'string' || due === undefined)
      throw new ToolRefusal(`${at}:a-deed-needs-text-and-due`);
    return { kind: 'deed', from, to, text: raw.text, due };
  }
  if (raw.kind === 'habit') {
    if (!isRecord(raw.habit) || typeof raw.habit.kind !== 'string')
      throw new ToolRefusal(`${at}:a-habit-leg-names-the-habit`, {
        example: {
          kind: 'commute-work',
          occupationName: '帮厨',
          placeId: 'noodle-shop',
          leaveAt: '08:00',
          workUntil: '14:00',
        },
      });
    const summary =
      typeof raw.text === 'string' && raw.text.trim() !== ''
        ? raw.text.trim()
        : `习惯 ${raw.habit.kind}`;
    return { kind: 'habit', from, to, spec: raw.habit, summary };
  }
  if (raw.kind === 'pledge') {
    if (typeof raw.property === 'string' && raw.property.trim() !== '')
      return {
        kind: 'pledge',
        from,
        to,
        asset: { kind: 'property', propertyId: raw.property.trim() },
      };
    const quantity = readQuantity(raw.quantity);
    if (typeof raw.commodity !== 'string' || quantity === undefined)
      throw new ToolRefusal(`${at}:a-pledge-names-goods-or-a-property`);
    return {
      kind: 'pledge',
      from,
      to,
      asset: { kind: 'goods', commodity: raw.commodity, quantity },
    };
  }
  throw new ToolRefusal(`${at}:kind-is-pay-deliver-deed-pledge-habit-or-pay-every`);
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
    const v = raw[p.name];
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

function remediesOf(raw: unknown, now: number, dayLengthMs: number): CaseRemedy[] {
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
      case 'share-transfer':
        return {
          kind: 'share-transfer',
          propertyId: id('property'),
          from: id('from'),
          to: id('to'),
          amountCents: cents(),
        };
      case 'discharge':
        return { kind: 'discharge', obligationId: id('obligation') };
      case 'dismiss':
        return { kind: 'dismiss' };
      default:
        throw new ToolRefusal(`${at}:kind`, {
          kinds: [
            'transfer',
            'fine',
            'judgment-obligation',
            'discharge',
            'dismiss',
            'share-transfer',
          ],
        });
    }
  });
}

const withAgreementEvents = (
  effects: OpenSocietyEffects,
  events: readonly AgreementEvent[],
): OpenSocietyEffects => ({
  ...effects,
  agreementEvents: [...(effects.agreementEvents ?? []), ...events],
});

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

/** One agreements-v1 call; a commit that closed the last secured obligation releases its right. */
export function executeAgreementTool(input: AgreementToolInput): ToolExecution {
  const out = executeAgreementCall(input);
  if (out.effects.agreementEvents === undefined) return out;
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
  const performed = (obligation: Obligation, by: 'debtor' | 'creditor'): ToolExecution => {
    const { effects, paid } = performObligation({
      state,
      manifest,
      ports,
      obligation,
      by,
      graceMs: rules.graceMs,
      requestId,
    });
    return {
      data: {
        ref: obligation.id,
        status: 'fulfilled',
        did: performedLine(state, manifest, obligation, paid, actorId),
      },
      effects,
    };
  };
  switch (name) {
    case 'agreements.list':
      return { data: listFor(state, manifest, definition, ports.policies, actorId), effects: {} };
    case 'agreements.read':
      return {
        data: describeRecord(state, manifest, ports.policies, actorId, str(args, 'ref')),
        effects: {},
      };
    case 'agreements.propose': {
      const to = str(args, 'to');
      if (state.world.agents[to] === undefined || state.residents[to] === undefined)
        throw new ToolRefusal(refusal('agreement:unknown-resident'), { to });
      const templateId = optional(args, 'template');
      let legs: readonly AgreementLeg[];
      let canonicalTemplateId: string | undefined;
      if (templateId !== undefined) {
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
        if (template.legs.some((leg) => 'repeat' in leg && leg.repeat !== undefined))
          assertRepeat(values);
        const filled = instantiateTemplate(
          template,
          {
            proposerId: actorId,
            counterpartyId: to,
            ...(template.eitherSide === true ? dealSides(state, template, actorId, to, args) : {}),
          },
          values,
          dayLengthMs,
        );
        if ('missing' in filled)
          throw new ToolRefusal('agreement:template-values-missing', {
            missing: filled.missing,
            // Every value the template takes, by name and meaning (round 3: residents wrote the
            // words of their offer, unitPrice, hours, when, and were told only what was missing).
            values: Object.fromEntries(template.parameters.map((p) => [p.name, p.label])),
            example: template.example,
          });
        legs = employingFirm(state, filled.legs, actorId).map((leg) => workplaceOf(state, leg));
      } else {
        if (!Array.isArray(args.legs)) throw new ToolRefusal('agreement:template-or-legs');
        legs = args.legs.map((leg, i) => writtenLeg(state, leg, i, actorId, to, at, dayLengthMs));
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
        if (leg.kind === 'act') {
          ports.performAct({
            state,
            proposerId: actorId,
            counterpartyId: to,
            agreementId: 'trial',
            operation: leg.operation,
            payload: leg.payload,
            requestId: `${requestId}:trial`,
          });
        }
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
      const cannotSign = acceptRefusal(state, to, legs);
      if (cannotSign !== undefined)
        throw new ToolRefusal(refusal('agreement:counterparty-cannot-sign'), {
          ...cannotSign.data,
        });
      // The same offer to the same person still waiting for their answer is that offer: a second
      // copy only makes them answer twice (live run 4: 13 of 112 offers repeated an earlier one).
      const waiting = agreements.openAgreements
        .map((id) => agreements.agreements[id]!)
        .find(
          (a) =>
            a.proposerId === actorId &&
            a.counterpartyId === to &&
            a.status === 'open' &&
            stableJson(a.legs) === stableJson(legs),
        );
      if (waiting !== undefined)
        return {
          data: {
            proposed: waiting.id,
            status: 'waiting-for-their-answer',
            already: 'same-offer-waiting',
            note: `你已经提过同样的约（${waiting.id}），对方还没答复，这次没有再发。`,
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
      const counterOf = optional(args, 'counter');
      const d = decided(
        proposeAgreement({
          state: agreements,
          rules,
          id: nextAgreementId(agreements),
          at,
          proposerId: actorId,
          counterpartyId: to,
          text: str(args, 'text'),
          legs,
          ...(canonicalTemplateId === undefined ? {} : { templateId: canonicalTemplateId }),
          ...(expiresAt === undefined ? {} : { expiresAt }),
          ...(arbitratorId === undefined ? {} : { arbitratorId }),
          ...(counterOf === undefined ? {} : { counterOf }),
        }),
      );
      return {
        data: {
          proposed: d.agreement.id,
          status: 'waiting-for-their-answer',
          terms: offeredTerms(state, manifest, ports.policies, legs, actorId),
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
          : (partyActorFor(state, actorId, pending.counterpartyId) ?? actorId);
      const d = decided(
        respondToAgreement({
          state: agreements,
          rules,
          agreementId: respondRef,
          actorId: respondingParty,
          accept,
          at,
        }),
      );
      // What the clock will settle later, said now from this resident's side ("不用再给").
      const later = accept
        ? openedObligationLines(state, manifest, ports.policies, d.events, actorId)
        : [];
      const laterData = later.length === 0 ? {} : { later };
      if (!accept || d.immediate.length === 0)
        return {
          data: { ref: d.agreement.id, status: d.agreement.status, ...laterData },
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
        counterpartyId: d.agreement.counterpartyId,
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
      const settlingActor =
        debtorObligation === undefined
          ? actorId
          : (partyActorFor(state, actorId, debtorObligation.debtorId) ?? actorId);
      const d = decided(
        debtorSettles({ state: agreements, obligationId: settleRef, actorId: settlingActor, at }),
      );
      const o = d.obligation;
      if (o.content.kind === 'money' && isMigrantWalletParty(state, o.creditorId)) {
        const paid = migrantWageSettlementEffects({ state, manifest, obligation: o, requestId });
        if (paid === undefined) throw new ToolRefusal(refusal('not-enough-money'));
        return {
          data: { ref: o.id, status: 'fulfilled' },
          effects: mergeStepEffects(
            { agreementEvents: [obligationFulfilled(o, at, 'debtor')] },
            paid,
          ),
        };
      }
      return performed(o, 'debtor');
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
        if (against !== PUBLIC_CREDITOR && state.world.agents[against] === undefined)
          throw new ToolRefusal(refusal('case:unknown-respondent'));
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
      const forTown = filerId === PUBLIC_CREDITOR;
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
          court: townHasCourt(state.world),
          feeCents: state.world.treasury === undefined ? 0 : terms.filingFee,
          feeLater:
            filerId === PUBLIC_CREDITOR ||
            forStateOwned ||
            citesUnpaidWages(state, subject, filerId),
        }),
      );
      const effects: OpenSocietyEffects = { agreementEvents: d.events };
      const { fee } = d.case;
      const data = {
        case: d.case.id,
        ...judgeData(d.case),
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
      const d = decided(
        ruleCase({
          state: agreements,
          rules,
          caseId: ref,
          actorId,
          text: str(args, 'text'),
          remedies: remediesOf(args.remedies, at, dayLengthMs),
          at,
          // The town pays from its treasury, up to what an installment may take (town-debt-v1);
          // the rest becomes the town's judgment debt, paid in installments.
          available: (id) =>
            id === PUBLIC_CREDITOR
              ? townSpendable(state, definition)
              : (state.world.agents[id]?.balance ??
                state.world.enterprises[parseEnterprisePartyId(id) ?? id]?.balance ??
                0),
          ...(state.world.treasury === undefined ? {} : { treasuryId: PUBLIC_CREDITOR }),
          ...courtJudgeFor(state.world, agreements.cases[ref]),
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
      // A court-ordered buyout: the share moves in the same commit as its price.
      for (const [index, order] of d.shareOrders.entries()) {
        const running = applyOpenSocietyEffects(state, effects);
        const fact = courtShareTransferFact({
          projection: running.world,
          propertyId: order.propertyId,
          fromId: order.from,
          toId: order.to,
          at,
        });
        if (!fact.accepted) throw new ToolRefusal(fact.reason);
        effects = mergeStepEffects(
          effects,
          propertyFactEffects(running, manifest, `${requestId}:share-${index}`, fact.facts),
        );
      }
      return {
        data: {
          ref,
          status: 'ruled',
          ...(d.transfers.length === 0
            ? {}
            : { paid: transferLines(state, manifest, d.transfers, actorId) }),
          ...(d.fee === undefined ? {} : { fee: borneLine(state, manifest, d.fee, actorId) }),
          ...(d.shareOrders.length === 0 ? {} : { shares: d.shareOrders }),
        },
        effects,
      };
    }
    default:
      throw new ToolRefusal('unknown-agreement-command');
  }
}

export { withAgreementEvents };

/**
 * An employ leg names the place its firm does business at (or the firm): the firm there that the
 * proposer runs (refused when they run none there). The worker joins it in the firm's own trade,
 * so the employ leg and the shift habit name that trade.
 */
function employingFirm(
  state: OpenSocietyState,
  legs: readonly AgreementLeg[],
  actorId: string,
): readonly AgreementLeg[] {
  const employ = legs.find((leg) => leg.kind === 'employ');
  if (employ === undefined || employ.kind !== 'employ') return legs;
  // The employer is the leg's `from`: the proposer offering a job, or the owner an applicant asks.
  const firm = Object.values(state.world.enterprises).find(
    (e) =>
      e.status !== 'closed' &&
      (e.enterpriseId === employ.enterpriseId || e.placeId === employ.enterpriseId) &&
      e.ownerAgentId === employ.from,
  );
  if (firm === undefined)
    throw new ToolRefusal(
      employ.from === actorId
        ? refusal('agreement:employ-at-a-firm-you-run')
        : refusal('agreement:apply-at-a-firm-they-run'),
      { place: employ.enterpriseId },
    );
  return legs.map((leg) =>
    leg.kind === 'employ'
      ? { ...leg, enterpriseId: firm.enterpriseId, occupation: firm.occupationName }
      : leg.kind === 'habit' && leg.spec.kind === 'commute-work'
        ? { ...leg, spec: { ...leg.spec, occupationName: firm.occupationName } }
        : leg,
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

type EitherSideTemplate = { readonly betweenFirms?: true };

/**
 * Who provides and who pays in a deal either may propose. Between firms it is their accounts: the
 * one firm a person runs, the person when they run none; of several, the one that was named.
 */
function dealSides(
  state: OpenSocietyState,
  template: EitherSideTemplate,
  me: string,
  them: string,
  args: Readonly<Record<string, unknown>>,
): { readonly providerId: string; readonly payerId: string } {
  const side = args.side;
  if (side !== 'provide' && side !== 'pay') throw new ToolRefusal('agreement:side');
  const account = (personId: string, named: string | undefined): string => {
    if (template.betweenFirms !== true) return personId;
    const firms = partyIdsFor(state, personId).filter((id) => parseEnterprisePartyId(id));
    const listed = (ids: readonly string[]) =>
      ids.map((id) => {
        const firm = state.world.enterprises[parseEnterprisePartyId(id)!]!;
        return `${firm.name}（${firm.enterpriseId}）`;
      });
    const whose = personId === me ? 'mine' : 'theirs';
    if (named !== undefined) {
      const chosen = firms.find((id) => parseEnterprisePartyId(id) === named);
      if (chosen !== undefined) return chosen;
      throw new ToolRefusal(refusal('agreement:not-their-firm', { whose, firms: listed(firms) }));
    }
    if (firms.length > 1)
      throw new ToolRefusal(refusal('agreement:which-firm', { whose, firms: listed(firms) }));
    return firms[0] ?? personId;
  };
  const mine = account(me, optional(args, 'asEnterprise'));
  const theirs = account(them, optional(args, 'theirEnterprise'));
  return side === 'provide'
    ? { providerId: mine, payerId: theirs }
    : { providerId: theirs, payerId: mine };
}

/** Several times needs how often as well; once needs neither. */
function assertRepeat(values: Readonly<Record<string, number | string>>): void {
  const { everyDays, count } = values;
  if ((everyDays === undefined) === (count === undefined) || count === 1) return;
  throw new ToolRefusal(refusal('agreement:repeat-needs-both'));
}

/** Paid work is done somewhere: at the one shop of whoever pays for it, unless it was said. */
function workplaceOf(state: OpenSocietyState, leg: AgreementLeg): AgreementLeg {
  if (leg.kind !== 'deed' || leg.priceCents === undefined || leg.placeId !== undefined) return leg;
  const places = partyIdsFor(state, leg.to).flatMap((id) => {
    const firm = state.world.enterprises[parseEnterprisePartyId(id) ?? ''];
    return firm?.placeId === undefined ? [] : [firm.placeId];
  });
  const [placeId, ...others] = new Set(places);
  if (placeId === undefined || others.length > 0) throw new ToolRefusal(refusal('agreement:where'));
  return { ...leg, placeId };
}
