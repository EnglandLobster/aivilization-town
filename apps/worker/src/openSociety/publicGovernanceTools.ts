import { premisesAuthorization } from './premisesTools';
import { principalCollectiveAuthority } from './principalCollectiveAuthority';
import { publicHousingQuery } from './publicHousingQuery';
import { publicEmploymentQuery } from './publicEmploymentQuery';
import {
  assertPublicAction,
  assertPublicActionForTown,
  publicActionNeedsCatalogs,
  type PublicAction,
  type PublicProcedure,
} from '@aivilization/governance';
import {
  publicTermsCatalogsOf,
  residentPublicGovernanceCommand,
  type ResidentPublicGovernanceCommand,
  type WorldCommandPolicies,
} from '@aivilization/world';
import { officeNotFound, officeStepAdvice, publicOfficesQuery } from './publicOfficesView';
import type { OpenSocietyState, OpenSocietyManifest } from './types';
import type { ToolExecution } from './informationTools';
import { stringArg, numberArg, pageItems, ToolRefusal } from './arguments';
import { digest } from './journal';
import { controllerAvailable } from './resourceControlAccess';
import { publicMoneyView } from './publicMoney';
import { placeReadEffects } from './publicRegistries';
import { householdVoting, officeRefusal } from './gen2/townVoice';
import { residentIdentity } from './residentIdentity';

/** Resident lists longer than this are previewed in reads; the recorded state keeps every member. */
const MEMBER_PREVIEW = 100;
function members(ids: readonly string[], actorId: string) {
  return ids.length <= MEMBER_PREVIEW
    ? ids
    : {
        count: ids.length,
        includesYou: ids.includes(actorId),
        preview: ids.slice(0, MEMBER_PREVIEW),
        truncated: true,
      };
}
function procedureView(p: PublicProcedure, actorId: string) {
  return {
    ...p,
    electorate: members(p.electorate, actorId),
    executors: p.executors === 'electorate' ? p.executors : members(p.executors, actorId),
  };
}
export function executePublicGovernanceTool(
  s: OpenSocietyState,
  m: OpenSocietyManifest,
  policies: WorldCommandPolicies,
  actorId: string,
  name: string,
  args: Record<string, unknown>,
  requestId: string,
): ToolExecution {
  const state = s.world.publicGovernance;
  if (!state) throw new ToolRefusal('public-governance-not-enabled');
  const a = state.authority,
    at = s.world.clock.now,
    result = (data: unknown): ToolExecution => ({ data, effects: {} });
  if (name === 'governance.housing') return result(publicHousingQuery(s.world, args));
  if (name === 'governance.offices')
    return {
      data: publicOfficesQuery(s.world, actorId, args),
      effects: args.section === 'acts' ? placeReadEffects(s, actorId, 'office-acts') : {},
    };
  if (name === 'governance.employment')
    return result(publicEmploymentQuery(s.world, actorId, args));
  if (name === 'governance.status') {
    const publicMoney = publicMoneyView(s.world);
    return result({
      policy: a.policy,
      grant: { ...a.grant, residents: members(a.grant.residents, actorId) },
      procedure: procedureView(a.procedure, actorId),
      procedureRevision: a.procedureRevision,
      // public-electorate-live-v1: the rule and who it counts now (the snapshot stays per proposal).
      liveElectorate: a.procedure.electorateRule ?? null,
      residentsInTown: members(Object.keys(s.world.agents).sort(), actorId),
      institutionLimits: state.institutionPolicy,
      housing: a.grant.housing
        ? { grant: a.grant.housing, rulesWith: 'town governance housing' }
        : null,
      employment: a.grant.employment
        ? { grant: a.grant.employment, rulesWith: 'town governance employment' }
        : null,
      currentPolicyRevision: s.world.governance?.revision ?? 0,
      fiscalWith: 'town city observe --view fiscal',
      ...(publicMoney === undefined ? {} : { publicMoney }),
      enacted: {
        tax: policies.tax ?? null,
        publicBudget: policies.publicBudget ?? null,
        subsidy: policies.safetyNetSubsidy ?? null,
        ...(s.world.publicBank ? { bank: s.world.publicBank } : {}),
        // resident-driven-provision-v1: the relief in force (off with amount 0) and its source.
        ...(s.world.publicRelief ? { relief: s.world.publicRelief } : {}),
        // town-transit-v1: the transit terms in force and their source (rides are not listed).
        ...(s.world.publicTransit
          ? {
              transit: {
                current: s.world.publicTransit.current,
                statistics: s.world.publicTransit.stats,
                readWith: 'town transit departures',
              },
            }
          : {}),
        // public-services-v1: public wages and the hospital's terms in force, and their source.
        ...(s.world.publicServices
          ? {
              services: {
                policy: s.world.publicServices.policy,
                current: s.world.publicServices.current,
                spentWith: 'town city observe --view fiscal',
              },
            }
          : {}),
        // town-logistics-v1: the parcel network's terms in force and their source.
        ...(s.world.residentLogistics
          ? {
              logistics: {
                policy: s.world.residentLogistics.policy,
                current: s.world.residentLogistics.current,
              },
            }
          : {}),
      },
      ...(a.offices ? { officesWith: 'town governance offices' } : {}),
      notes: [
        'Only an explicitly granted initial institution; not resident-created authority.',
        'Procedure changes use the current rules and invalidate unused authority under superseded procedures.',
        'Tax and other effects preserve existing economic rules. Public approval does not invent money or change physical laws.',
      ],
    });
  }
  if (name === 'governance.list')
    return {
      data: pageItems(
        Object.values(a.proposals)
          .sort((l, r) => r.createdAt - l.createdAt || l.id.localeCompare(r.id, 'en'))
          .map((p) => ({
            id: p.id,
            authorId: p.authorId,
            revision: p.revision,
            status: p.status,
            kind: p.action.kind,
            closesAt: p.closesAt,
            expiresAt: p.expiresAt,
            executionExpired: at >= p.expiresAt,
            procedureSuperseded: p.procedureRevision !== a.procedureRevision,
            readWith: 'town governance read',
          })),
        args,
      ),
      effects: placeReadEffects(s, actorId, 'decisions'),
    };
  const id = stringArg(args, 'id');
  if (['governance.read', 'governance.votes', 'governance.objections'].includes(name)) {
    const p = a.proposals[id];
    if (!Object.hasOwn(a.proposals, id) || !p)
      throw new ToolRefusal('public-proposal-not-found', {
        next: '镇上现在没有这个提案 ID（旧笔记/旧聊天里的编号可能已失效）；先 look app=政务 或 town governance list 看当前提案的 id。',
      });
    if (name === 'governance.votes')
      return result(
        pageItems(
          Object.values(p.votes).map((v) => ({
            ...v,
            id: `${p.id}:${v.actorId}`,
            revision: p.voteChanges[v.actorId],
            authorId: v.actorId,
            provenance: 'personal-ballot',
          })),
          args,
        ),
      );
    if (name === 'governance.objections')
      return result(
        pageItems(
          Object.values(a.objections)
            .filter((o) => o.proposalId === id)
            .map((o) => ({ ...o, authorId: o.actorId, provenance: 'attributed-objection' })),
          args,
        ),
      );
    const { votes, voteChanges, ...original } = p;
    void voteChanges;
    return result({
      ...original,
      procedure: procedureView(original.procedure, actorId),
      voteCount: Object.keys(votes).length,
      executionExpired: at >= p.expiresAt,
      procedureSuperseded: p.procedureRevision !== a.procedureRevision,
      votesWith: 'town governance votes',
      objectionsWith: 'town governance objections',
    });
  }
  let command: ResidentPublicGovernanceCommand;
  // town-voice-v1: one ballot per household. A household's vote, proposal or execution is made in
  // the name of its first living adult, whichever adult of the household acts; standing is personal
  // and bound by the county's hard conditions.
  const voice =
    m.townDefinition?.gen2?.governance === undefined ? undefined : householdVoting(s, m);
  let actor = actorId;
  if (voice !== undefined) {
    if (name === 'governance.stand') {
      const refusal = officeRefusal(s, actorId);
      if (refusal !== undefined) throw new ToolRefusal('public-office-hard-condition', { refusal });
    } else if (name !== 'governance.act' && name !== 'governance.withdraw-candidacy') {
      const voter = voice.voterOf(actorId);
      if (voter === undefined) throw new ToolRefusal('public-voter-not-eligible');
      actor = voter;
    }
  }
  const office = () => stringArg(args, 'office');
  const catalogs = publicTermsCatalogsOf(policies);
  if (name === 'governance.stand')
    command = { type: 'stand', officeId: office(), statement: stringArg(args, 'statement') };
  else if (name === 'governance.withdraw-candidacy')
    command = { type: 'withdraw-candidacy', officeId: office() };
  else if (name === 'governance.elect')
    command = { type: 'elect', officeId: office(), candidateId: stringArg(args, 'candidate') };
  else if (name === 'governance.act') {
    const action = args.action;
    if (!action || typeof action !== 'object' || Array.isArray(action))
      throw new ToolRefusal('public-action-outside-grant-or-invalid');
    // Validated in preparePublicOfficeAct: assertPublicAction checks every nested field and the grant.
    command = {
      type: 'act',
      officeId: office(),
      action: action as PublicAction,
      ...(args.text === undefined ? {} : { text: stringArg(args, 'text') }),
    };
  } else if (name === 'governance.propose') {
    // Validated envelope boundary: assertPublicAction checks every nested field, shape and grant.
    const action = args.action as PublicAction;
    try {
      assertPublicAction(action, a.grant);
      // Terms naming occupations or goods must name the town's (refused here as before).
      if (catalogs && publicActionNeedsCatalogs(action))
        assertPublicActionForTown(action, catalogs, a.grant);
    } catch {
      throw new ToolRefusal('public-action-outside-grant-or-invalid');
    }
    command = {
      type: 'propose',
      id,
      text: stringArg(args, 'text'),
      action,
      closesAt: numberArg(args, 'closesAt'),
      expectedProcedureRevision: numberArg(args, 'expectedProcedureRevision'),
    };
  } else if (name === 'governance.object')
    command = {
      type: 'object',
      id,
      proposalId: stringArg(args, 'proposalId'),
      text: stringArg(args, 'text'),
    };
  else {
    const expectedRevision = numberArg(args, 'expectedRevision');
    if (name === 'governance.vote') {
      const choice = stringArg(args, 'choice');
      if (choice !== 'yes' && choice !== 'no' && choice !== 'abstain')
        throw new ToolRefusal('invalid-public-vote');
      command = { type: 'vote', id, expectedRevision, choice };
    } else if (name === 'governance.close') command = { type: 'close', id, expectedRevision };
    else if (name === 'governance.withdraw') command = { type: 'withdraw', id, expectedRevision };
    else if (name === 'governance.execute') command = { type: 'execute', id, expectedRevision };
    else throw new ToolRefusal('unknown-public-capability');
  }
  const d = residentPublicGovernanceCommand({
    projection: s.world,
    collective: principalCollectiveAuthority(s),
    premisesAuthorization: premisesAuthorization(s, () => undefined),
    controllerAvailable: (c) => controllerAvailable(s, c),
    standingPolicies: policies,
    ...(catalogs === undefined ? {} : { catalogs }),
    ...(m.townDefinition?.gen2?.townRules === undefined
      ? {}
      : { townRules: m.townDefinition.gen2.townRules }),
    // public-offices-v3: an office cannot pay a common account of a collective its holder is in.
    memberCollectives: (residentId) =>
      Object.values(s.collectives?.charters ?? {})
        .filter((c) => c.members.includes(residentId))
        .map((c) => c.id),
    actorId: actor,
    command,
    ...(voice === undefined ? {} : { voters: voice.voters }),
    requestId: `public-${digest([actorId, requestId]).slice(0, 32)}`,
    simulationId: m.simulationId,
    nextSequence: s.worldSequence + 1,
  });
  if (!d.accepted) {
    if (d.reason === 'public-office-parameter-step-too-large' && command.type === 'act') {
      const advice = officeStepAdvice(s.world, policies, command.action);
      throw new ToolRefusal(d.reason, advice === undefined ? undefined : { stepAdvice: advice });
    }
    const advice: Record<string, unknown> = {};
    if (d.reason === 'public-proposal-revision-conflict' && 'id' in command) {
      const proposal = a.proposals[command.id];
      if (proposal !== undefined) advice.currentRevision = proposal.revision;
      advice.next =
        'expectedRevision 是这份提案自己的当前 revision（刚才读到的提案版本；不是 town 返回的全局 revision，就是 tool 结果外层的 revision）。把上面 currentRevision 原样填到 expectedRevision 再投一次；不肯定就先 look app=政务 或 town governance read 重新读。不要反复拿外层 revision 试。';
    } else if (
      d.reason === 'public-office-candidate-not-standing' &&
      command.type === 'elect' &&
      a.offices !== undefined
    ) {
      const seat = a.offices.seats[command.officeId];
      if (seat !== undefined)
        advice.candidates = Object.values(seat.candidates)
          .sort((l, r) => l.order - r.order)
          .map((c) => ({
            id: c.residentId,
            name: residentIdentity(s, m, c.residentId)?.displayName ?? c.residentId,
          }));
      advice.next =
        '这份选举只有当前在册候选人才可投：从上面的 candidates 名单里选一个 resident ID 写到 candidate；先 look app=政务 或 town governance offices --section candidates 可看当前候选人。不要逐个猜镇民。';
    } else if (d.reason === 'public-proposal-not-found') {
      advice.next =
        '镇上现在没有这个提案 ID（旧笔记/旧聊天里的编号可能已失效）；先 look app=政务 或 town governance list 看当前提案的 id。';
    } else if (
      [
        'public-voting-closed',
        'public-voting-deadline-passed',
        'public-office-election-closing',
        'public-voter-not-eligible',
      ].includes(d.reason)
    ) {
      advice.next =
        '这项投票/选举现在已截止或你不在选民/候选名单里，不能再投，不要重复试；看 look app=政务 的待办或等下一轮。';
    } else if (d.reason === 'public-office-ballot-unchanged') {
      advice.next = '你已经投给这位候选人了，不用重复；想改投就选另一位在册候选人。';
    } else if (
      [
        'public-vote-change-disabled',
        'public-vote-change-limit',
        'public-voting-still-open',
      ].includes(d.reason)
    ) {
      advice.next =
        d.reason === 'public-voting-still-open'
          ? '提案还没到截止时间，现在不能执行/计票；等截止后再来，不要重复试。'
          : '你现在不能改投或改投次数已到上限，不用再重试。';
    } else if (
      d.reason === 'public-office-candidate-limit' ||
      d.reason === 'public-office-already-standing'
    ) {
      advice.next =
        d.reason === 'public-office-already-standing'
          ? '你已经在竞选这个公职，不用重复登记；等选举即可。'
          : '这个公职的候选人已满，不能再登记。';
    }
    throw new ToolRefusal(
      d.reason === 'public-office-not-found' && a.offices ? officeNotFound(a.offices) : d.reason,
      Object.keys(advice).length === 0 ? undefined : advice,
    );
  }
  const acted =
    d.events[0]?.type === 'ResidentPublicGovernanceCommitted'
      ? d.events[0].payload.events[0]
      : undefined;
  return {
    data: {
      id: acted?.type === 'PublicOfficeActed' ? acted.act.id : id || office(),
      events: d.events.map((e) => ({ id: e.id, type: e.type })),
      readWith:
        command.type === 'stand' ||
        command.type === 'withdraw-candidacy' ||
        command.type === 'elect' ||
        command.type === 'act'
          ? 'town governance offices'
          : 'town governance read',
      policyWith: 'town governance status',
    },
    effects: { worldEvents: d.events },
  };
}
