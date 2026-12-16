/**
 * `agreements-v1` (gen2): the resident commands of the Agreement / Obligation / Case context.
 *
 * Decisions are the domain's (`@aivilization/agreements`); this adapter reads arguments through the
 * human-units port, numbers records with short ids (A12, A12.2, C3), and settles what moves money,
 * goods or rights through the town's own commands in the same commit (`settlement.ts`), so the
 * ledger stays conserved and a refusal anywhere leaves nothing committed.
 */
import {
  answerCase,
  creditorActs,
  debtorSettles,
  enforceSecurity,
  fileCase,
  instantiateTemplate,
  proposeAgreement,
  respondToAgreement,
  ruleCase,
  withdrawAgreement,
  withdrawCase,
  type AgreementEvent,
  type AgreementLeg,
  type AgreementsState,
  type CaseRemedy,
  type CaseSubject,
  type Decision,
} from '@aivilization/agreements';
import { enterpriseMayOperate, isStateOwnedEnterprise } from '@aivilization/enterprise';
import { parseEnterprisePartyId, type TownDefinition } from '@aivilization/world';
import { ToolRefusal } from '../arguments';
import { acceptRefusal } from '../lifeCourseV2/legalCapacity';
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
  townHasCourt,
  townRepresentativeOf,
} from './agreementPolicy';

/** Who hears a filed case: its judge, or that it waits for the court's seat to be filled. */
function judgeData(c: { readonly judgeId?: string; readonly judgeKind: string }) {
  return c.judgeId === undefined
    ? { judgeKind: c.judgeKind, waitsForJudge: '镇上法官的位子眼下空着；选出法官后由他审理' }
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
  APPEAL_USAGE_TEXT,
  COURT_REMEDY_SHAPES,
  courtFactsFor,
  describeRecord,
  listFor,
  openedObligationLines,
} from './agreementViews';
import { nextAgreementId, nextCaseId } from './agreementIds';
import {
  enforcementEffects,
  isMigrantWalletParty,
  mergeStepEffects,
  migrantWageSettlementEffects,
  propertyFacts as propertyFactEffects,
  settleLegs,
  settleTransfers,
  withSecurityReleases,
  type SettlementPorts,
} from './settlement';
import { applyOpenSocietyEffects } from '../state';
import { courtShareTransferFact } from '@aivilization/world';
import { townSpendable } from './townDebt';
import { g2Enabled } from '../g2FeatureSelection';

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
    throw new ToolRefusal(`${at}:due-unreadable`, {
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
    if (!mayBind(boundFrom) || !mayBind(boundTo))
      throw new ToolRefusal(`${at}:from-not-yours`, {
        note: '只有当事双方本人、所管企业的管事人或镇长代表可以约定用那个账户收付。',
      });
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
      throw new ToolRefusal(`${at}:pay-every-until`, { example: '第 60 天 18:00' });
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
      throw new ToolRefusal(`template-value-unreadable:${p.name}`, {
        label: p.label,
        example: template.example,
      });
    values[p.name] = read;
  }
  return values;
}

function remediesOf(raw: unknown, now: number, dayLengthMs: number): CaseRemedy[] {
  if (!Array.isArray(raw)) throw new ToolRefusal('remedies-required');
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
        if (dueAt === undefined) throw new ToolRefusal(`${at}:due-unreadable`);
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

/** Structured court guidance (correct words + the resident's selectable refs) for a refusal. */
function courtRefusalAdvice(
  input: AgreementToolInput,
  error: ToolRefusal,
): Readonly<Record<string, unknown>> | undefined {
  const facts = courtFactsFor(input.state, input.manifest, input.actorId);
  const base: Record<string, unknown> =
    facts === undefined
      ? {}
      : {
          ...(facts.judgeId === undefined ? {} : { judgeId: facts.judgeId }),
          ...(facts.canRule.length === 0 ? {} : { canRule: facts.canRule }),
          ...(facts.waitingAnswer.length === 0 ? {} : { waitingAnswer: facts.waitingAnswer }),
          ...(facts.yourOpenCases.length === 0 ? {} : { openCases: facts.yourOpenCases }),
          ...(facts.fileOptions.length === 0 ? {} : { fileOptions: facts.fileOptions }),
        };
  const reason = error.reason;
  if (input.name === 'cases.file') {
    const specific =
      reason === 'claim-required' || reason === 'case:claim'
        ? '起诉要写 text：发生了什么、你要法官怎么判。'
        : reason === 'case:unknown-agreement' || reason === 'case:agreement-not-in-force'
          ? '这个约定/义务号不存在、还没生效或已结束；fileOptions（或政务 App 的起诉项）里才是你现在能起诉的义务，不要照抄旧编号。'
          : reason === 'case:not-a-party'
            ? '你不是这条约定/义务的当事人，不能对它起诉；只能对你是当事人的记录起诉，fileOptions 是欠你且可起诉的义务。'
            : reason === 'case:already-open-on-this-subject'
              ? '这件事已有一个未结案件；先别重复立案，看 openCases 里正在审的案子，等裁决或用 appeal answer/withdraw。'
              : reason === 'case:against-yourself'
                ? 'against 要写对方居民 ID，不能写自己。'
                : reason === 'case:unknown-respondent'
                  ? 'against 写的居民 ID 不在本镇；用档案、【身边所见】或人物卡里的当前 ID。'
                  : reason === 'case:unknown-obligation'
                    ? '这个义务号不存在；fileOptions 里是你当前可起诉的义务。'
                    : reason === 'not-enough-money'
                      ? '你账上现金不够付立案的诉讼费；先攒够再起诉。'
                      : undefined;
    return {
      next: specific === undefined ? APPEAL_USAGE_TEXT : `${specific} ${APPEAL_USAGE_TEXT}`,
      ...base,
    };
  }
  if (input.name === 'cases.answer') {
    const specific =
      reason === 'text-required' || reason === 'case:answer'
        ? '答辩要写 text（你自己的话）。'
        : reason === 'case:not-the-respondent'
          ? '只有这个案子的被告能答辩；等你答辩的案子见 waitingAnswer。'
          : reason === 'case:already-ruled' || reason === 'case:already-withdrawn'
            ? '这个案子已经结束，不能再答辩；看 openCases 里还开着的案子。'
            : reason === 'case:unknown'
              ? '没有这个案号；案号从【待你回应】或政务 App 菜单行取（C1、C2…）。'
              : undefined;
    return {
      next: specific === undefined ? APPEAL_USAGE_TEXT : `${specific} ${APPEAL_USAGE_TEXT}`,
      ...base,
    };
  }
  if (input.name === 'cases.rule') {
    const remedyError =
      reason.startsWith('remedy-') ||
      reason.startsWith('case:remedy') ||
      reason === 'case:remedies' ||
      reason === 'case:dismiss-stands-alone' ||
      reason === 'case:transfer-parties' ||
      reason === 'case:judgment-parties' ||
      reason === 'case:discharge-subject' ||
      reason.startsWith('case:discharge-already-') ||
      reason === 'case:amount' ||
      reason === 'case:share-parties' ||
      reason === 'case:share-buyer-cannot-pay'
        ? `remedies 写法不对：remedies 要 1-6 项，每项一个对象，可选：${COURT_REMEDY_SHAPES.join('；')}。例如 appeal {"action":"rule","ref":"C3","text":"理由","remedies":[{"kind":"dismiss"}]}。`
        : undefined;
    const specific =
      remedyError ??
      (reason === 'case:not-the-judge'
        ? `只有当前在任法官能裁决，且不能审自己是当事人的案子${facts?.judgeId === undefined ? '' : `（现任法官 ${facts.judgeId}）`}；你现在能裁的案子见 canRule。`
        : reason === 'case:already-ruled' || reason === 'case:already-withdrawn'
          ? '这个案子已经裁决/撤回，不能再判；当前待你裁决的案子见 canRule。'
          : reason === 'case:unknown'
            ? '没有这个案号；案号从【待你回应】或政务 App 菜单行取（C1、C2…）。'
            : undefined);
    return {
      next: specific === undefined ? APPEAL_USAGE_TEXT : `${specific} ${APPEAL_USAGE_TEXT}`,
      ...(remedyError === undefined ? {} : { remedyShapes: [...COURT_REMEDY_SHAPES] }),
      ...base,
    };
  }
  if (input.name === 'cases.withdraw') {
    const specific =
      reason === 'case:not-the-filer'
        ? '只有立案的原告能撤回自己的案子；你的未结案件见 openCases。'
        : reason === 'case:already-ruled' || reason === 'case:already-withdrawn'
          ? '这个案子已经结束，不能撤回；你的未结案件见 openCases。'
          : reason === 'case:unknown'
            ? '没有这个案号；案号从【待你回应】或政务 App 菜单行取。'
            : '撤诉用 appeal {"action":"withdraw","ref":"C3"}。';
    return { next: specific, ...base };
  }
  return undefined;
}

function executeAgreementCall(input: AgreementToolInput): ToolExecution {
  try {
    return executeAgreementCallInner(input);
  } catch (error) {
    if (error instanceof ToolRefusal && input.name.startsWith('cases.')) {
      const advice = courtRefusalAdvice(input, error);
      if (advice !== undefined)
        throw new ToolRefusal(error.reason, { ...(error.data ?? {}), ...advice });
    }
    throw error;
  }
}

function executeAgreementCallInner(input: AgreementToolInput): ToolExecution {
  const { state, manifest, definition, actorId, name, args, requestId, ports } = input;
  const agreements = agreementsOf(state);
  const rules = agreementRulesOf(definition, ports.policies);
  const dayLengthMs = dayLengthOf(ports.policies);
  const at = state.world.clock.now;
  const terms = definition.gen2!.agreements!;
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
        throw new ToolRefusal('agreement:unknown-resident', { to });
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
          throw new ToolRefusal('agreement:unknown-template', {
            templates: terms.templates.map((t) => t.id),
          });
        canonicalTemplateId = template.id;
        const filled = instantiateTemplate(
          template,
          { proposerId: actorId, counterpartyId: to },
          templateValues(template, args.values, at, dayLengthMs),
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
        legs = employingFirm(state, filled.legs, actorId);
      } else {
        if (!Array.isArray(args.legs)) throw new ToolRefusal('agreement:template-or-legs');
        legs = args.legs.map((leg, i) => writtenLeg(state, leg, i, actorId, to, at, dayLengthMs));
      }
      if (
        legs.some((leg) => leg.kind === 'pay-every') &&
        !g2Enabled(manifest, 'recurring-payments-v1')
      )
        throw new ToolRefusal('agreement:pay-every-not-enabled');
      // A shift is kept at a place the town knows: a habit with a name or a made-up place would
      // never run (live run 4: shifts "at 镇生猪屠宰点" were accepted and then clashed with the
      // keeper's own habit at county-slaughter). Refused with the places the words may mean.
      for (const leg of legs) {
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
          throw new ToolRefusal('agreement:unknown-place', {
            place: leg.spec.placeId,
            note: 'A shift names the place by its ID (the part in brackets, e.g. county-noodle-shop).',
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
        throw new ToolRefusal('agreement:counterparty-cannot-sign', {
          to,
          why: cannotSign.reason,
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
            note: `You made this same offer as ${waiting.id}; it is still waiting for their answer, so nothing new was sent.`,
          },
          effects: {},
        };
      const expiresText = optional(args, 'expires');
      const expiresAt =
        expiresText === undefined ? undefined : readTime(expiresText, at, dayLengthMs);
      if (expiresText !== undefined && expiresAt === undefined)
        throw new ToolRefusal('agreement:expires-unreadable');
      const arbitratorId = optional(args, 'arbitrator');
      if (arbitratorId !== undefined && state.world.agents[arbitratorId] === undefined)
        throw new ToolRefusal('agreement:unknown-arbitrator');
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
        data: { proposed: d.agreement.id, status: 'waiting-for-their-answer' },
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
          settled: settled.summary,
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
      if (o.content.kind === 'wages')
        throw new ToolRefusal('obligation:wages-are-settled-on-payday', {
          note: 'The town pays the wages the firm owes on each payday; the worker can claim earned wages in 职场 any time.',
        });
      if (o.content.kind === 'money' && isMigrantWalletParty(state, o.creditorId)) {
        const paid = migrantWageSettlementEffects({
          state,
          manifest,
          obligation: o,
          requestId,
        });
        if (paid === undefined) throw new ToolRefusal('not-enough-money');
        return {
          data: { ref: o.id, status: 'fulfilled' },
          effects: mergeStepEffects({ agreementEvents: d.events }, paid),
        };
      }
      const leg: AgreementLeg =
        o.content.kind === 'money'
          ? { kind: 'pay', from: o.debtorId, to: o.creditorId, amountCents: o.content.amountCents }
          : {
              kind: 'deliver',
              from: o.debtorId,
              to: o.creditorId,
              commodity: (o.content as { commodity: string }).commodity,
              quantity: (o.content as { quantity: number }).quantity,
            };
      const settled = settleLegs({
        state,
        manifest,
        legs: [leg],
        agreementId: o.id,
        proposerId: o.debtorId,
        counterpartyId: o.creditorId,
        requestId,
        ports,
        before: { agreementEvents: d.events },
        reason: 'obligation',
      });
      return { data: { ref: o.id, status: 'fulfilled' }, effects: settled.effects };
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
                  if (dueAt === undefined) throw new ToolRefusal('obligation:due-unreadable');
                  return { kind: 'extend' as const, dueAt };
                })()
              : act === 'assign'
                ? (() => {
                    const toId = str(args, 'to');
                    if (state.world.agents[toId] === undefined)
                      throw new ToolRefusal('obligation:unknown-resident');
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
          throw new ToolRefusal('case:unknown-respondent');
        subject = { kind: 'wrong', respondentId: against, refs: cite.map((c) => c.trim()) };
      } else {
        const ref = str(args, 'ref');
        subject =
          agreements.obligations[ref] !== undefined
            ? { kind: 'obligation', id: ref }
            : { kind: 'agreement', id: ref };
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
      const forTown =
        cited !== undefined &&
        (cited.creditorId === PUBLIC_CREDITOR || cited.debtorId === PUBLIC_CREDITOR) &&
        townRepresentativeOf(state.world) === actorId;
      const filerId = forTown ? PUBLIC_CREDITOR : forStateOwned ? cited.creditorId : actorId;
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
        }),
      );
      const fee = terms.filingFee;
      const effects: OpenSocietyEffects = { agreementEvents: d.events };
      if (forTown || forStateOwned)
        return {
          data: { case: d.case.id, ...judgeData(d.case), forTown: true, feeFrom: 'treasury' },
          effects,
        };
      if (fee <= 0 || state.world.treasury === undefined)
        return {
          data: { case: d.case.id, ...judgeData(d.case) },
          effects,
        };
      const paid = settleTransfers({
        state,
        manifest,
        ref: d.case.id,
        reason: 'filing-fee',
        transfers: [{ from: actorId, amountCents: fee }],
        requestId,
        before: effects,
      });
      return {
        data: {
          case: d.case.id,
          ...judgeData(d.case),
          feeCents: fee,
        },
        effects: paid,
      };
    }
    case 'cases.answer': {
      const d = decided(
        answerCase({
          state: agreements,
          caseId: str(args, 'ref'),
          // The town's answer is given by whoever holds the mayor's seat now.
          actorId:
            agreements.cases[str(args, 'ref')]?.respondentId === PUBLIC_CREDITOR &&
            townRepresentativeOf(state.world) === actorId
              ? PUBLIC_CREDITOR
              : actorId,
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
          // The town's case is withdrawn by whoever holds the mayor's seat now.
          actorId:
            filed?.filerId === PUBLIC_CREDITOR && townRepresentativeOf(state.world) === actorId
              ? PUBLIC_CREDITOR
              : actorId,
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
              : (state.world.agents[id]?.balance ?? 0),
          treasury: state.world.treasury !== undefined,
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
          moved: d.transfers.length,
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
        ? 'agreement:employ-at-a-firm-you-run'
        : 'agreement:apply-at-a-firm-they-run',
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
