/**
 * Outwork-v2 seasonal homecoming: an away migrant and their left-behind household see objective
 * facts on both sides (days out, remittance/letters, festival calendar, household status), pay real
 * travel fares with conserved money, act normally in town while on leave, and choose to return to
 * the outside job or stay.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, beforeAll, afterAll } from 'vitest';

// Legacy gen2 affordance-menu compatibility test; new towns default to toolSet: 'ai-native'.
let __prevToolSet: string | undefined;
beforeAll(() => {
  __prevToolSet = process.env.AIVILIZATION_RESIDENT_TOOL_SET;
  process.env.AIVILIZATION_RESIDENT_TOOL_SET = 'gen2';
});
afterAll(() => {
  if (__prevToolSet === undefined) delete process.env.AIVILIZATION_RESIDENT_TOOL_SET;
  else process.env.AIVILIZATION_RESIDENT_TOOL_SET = __prevToolSet;
});

import {
  isAgentOnOutwork,
  OUTWORK_VERSION,
  readLeisureState,
  readOutworkByAgent,
} from '@aivilization/world';
import { createEconomicCompositionPayload } from '../../marketMetrics';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { buildPeerFactLedger } from '../ledger/peerFactLedger';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fresh(seed = 'outwork-seasonal-homecoming-test'): OpenSocietyRuntime {
  const root = mkdtempSync(join(tmpdir(), 'outwork-homecoming-'));
  roots.push(root);
  const runtime = new OpenSocietyRuntime(
    root,
    createTownManifest({ profile: 'county-g2', count: 40, seed, ...townV2LifeFeatures(1) }),
  );
  runtimes.push(runtime);
  return runtime;
}

function advanceTo(runtime: OpenSocietyRuntime, target: number, tag: string): void {
  let seq = 0;
  while (runtime.state.world.clock.now < target) {
    const remaining = target - runtime.state.world.clock.now;
    const step = Math.min(remaining, 6 * HOUR_MS);
    const outcome = runtime.advanceTime(step, `${tag}-${++seq}`);
    expect(outcome.ok, outcome.error).toBe(true);
  }
}

function call(
  runtime: OpenSocietyRuntime,
  actorId: string,
  name: string,
  arguments_: Record<string, unknown>,
  requestId: string,
) {
  runtime.beginTurn(actorId);
  try {
    return runtime.invoke(actorId, { name, arguments: arguments_, requestId });
  } finally {
    runtime.finishTurn(actorId, { summary: 'seasonal homecoming test' });
  }
}

function look(runtime: OpenSocietyRuntime, actorId: string, arguments_: Record<string, unknown>) {
  const result = call(
    runtime,
    actorId,
    'affordances.look',
    arguments_,
    `look-${actorId}-${runtime.state.revision}`,
  );
  expect(result.ok, result.error).toBe(true);
  return result.data as {
    readonly here?: string | null;
    readonly menu?: readonly string[];
    readonly now?: readonly string[];
  };
}

function relatedIdsOf(runtime: OpenSocietyRuntime, actorId: string): string[] {
  const households = runtime.state.households;
  if (households === undefined) return [];
  const related = new Set<string>();
  for (const kin of Object.values(households.kin))
    if (kin.status === 'active' && kin.memberIds.includes(actorId))
      for (const id of kin.memberIds) if (id !== actorId) related.add(id);
  for (const partnership of Object.values(households.partnerships))
    if (partnership.status === 'active' && partnership.memberIds.includes(actorId))
      for (const id of partnership.memberIds) if (id !== actorId) related.add(id);
  return [...related].sort();
}

test('migrant and family see pure facts, home leave costs a fare, and return-to-work resumes the outside job', () => {
  const runtime = fresh();
  const terms = runtime.manifest.townDefinition?.gen2?.outwork;
  if (terms === undefined) throw new Error('missing outwork terms');
  expect(terms.version).toBe(OUTWORK_VERSION);
  const dest = terms.destinations.find((entry) => entry.id === 'prefecture-factory');
  if (dest === undefined) throw new Error('missing outwork destination');
  const netDaily = dest.dailyWageCents - dest.dailyLivingCostCents;
  const alive = (id: string) =>
    runtime.state.residents[id]?.deceased === undefined &&
    runtime.state.lifeCourse?.residents[id]?.stage !== 'infant';
  const agents = Object.values(runtime.state.world.agents).sort((a, b) =>
    a.agentId.localeCompare(b.agentId),
  );
  const contactEntries = Object.values(
    (runtime.state.w2b?.families['contacts']?.['entries'] ?? {}) as Record<
      string,
      { readonly ownerId: string; readonly contactId: string }
    >,
  );
  const hasContact = (from: string, to: string) =>
    contactEntries.some((entry) => entry.ownerId === from && entry.contactId === to);
  let migrant: string | undefined;
  let familyMember: string | undefined;
  for (const agent of agents) {
    if (
      agent.job !== null ||
      agent.balance < dest.oneWayFareCents ||
      legalCapacityOf(runtime.state, agent.agentId) !== 'full' ||
      runtime.state.lifeCourse?.residents[agent.agentId]?.stage !== 'adult'
    )
      continue;
    const kin = relatedIdsOf(runtime, agent.agentId).find(
      (id) => alive(id) && hasContact(agent.agentId, id),
    );
    if (kin === undefined) continue;
    migrant = agent.agentId;
    familyMember = kin;
    break;
  }
  if (migrant === undefined || familyMember === undefined)
    throw new Error('no eligible migrant with household kin');
  const startSupply = runtime.state.world.moneySupply;
  const startBalance = runtime.state.world.agents[migrant]!.balance;
  const departAt = runtime.state.world.clock.now;

  // Depart for five working days; outbound fare leaves town's domestic money supply.
  const depart = call(
    runtime,
    migrant,
    'world.outwork',
    {
      action: 'depart',
      destinationId: dest.id,
      days: 5,
    },
    'homecoming-depart',
  );
  expect(depart.ok, depart.error).toBe(true);
  expect(runtime.state.world.moneySupply).toBe(startSupply - dest.oneWayFareCents);

  advanceTo(runtime, departAt + 3 * DAY_MS, 'homecoming-work');
  const working = readOutworkByAgent(runtime.state.world)?.[migrant];
  expect(working?.phase).toBe('working');
  expect(working?.settledDays).toBe(2);
  expect(isAgentOnOutwork(runtime.state.world, migrant)).toBe(true);

  // Away migrant's 外地 menu offers temporary home leave and early return (no dedicated remit),
  // and the brief shows festival calendar facts plus basic left-behind family status.
  const awayLook = look(runtime, migrant, { app: '外地', more: true });
  const awayMenu = awayLook.menu ?? [];
  expect(awayMenu.some((line) => line.includes('临时回家探亲'))).toBe(true);
  expect(awayMenu.some((line) => line.includes('提前动身回镇'))).toBe(true);
  expect(awayMenu.some((line) => /汇钱|汇款|remit/iu.test(line))).toBe(false);
  const awayNow = awayLook.now ?? [];
  expect(awayNow.some((line) => line.includes(`你正在外地「${dest.name}」打工`))).toBe(true);
  expect(awayNow.some((line) => /今天农历|节令：/u.test(line))).toBe(true);
  expect(
    awayNow.some(
      (line) => line.includes('你离家在外，家里亲人的情况：') && line.includes(familyMember),
    ),
  ).toBe(true);

  // Ordinary transfer remittance and a letter reach the left-behind family, who also sees the
  // objective outside-work facts and the upcoming festival calendar without any urging.
  const familyBefore = runtime.state.world.agents[familyMember]!.balance;
  const shelterSupply = runtime.state.world.moneySupply;
  const give = call(
    runtime,
    migrant,
    'payments.transfer',
    {
      targetId: familyMember,
      amount: 50,
      note: '打工寄钱回家',
    },
    'homecoming-remit',
  );
  expect(give.ok, give.error).toBe(true);
  expect(runtime.state.world.agents[familyMember]!.balance - familyBefore).toBe(5_000);
  expect(runtime.state.world.moneySupply).toBe(shelterSupply);
  const letter = call(
    runtime,
    migrant,
    'messages.send',
    {
      recipientId: familyMember,
      content: '节前我回来探亲',
    },
    'homecoming-letter',
  );
  expect(letter.ok, letter.error).toBe(true);

  // Existing read-side projections stay compatible without a new isolated outwork data source:
  // PeerFactLedger reads the same committed transfer, household and message facts.
  const familyLedger = buildPeerFactLedger(runtime.state, runtime.manifest, familyMember, {
    peerIds: [migrant],
  });
  const familyChannels = new Set(
    familyLedger.peers.find((peer) => peer.peerId === migrant)?.facts.map((fact) => fact.channel),
  );
  // When the optional `ledger-v1` index (`renqing-customs-v1`) is on, PeerFactLedger includes it;
  // when it is off by ROI, the outwork family brief reads committed `PaymentReceiptRecorded` directly.
  if (runtime.state.ledger !== undefined) {
    expect(familyChannels.has('ledger-v1')).toBe(true);
  }
  expect(familyChannels.has('household')).toBe(true);
  expect(familyChannels.has('message-inbox')).toBe(true);

  const familyLook = look(runtime, familyMember, { more: true });
  const familyNow = familyLook.now ?? [];
  expect(
    familyNow.some(
      (line) =>
        line.includes('家人在外打工：') &&
        line.includes(migrant) &&
        line.includes('已离家') &&
        line.includes(dest.name),
    ),
  ).toBe(true);
  expect(
    familyNow.some(
      (line) =>
        line.includes('最近收到') &&
        line.includes(migrant) &&
        line.includes('50') &&
        line.includes('打工寄钱回家'),
    ),
  ).toBe(true);
  expect(
    familyNow.some((line) => line.includes('最近收到') && line.includes('节前我回来探亲')),
  ).toBe(true);
  expect(familyNow.some((line) => /今天农历|节令：/u.test(line))).toBe(true);

  // Temporary home leave pays the homebound fare, travels for real, and puts the resident back in
  // town while keeping the outside job record paused.
  const beforeLeaveBalance = runtime.state.world.agents[migrant]!.balance;
  const beforeLeaveSupply = runtime.state.world.moneySupply;
  const leave = call(runtime, migrant, 'world.outwork', { action: 'leave' }, 'homecoming-leave');
  expect(leave.ok, leave.error).toBe(true);
  expect(readOutworkByAgent(runtime.state.world)?.[migrant]?.phase).toBe('homeward');
  expect(runtime.state.world.agents[migrant]!.balance).toBe(
    beforeLeaveBalance - dest.oneWayFareCents,
  );
  expect(runtime.state.world.moneySupply).toBe(beforeLeaveSupply - dest.oneWayFareCents);
  expect(isAgentOnOutwork(runtime.state.world, migrant)).toBe(true);

  advanceTo(runtime, runtime.state.world.clock.now + 5 * HOUR_MS, 'homecoming-arrive');
  const onLeave = readOutworkByAgent(runtime.state.world)?.[migrant];
  expect(onLeave?.phase).toBe('on-leave');
  expect(runtime.state.world.agents[migrant]!.locationId).toBe(terms.gatewayLocationId);
  expect(isAgentOnOutwork(runtime.state.world, migrant)).toBe(false);

  // On leave the resident is physically in town: normal place menu and calendar are back, the
  // here label is a town place rather than the outside destination, and ordinary family
  // interaction/messages/transfers work while the outside job record stays open.
  const inTown = look(runtime, migrant, { more: true });
  expect((inTown.menu ?? []).length).toBeGreaterThan(0);
  expect(inTown.here ?? '').not.toContain('外地·');
  const inTownNow = inTown.now ?? [];
  expect(inTownNow.some((line) => line.includes('你正在镇上临时探亲'))).toBe(true);
  expect(inTownNow.some((line) => /今天农历|节令：/u.test(line))).toBe(true);
  const beforeTownSupply = runtime.state.world.moneySupply;
  const familyBeforeSecond = runtime.state.world.agents[familyMember]!.balance;
  const giveInTown = call(
    runtime,
    migrant,
    'payments.transfer',
    {
      targetId: familyMember,
      amount: 1,
      note: '回镇一起赶节',
    },
    'homecoming-town-give',
  );
  expect(giveInTown.ok, giveInTown.error).toBe(true);
  expect(runtime.state.world.agents[familyMember]!.balance - familyBeforeSecond).toBe(100);
  expect(runtime.state.world.moneySupply).toBe(beforeTownSupply);
  const familyAfterLeave = look(runtime, familyMember, { more: true });
  expect(
    (familyAfterLeave.now ?? []).some(
      (line) => line.includes('回镇上临时探亲') && line.includes('外地工位保留'),
    ),
  ).toBe(true);
  // Normal in-town social life is reusable while on leave: verify the local menu is active
  // (and open a gathering when optional `gathering-v1` is enabled) and send a DM to family.
  expect((inTown.menu ?? []).length).toBeGreaterThan(0);
  if (runtime.manifest.townDefinition?.gen2?.activities !== undefined) {
    const activityLine = (inTown.menu ?? []).find((line) => line.includes('在这里办免费活动'));
    expect(activityLine).toBeDefined();
    const activityHandle = /^\[(h[0-9a-z]{6})\]/u.exec(activityLine!)?.[1];
    expect(activityHandle).toBeDefined();
    const activity = call(
      runtime,
      migrant,
      'affordances.do',
      {
        handle: activityHandle,
        text: '回镇探亲叙旧',
      },
      'homecoming-town-activity',
    );
    expect(activity.ok, activity.error).toBe(true);
    expect(
      Object.values(readLeisureState(runtime.state.world)?.gatherings ?? {}).some(
        (gathering) => gathering.hostId === migrant && gathering.title === '回镇探亲叙旧',
      ),
    ).toBe(true);
  }
  const inTownLetter = call(
    runtime,
    migrant,
    'messages.send',
    {
      recipientId: familyMember,
      content: '我已经回镇了',
    },
    'homecoming-town-letter',
  );
  expect(inTownLetter.ok, inTownLetter.error).toBe(true);

  // Opening an immediate activity puts the host in it until they leave, so leave the activity
  // first to free the time for the trip back to the outside job (when `gathering-v1` is enabled).
  if (runtime.manifest.townDefinition?.gen2?.activities !== undefined) {
    const leavingMenu = look(runtime, migrant, { more: true });
    const leaveLine = (leavingMenu.menu ?? []).find((line) =>
      line.includes('退出活动「回镇探亲叙旧」'),
    );
    expect(leaveLine).toBeDefined();
    const leaveHandle = /^\[(h[0-9a-z]{6})\]/u.exec(leaveLine!)?.[1];
    expect(leaveHandle).toBeDefined();
    const leaveActivity = call(
      runtime,
      migrant,
      'affordances.do',
      { handle: leaveHandle },
      'homecoming-town-activity-leave',
    );
    expect(leaveActivity.ok, leaveActivity.error).toBe(true);
  }

  // Return to work pays the fare again and resumes only the three remaining days.
  const beforeReturnBalance = runtime.state.world.agents[migrant]!.balance;
  const beforeReturnSupply = runtime.state.world.moneySupply;
  const returnToWork = call(
    runtime,
    migrant,
    'world.outwork',
    {
      action: 'return-to-work',
    },
    'homecoming-return-to-work',
  );
  expect(returnToWork.ok, returnToWork.error).toBe(true);
  expect(readOutworkByAgent(runtime.state.world)?.[migrant]?.phase).toBe('returning-to-work');
  expect(runtime.state.world.agents[migrant]!.balance).toBe(
    beforeReturnBalance - dest.oneWayFareCents,
  );
  expect(runtime.state.world.moneySupply).toBe(beforeReturnSupply - dest.oneWayFareCents);

  advanceTo(runtime, runtime.state.world.clock.now + 5 * HOUR_MS, 'homecoming-back-at-work');
  const resumed = readOutworkByAgent(runtime.state.world)?.[migrant];
  expect(resumed?.phase).toBe('working');
  expect(resumed?.settledDays).toBe(2);
  expect(resumed?.settledDaysBeforeSegment).toBe(2);
  expect(resumed?.workSegmentStartedAt).toBe(resumed?.returnsToWorkAt);
  expect(resumed?.plannedReturnDepartAt).toBe(resumed!.workSegmentStartedAt! + 3 * DAY_MS);

  // Finish the planned stay: three more wages, the planned return fare, and back in town.
  advanceTo(
    runtime,
    resumed!.plannedReturnDepartAt + dest.oneWayTravelMs + HOUR_MS,
    'homecoming-finish',
  );
  expect(readOutworkByAgent(runtime.state.world)?.[migrant]).toBeUndefined();
  expect(runtime.state.world.agents[migrant]!.locationId).toBe(terms.gatewayLocationId);
  // 5 wages * netDaily - 4 fares (out, home leave, back to work, final return) - 51 yuan
  // transferred to family (50 remittance while away + 1 in town).
  expect(runtime.state.world.agents[migrant]!.balance - startBalance).toBe(
    5 * netDaily - 4 * dest.oneWayFareCents - 5_100,
  );
  const { composition } = createEconomicCompositionPayload({
    projection: runtime.state.world,
    recordedAt: runtime.state.world.clock.now,
  });
  const domesticMoney =
    composition.agents +
    composition.enterprises +
    composition.treasury +
    composition.bank +
    (composition.collectives ?? 0) +
    (composition.estates ?? 0) +
    (composition.publicServices ?? 0);
  expect(domesticMoney).toBe(runtime.state.world.moneySupply);
}, 60_000);

test('a resident on home leave may choose to stay in town and end the outside job without another fare', () => {
  const runtime = fresh('outwork-seasonal-stay-test');
  const terms = runtime.manifest.townDefinition?.gen2?.outwork;
  if (terms === undefined) throw new Error('missing outwork terms');
  const dest = terms.destinations.find((entry) => entry.id === 'prefecture-factory');
  if (dest === undefined) throw new Error('missing outwork destination');
  const agents = Object.values(runtime.state.world.agents).sort((a, b) =>
    a.agentId.localeCompare(b.agentId),
  );
  const migrant = agents.find(
    (agent) =>
      agent.job === null &&
      agent.balance >= dest.oneWayFareCents &&
      legalCapacityOf(runtime.state, agent.agentId) === 'full' &&
      runtime.state.lifeCourse?.residents[agent.agentId]?.stage === 'adult',
  );
  if (migrant === undefined) throw new Error('no eligible migrant');
  const departAt = runtime.state.world.clock.now;
  const depart = call(
    runtime,
    migrant.agentId,
    'world.outwork',
    {
      action: 'depart',
      destinationId: dest.id,
      days: 5,
    },
    'stay-depart',
  );
  expect(depart.ok, depart.error).toBe(true);
  advanceTo(runtime, departAt + 3 * DAY_MS, 'stay-work');
  const leave = call(
    runtime,
    migrant.agentId,
    'world.outwork',
    {
      action: 'leave',
    },
    'stay-leave',
  );
  expect(leave.ok, leave.error).toBe(true);
  advanceTo(runtime, runtime.state.world.clock.now + 5 * HOUR_MS, 'stay-home');
  expect(readOutworkByAgent(runtime.state.world)?.[migrant.agentId]?.phase).toBe('on-leave');
  const beforeStayBalance = runtime.state.world.agents[migrant.agentId]!.balance;
  const beforeStaySupply = runtime.state.world.moneySupply;
  const stay = call(
    runtime,
    migrant.agentId,
    'world.outwork',
    {
      action: 'stay',
    },
    'stay-stay',
  );
  expect(stay.ok, stay.error).toBe(true);
  expect(readOutworkByAgent(runtime.state.world)?.[migrant.agentId]).toBeUndefined();
  expect(isAgentOnOutwork(runtime.state.world, migrant.agentId)).toBe(false);
  expect(runtime.state.world.agents[migrant.agentId]!.balance).toBe(beforeStayBalance);
  expect(runtime.state.world.moneySupply).toBe(beforeStaySupply);
  const inTown = look(runtime, migrant.agentId, { more: true });
  expect((inTown.menu ?? []).length).toBeGreaterThan(0);
  expect((inTown.now ?? []).some((line) => line.includes('你正在镇上临时探亲'))).toBe(false);
}, 60_000);
