import type { CourtCase, CourtRemedy, PublicAction } from '@aivilization/governance';
import {
  residentCourtCommand,
  type WorldCommandPolicies,
  type WorldProjection,
} from '@aivilization/world';
import { numberArg, stringArg, ToolRefusal } from './arguments';
import type { ToolExecution } from './informationTools';
import { digest } from './journal';
import { executePublicGovernanceTool } from './publicGovernanceTools';
import type { OpenSocietyManifest, OpenSocietyState } from './types';

/**
 * town-courts-v1 through the resident surface: filing and answering are a resident's own commit; a
 * ruling is the judge's office act (`governance act` with `rule-case`), offered here as `courts rule`
 * so the judge need not write the action JSON. Reads list cases newest first and show one case in
 * full; nothing is scored or summarised.
 */
const read = (id: string) => `town courts read --id ${id}`;
function judgeOffice(world: WorldProjection, actorId?: string) {
  const o = world.publicGovernance?.authority.offices;
  const judges = o?.offices.filter((x) => x.actions.includes('rule-case')) ?? [];
  return (
    judges.find((x) => actorId !== undefined && o!.seats[x.id]?.holder?.residentId === actorId) ??
    judges[0]
  );
}
function rulingView(world: WorldProjection, c: CourtCase) {
  const r = c.ruling;
  if (!r) return null;
  const act = world.publicGovernance?.authority.offices?.acts[r.actId];
  return {
    ...r,
    ...(act?.text === undefined ? {} : { reasons: act.text }),
    reversed:
      act?.status === 'invalidated'
        ? { byDecision: act.invalidatedByProposal, note: 'Money already moved was not returned.' }
        : false,
  };
}
function caseLine(world: WorldProjection, c: CourtCase) {
  return {
    id: c.id,
    filerId: c.filerId,
    respondentId: c.respondentId,
    record: c.record,
    status: c.status,
    revision: c.revision,
    filedAt: c.filedAt,
    ...(c.status === 'pending' ? { lapsesAt: c.lapsesAt } : { closedAt: c.closedAt }),
    answered: c.answer !== undefined,
    remedy: c.ruling?.remedy.kind ?? null,
    reversed: rulingView(world, c)?.reversed ?? false,
    readWith: read(c.id),
  };
}
function caseFull(world: WorldProjection, c: CourtCase) {
  return {
    ...caseLine(world, c),
    claim: c.claim,
    remedySought: c.remedySought,
    answer: c.answer ?? null,
    fee: c.fee,
    lapsesAt: c.lapsesAt,
    ruling: rulingView(world, c),
    provenance:
      'claim-answer-and-reasons-are-attributed-words; record-and-ruling-are-committed-facts',
    recordWith: `town ${c.record.kind === 'payment-request' ? 'payments' : `${c.record.kind}s`} read --id ${c.record.id} (its parties)`,
  };
}

/**
 * A generation-2 town has no separate court: its cases are agreements-v1 cases heard by the named
 * arbitrator or the elected judge, filed and ruled with `appeal`. A resident (often the judge)
 * who looks for them under `courts` is shown those cases instead of a dead end.
 */
function agreementCourtFallback(
  s: OpenSocietyState,
  actorId: string,
  name: string,
  args: Record<string, unknown>,
): ToolExecution {
  const ag = s.agreements;
  if (!ag) throw new ToolRefusal('courts-not-enabled');
  const line = (c: (typeof ag.cases)[string]) => ({
    id: c.id,
    filerId: c.filerId,
    respondentId: c.respondentId,
    status: c.status,
    filedAt: c.filedAt,
    answered: c.answer !== undefined,
    judge: c.judgeKind === 'arbitrator' ? (c.judgeId ?? null) : (c.judgeId ?? 'town judge'),
  });
  if (name === 'courts.cases') {
    const only = stringArg(args, 'residentId') || undefined;
    const pending = stringArg(args, 'status') === 'pending';
    const all = Object.values(ag.cases)
      .filter((c) => (only ? c.filerId === only || c.respondentId === only : true))
      .filter((c) => (pending ? c.status === 'open' : true))
      .sort((a, b) => b.filedAt - a.filedAt || b.id.localeCompare(a.id, 'en'));
    const limit = Math.max(1, Math.min(Math.floor(numberArg(args, 'limit', 10)), 30));
    return {
      data: {
        items: all.slice(0, limit).map(line),
        total: all.length,
        note: 'This town hears cases through `appeal` (file, answer, rule, withdraw); these are its cases.',
        you: actorId,
      },
      effects: {},
    };
  }
  if (name === 'courts.read') {
    const id = stringArg(args, 'id');
    const c = Object.hasOwn(ag.cases, id) ? ag.cases[id] : undefined;
    if (!c) throw new ToolRefusal('court-case-not-found');
    return {
      data: { ...line(c), claim: c.claim, answer: c.answer ?? null, ruling: c.ruling ?? null },
      effects: {},
    };
  }
  throw new ToolRefusal('use-appeal-in-this-town');
}

export function executeCourtsTool(
  s: OpenSocietyState,
  m: OpenSocietyManifest,
  policies: WorldCommandPolicies,
  actorId: string,
  name: string,
  args: Record<string, unknown>,
  requestId: string,
): ToolExecution {
  const w = s.world,
    courts = w.publicCourts;
  if (!courts) return agreementCourtFallback(s, actorId, name, args);
  if (name === 'courts.cases') {
    const offset = Math.max(0, Math.floor(numberArg(args, 'offset')));
    const limit = Math.max(1, Math.min(Math.floor(numberArg(args, 'limit', 10)), 30));
    const resident = stringArg(args, 'residentId');
    const pendingOnly = stringArg(args, 'status') === 'pending';
    // Case numbers newest first: one resident's, the pending ones, or all.
    const numbers: number[] = [];
    let total: number;
    if (resident || pendingOnly) {
      const own = resident
        ? (courts.byResident[resident] ?? [])
        : courts.pending.map((p) => courts.cases[p.id]!.n).sort((a, b) => a - b);
      const chosen = pendingOnly
        ? own.filter((n) => courts.cases[`case-${n}`]?.status === 'pending')
        : own;
      total = chosen.length;
      for (let i = total - 1 - offset; i >= 0 && numbers.length < limit; i--)
        numbers.push(chosen[i]!);
    } else {
      total = courts.caseCount;
      for (let n = total - offset; n >= 1 && numbers.length < limit; n--) numbers.push(n);
    }
    return {
      data: {
        items: numbers.map((n) => caseLine(w, courts.cases[`case-${n}`]!)),
        total,
        nextOffset: offset + limit < total ? offset + limit : null,
        note: 'Cases as filed and ruled, newest first. A claim is its filer’s word; the record and the ruling are facts.',
      },
      effects: {},
    };
  }
  if (name === 'courts.read') {
    const id = stringArg(args, 'id');
    const c = Object.hasOwn(courts.cases, id) ? courts.cases[id] : undefined;
    if (!c) throw new ToolRefusal('court-case-not-found');
    return { data: caseFull(w, c), effects: {} };
  }
  if (name === 'courts.rule') {
    const office = judgeOffice(w, actorId);
    if (!office) throw new ToolRefusal('court-no-judge-office');
    const kind = stringArg(args, 'remedy');
    let remedy: CourtRemedy;
    if (kind === 'dismiss') remedy = { kind };
    else if (kind === 'escrow') {
      if (args.toClaimant === undefined) throw new ToolRefusal('court-escrow-needs-to-claimant');
      remedy = { kind, toClaimant: numberArg(args, 'toClaimant') };
    } else if (kind === 'payment') {
      const payer = stringArg(args, 'payer');
      if ((payer !== 'claimant' && payer !== 'respondent') || args.amount === undefined)
        throw new ToolRefusal('court-payment-needs-payer-and-amount');
      remedy = { kind, payer, amount: numberArg(args, 'amount') };
    } else throw new ToolRefusal('invalid-court-remedy');
    const action: PublicAction = {
      kind: 'rule-case',
      caseId: stringArg(args, 'id'),
      expectedRevision: numberArg(args, 'expectedRevision'),
      remedy,
    };
    const acted = executePublicGovernanceTool(
      s,
      m,
      policies,
      actorId,
      'governance.act',
      {
        office: office.id,
        action,
        ...(args.text === undefined ? {} : { text: stringArg(args, 'text') }),
      },
      requestId,
    );
    return {
      ...acted,
      data: {
        ...(acted.data as Record<string, unknown>),
        caseId: action.caseId,
        readWith: read(action.caseId),
      },
    };
  }
  const command =
    name === 'courts.answer'
      ? { type: 'answer' as const, caseId: stringArg(args, 'id'), text: stringArg(args, 'text') }
      : name === 'courts.file'
        ? {
            type: 'file' as const,
            record: {
              kind: stringArg(args, 'recordKind') as 'order' | 'deposit' | 'payment-request',
              id: stringArg(args, 'recordId'),
            },
            ...(args.respondentId === undefined
              ? {}
              : { respondentId: stringArg(args, 'respondentId') }),
            claim: stringArg(args, 'claim'),
            remedySought: stringArg(args, 'remedySought'),
          }
        : undefined;
  if (!command) throw new ToolRefusal('unknown-court-capability');
  const d = residentCourtCommand({
    projection: w,
    actorId,
    command,
    requestId: `court-${digest([actorId, requestId]).slice(0, 32)}`,
    simulationId: m.simulationId,
    nextSequence: s.worldSequence + 1,
  });
  if (!d.accepted) throw new ToolRefusal(d.reason);
  const event = d.events[0];
  const id =
    event?.type === 'ResidentCourtCommitted'
      ? event.payload.event.type === 'CourtCaseFiled'
        ? event.payload.event.case.id
        : event.payload.event.caseId
      : undefined;
  return {
    data: {
      ...(id === undefined ? {} : { caseId: id, readWith: read(id) }),
      events: d.events.map((e) => ({ id: e.id, type: e.type })),
    },
    effects: { worldEvents: d.events },
  };
}

/**
 * What the court has that is addressed to me: my own cases (newest three, with how many there are
 * and how many wait for my answer) and, for the judge, how many cases are pending. O(my cases).
 */
export function publicCourtsContext(world: WorldProjection, actorId: string) {
  const courts = world.publicCourts;
  if (!courts) return undefined;
  const mine = courts.byResident[actorId] ?? [];
  let awaitingYourAnswer = 0;
  for (const n of mine) {
    const c = courts.cases[`case-${n}`]!;
    if (c.status === 'pending' && c.respondentId === actorId && !c.answer) awaitingYourAnswer++;
  }
  const office = judgeOffice(world, actorId);
  const judging =
    office &&
    world.publicGovernance?.authority.offices?.seats[office.id]?.holder?.residentId === actorId;
  return {
    version: courts.policy.version,
    yourCases: mine
      .slice(-3)
      .reverse()
      .map((n) => {
        const c = courts.cases[`case-${n}`]!;
        const r = c.ruling;
        return {
          id: c.id,
          role: c.filerId === actorId ? 'filer' : 'respondent',
          otherParty: c.filerId === actorId ? c.respondentId : c.filerId,
          record: c.record,
          status: c.status,
          ...(c.status === 'pending' ? { lapsesAt: c.lapsesAt } : {}),
          answered: c.answer !== undefined,
          ...(r
            ? {
                ruling: {
                  remedy: r.remedy.kind,
                  ...(r.escrow ? { escrow: r.escrow } : {}),
                  ...(r.payment ? { payment: r.payment } : {}),
                  reversed: rulingView(world, c)?.reversed !== false,
                },
              }
            : {}),
        };
      }),
    yourCasesTotal: mine.length,
    awaitingYourAnswer,
    ...(judging
      ? {
          asJudge: {
            pending: courts.pending.length,
            nextLapseAt: courts.pending[0]?.lapsesAt ?? null,
            readWith: 'town courts cases --status pending',
          },
        }
      : {}),
    readWith: 'town courts read --id CASE',
    termsIn: 'the town reference (COURTS)',
  };
}
