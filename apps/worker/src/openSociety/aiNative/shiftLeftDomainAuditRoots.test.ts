import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { addInventory, removeInventory } from '@aivilization/economy';
import { asLocationId } from '@aivilization/sim-core';
import { hasActiveFormalEmployment, resolveEnterpriseTradingPlaceId } from '@aivilization/world';
import { createTownManifest } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { runEnterpriseAutoRestock } from '../enterprise/restockCadence';
import { MIN_CALM_FREE_ACTIVITY_MS } from '../roundSchedule';
import { ageDaysOf, legalCapacityOf } from '../lifeCourse/legalCapacity';
import type { AiToolErr, AiToolOk } from './selfHeal';

const dirs: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];

afterEach(() => {
  for (const rt of runtimes.splice(0)) rt.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

let seq = 0;
const reqId = (prefix: string) => `${prefix.replace(/[^a-zA-Z0-9_-]/gu, '-')}-${++seq}`;

function bootCountyG2(count: 40 | 150 = 150) {
  const dir = mkdtempSync(join(tmpdir(), 'item155-'));
  dirs.push(dir);
  const manifest = createTownManifest({
    profile: 'county-g2',
    count,
    seed: 'shift-left-item155',
  });
  const runtime = new OpenSocietyRuntime(dir, manifest);
  runtimes.push(runtime);
  return { runtime, manifest };
}

function adultIds(runtime: OpenSocietyRuntime): string[] {
  return Object.values(runtime.state.world.agents)
    .filter((a) => legalCapacityOf(runtime.state, a.agentId) === 'full')
    .map((a) => a.agentId)
    .sort((a, b) => a.localeCompare(b, 'en'));
}

function moveAgentTo(runtime: OpenSocietyRuntime, agentId: string, locationId: string) {
  const agent = runtime.state.world.agents[agentId]!;
  Object.assign(runtime.state.world, {
    agents: {
      ...runtime.state.world.agents,
      [agentId]: { ...agent, locationId: asLocationId(locationId) },
    },
  });
}

function grantCash(runtime: OpenSocietyRuntime, agentId: string, cents: number) {
  const agent = runtime.state.world.agents[agentId]!;
  Object.assign(runtime.state.world, {
    agents: {
      ...runtime.state.world.agents,
      [agentId]: { ...agent, balance: agent.balance + cents },
    },
    moneySupply: runtime.state.world.moneySupply + cents,
  });
}

function grantGoods(
  runtime: OpenSocietyRuntime,
  agentId: string,
  commodity: string,
  quantity: number,
) {
  const agent = runtime.state.world.agents[agentId]!;
  Object.assign(runtime.state.world, {
    agents: {
      ...runtime.state.world.agents,
      [agentId]: {
        ...agent,
        inventory: {
          ...agent.inventory,
          [commodity]: (agent.inventory[commodity] ?? 0) + quantity,
        },
      },
    },
  });
}

function invokeAi(
  runtime: OpenSocietyRuntime,
  actorId: string,
  name: string,
  args: Record<string, unknown>,
) {
  const res = runtime.invoke(actorId, { name, arguments: args, requestId: reqId(name) });
  return res as unknown as AiToolOk<Record<string, unknown>> | AiToolErr;
}

describe('Item 155 Shift-Left domain audit root fixes', () => {
  test('1a. timber-farm opens with valid operatingPolicy covering 原木 and shelves it at restock boundary', () => {
    const { runtime, manifest } = bootCountyG2(150);
    const farm = runtime.state.world.enterprises['timber-farm'];
    expect(farm).toBeDefined();
    expect(farm!.operatingPolicy).toBeDefined();
    const logSku = farm!.operatingPolicy!.skus['原木'];
    expect(logSku).toBeDefined();
    expect(logSku!.retailPriceCents).toBeGreaterThan(0);
    expect(logSku!.targetShelf).toBeGreaterThan(0);
    expect(logSku!.targetStock).toBe(0);

    const out = runEnterpriseAutoRestock({
      world: runtime.state.world,
      manifest,
      requestId: 'item155-timber-restock',
      boundary: 6 * 3_600_000,
      nextSequence: runtime.state.worldSequence + 1,
    });
    const logOffer = Object.values(out.world.residentCommerce?.offers ?? {}).find(
      (o) =>
        o.active &&
        o.counter === true &&
        o.sellerAccount?.kind === 'enterprise' &&
        o.sellerAccount.id === 'timber-farm' &&
        o.commodity === '原木',
    );
    expect(logOffer).toBeDefined();
    expect(logOffer!.shelf).toBeGreaterThan(0);
    expect(logOffer!.placeId).toBe(farm!.placeId);
  });

  test('1b. unplaced startup set_line auto-seeds primary output SKU and projects shelf onto county-market for real sale', () => {
    const { runtime } = bootCountyG2(150);
    const adults = adultIds(runtime);
    const owner = adults.find(
      (id) =>
        runtime.state.world.agents[id]!.residenceLocationId !== null &&
        !Object.values(runtime.state.world.enterprises).some((e) => e.ownerAgentId === id),
    )!;
    const buyer = adults.find((id) => id !== owner)!;
    const homeId = runtime.state.world.agents[owner]!.residenceLocationId!;
    const initialMarket = 'county-market';
    expect(runtime.state.world.locations[initialMarket]).toBeDefined();

    grantCash(runtime, owner, 500_000);
    grantCash(runtime, buyer, 100_000);
    moveAgentTo(runtime, owner, homeId);
    runtime.beginTurn(owner);

    const founded = invokeAi(runtime, owner, 'ai.business', {
      act: 'found',
      firmId: '海燕豆腐坊',
      amountYuan: 2000,
      quantity: 1,
      note: 'catering',
    });
    expect(founded.ok).toBe(true);
    const firm = Object.values(runtime.state.world.enterprises).find(
      (e) => e.ownerAgentId === owner && e.name === '海燕豆腐坊',
    )!;
    expect(firm.placeId).toBeUndefined();
    expect(resolveEnterpriseTradingPlaceId(runtime.state.world, firm)).toBe(initialMarket);

    // Find a real firm recipe whose primary output has a seeded market pool reference price.
    const recipe = (runtime.manifest.townDefinition?.w1?.production?.recipes ?? []).find(
      (r) =>
        Object.keys(r.outputs).length > 0 &&
        Object.values(runtime.state.world.marketPools).some(
          (p) => p.commodity === Object.keys(r.outputs)[0]!,
        ),
    );
    expect(recipe).toBeDefined();
    const outGood = Object.keys(recipe!.outputs)[0]!;

    // Set firm untagged (just like a fresh startup) and seed produced stock in warehouse.
    Object.assign(runtime.state.world, {
      enterprises: {
        ...runtime.state.world.enterprises,
        [firm.enterpriseId]: {
          ...runtime.state.world.enterprises[firm.enterpriseId]!,
          industryTag: undefined,
          inventory: { [outGood]: 10 },
        },
      },
    });

    const lineRes = invokeAi(runtime, owner, 'ai.business', {
      act: 'set_line',
      firmId: firm.enterpriseId,
      target: recipe!.id,
    });
    expect(lineRes.ok, lineRes.ok ? undefined : JSON.stringify(lineRes)).toBe(true);

    const updatedFirm = runtime.state.world.enterprises[firm.enterpriseId]!;
    expect(updatedFirm.operatingPolicy?.skus[outGood]).toBeDefined();
    expect(updatedFirm.operatingPolicy!.skus[outGood]!.retailPriceCents).toBeGreaterThan(0);

    const offer = Object.values(runtime.state.world.residentCommerce?.offers ?? {}).find(
      (o) =>
        o.active &&
        o.counter === true &&
        o.sellerAccount?.kind === 'enterprise' &&
        o.sellerAccount.id === firm.enterpriseId &&
        o.commodity === outGood,
    );
    expect(offer).toBeDefined();
    expect(offer!.placeId).toBe(initialMarket);
    expect(offer!.shelf).toBeGreaterThan(0);
    runtime.finishTurn(owner, { summary: 'owner' });

    // Buyer stands at county-market and purchases directly from the unplaced startup's stall.
    const cashBefore = runtime.state.world.enterprises[firm.enterpriseId]!.balance;
    moveAgentTo(runtime, buyer, initialMarket);
    runtime.beginTurn(buyer);
    const bought = invokeAi(runtime, buyer, 'ai.trade', {
      act: 'buy',
      item: offer!.id,
      quantity: 2,
    });
    expect(bought.ok, bought.ok ? undefined : JSON.stringify(bought)).toBe(true);
    const cashAfter = runtime.state.world.enterprises[firm.enterpriseId]!.balance;
    expect(cashAfter).toBeGreaterThan(cashBefore);
    runtime.finishTurn(buyer, { summary: 'buyer' });
  });

  test('2. inventory write-boundary snaps <=1e-6 dust to zero and deletes key; eat consumes >=0.01 fractional tail clean', () => {
    const start = { 猪肉: 0.3 };
    const dusted = removeInventory(start, '猪肉', 0.3 - 6.245e-17);
    expect(Object.hasOwn(dusted, '猪肉')).toBe(false);

    const addedDust = addInventory({}, '大米', 5e-7);
    expect(Object.hasOwn(addedDust, '大米')).toBe(false);

    const roundedClean = addInventory({ 面粉: 0.1 }, '面粉', 0.2);
    expect(roundedClean['面粉']).toBe(0.3);

    // Eating a 0.05 fractional tail clears it to zero and scales satiety proportionally.
    const { runtime } = bootCountyG2(150);
    const actor = adultIds(runtime)[0]!;
    Object.assign(runtime.state.world, {
      agents: {
        ...runtime.state.world.agents,
        [actor]: {
          ...runtime.state.world.agents[actor]!,
          physiology: { ...runtime.state.world.agents[actor]!.physiology, satiety: 40 },
          inventory: { 猪肉: 0.05 },
        },
      },
    });
    runtime.beginTurn(actor);
    const eaten = invokeAi(runtime, actor, 'ai.live', { act: 'eat', target: '猪肉' });
    expect(eaten.ok, eaten.ok ? undefined : JSON.stringify(eaten)).toBe(true);
    expect(Object.hasOwn(runtime.state.world.agents[actor]!.inventory, '猪肉')).toBe(false);
    expect(runtime.state.world.agents[actor]!.physiology.satiety).toBeGreaterThan(40);
    runtime.finishTurn(actor, { summary: 'ate-tail' });
  });

  test('3. teen (16-17) can join/work non-hazardous shop job while child (<16) is blocked; study defaults to 3h; free-activity calm interval >= 90m', () => {
    const { runtime } = bootCountyG2(150);
    const allAgents = Object.keys(runtime.state.world.agents).sort();
    const teenId = allAgents.find((id) => {
      const age = ageDaysOf(runtime.state, id);
      return age !== undefined && age >= 16 * 365 && age < 18 * 365;
    })!;
    const childId = allAgents.find((id) => {
      const age = ageDaysOf(runtime.state, id);
      return (
        age !== undefined &&
        age >= 6 * 365 &&
        age < 16 * 365 &&
        legalCapacityOf(runtime.state, id) === 'everyday'
      );
    })!;
    expect(legalCapacityOf(runtime.state, teenId)).toBe('everyday-and-work');
    expect(legalCapacityOf(runtime.state, childId)).toBe('everyday');

    const heavyOccs = new Set(runtime.state.childhood?.work.heavyOccupations ?? []);
    const lightFirm = Object.values(runtime.state.world.enterprises).find(
      (e) => e.status === 'active' && !heavyOccs.has(e.occupationName),
    )!;
    Object.assign(runtime.state.world, {
      enterprises: {
        ...runtime.state.world.enterprises,
        [lightFirm.enterpriseId]: {
          ...lightFirm,
          maxEmployees: lightFirm.employeeAgentIds.length + 2,
          jobPosting: { wageOffer: 12_000, openSlots: lightFirm.employeeAgentIds.length + 2 },
        },
      },
    });

    runtime.beginTurn(childId);
    const childJoin = invokeAi(runtime, childId, 'ai.business', {
      act: 'apply_job',
      firmId: lightFirm.enterpriseId,
    });
    expect(childJoin.ok).toBe(false);
    expect((childJoin as AiToolErr).error).toBe('no-legal-capacity');
    runtime.finishTurn(childId, { summary: 'child-study' });

    // Teen pure free-activity wake enforces calm interval >= 90 minutes.
    runtime.beginTurn(teenId);
    const finished = runtime.finishTurn(teenId, { summary: 'teen-idle' });
    expect(finished.nextWakeAt - finished.startedAt).toBeGreaterThanOrEqual(
      MIN_CALM_FREE_ACTIVITY_MS,
    );

    // Teen can apply and join the non-hazardous local firm.
    runtime.beginTurn(teenId);
    const teenJoin = invokeAi(runtime, teenId, 'ai.business', {
      act: 'apply_job',
      firmId: lightFirm.enterpriseId,
    });
    expect(teenJoin.ok, teenJoin.ok ? undefined : JSON.stringify(teenJoin)).toBe(true);
    expect(hasActiveFormalEmployment(runtime.state.world, teenId)).toBe(true);

    // Teen study defaults to 3h (10800s) block when quantity is omitted.
    const school = Object.values(runtime.state.world.locations).find(
      (l) => l.kind === 'education',
    )!;
    moveAgentTo(runtime, teenId, school.locationId);
    grantCash(runtime, teenId, 50_000);
    const studied = invokeAi(runtime, teenId, 'ai.live', { act: 'study' });
    expect(studied.ok, studied.ok ? undefined : JSON.stringify(studied)).toBe(true);
    const actTime = runtime.state.world.activityTimeByAgent[teenId];
    expect(actTime?.activity).toBe('education');
    expect(actTime!.availableAt - runtime.state.world.clock.now).toBe(10_800_000);
    runtime.finishTurn(teenId, { summary: 'teen-study' });
  });

  test('4. on-shift (labor) allows eating hand-inventory food in-place and owner set_policy without cancelling shift', () => {
    const { runtime } = bootCountyG2(150);
    const firm = Object.values(runtime.state.world.enterprises).find(
      (e) => e.status === 'active' && e.placeId !== undefined,
    )!;
    const owner = firm.ownerAgentId;
    const now = runtime.state.world.clock.now;
    const shiftEnd = now + 4 * 3_600_000;
    grantGoods(runtime, owner, '挂面', 2);
    Object.assign(runtime.state.world, {
      agents: {
        ...runtime.state.world.agents,
        [owner]: {
          ...runtime.state.world.agents[owner]!,
          locationId: asLocationId(firm.placeId!),
          physiology: { ...runtime.state.world.agents[owner]!.physiology, satiety: 40 },
        },
      },
    });
    Object.assign(runtime.state.world, {
      activityTimeByAgent: {
        ...runtime.state.world.activityTimeByAgent,
        [owner]: {
          activity: 'labor',
          startedAt: now,
          availableAt: shiftEnd,
          durationSeconds: 4 * 3600,
          commandType: 'AgentWork',
          policyVersion: 'exclusive-agent-activity-time-v2',
          settlementTiming: 'effects-at-completion',
        },
      },
    });

    runtime.beginTurn(owner);
    const eatRes = invokeAi(runtime, owner, 'ai.live', { act: 'eat', target: '挂面', quantity: 1 });
    expect(eatRes.ok, eatRes.ok ? undefined : JSON.stringify(eatRes)).toBe(true);
    expect(runtime.state.world.activityTimeByAgent[owner]?.activity).toBe('labor');
    expect(runtime.state.world.activityTimeByAgent[owner]?.availableAt).toBe(shiftEnd);

    const policyRes = invokeAi(runtime, owner, 'ai.business', {
      act: 'set_policy',
      firmId: firm.enterpriseId,
      policy: {
        autoRestock: true,
        preferLocal: true,
        cashReserveYuan: 100,
        skus: { 挂面: { retailPriceYuan: 8, targetShelf: 10, targetStock: 0 } },
      },
    });
    expect(policyRes.ok, policyRes.ok ? undefined : JSON.stringify(policyRes)).toBe(true);
    expect(runtime.state.world.activityTimeByAgent[owner]?.activity).toBe('labor');
    expect(runtime.state.world.activityTimeByAgent[owner]?.availableAt).toBe(shiftEnd);
    runtime.finishTurn(owner, { summary: 'on-shift-ok' });
  });

  test('6. execGov unifies vote & elect for offices, election:* prefix, and proposals', () => {
    const { runtime } = bootCountyG2(40);
    const [cand1, voter1, voter2] = adultIds(runtime);
    runtime.beginTurn(cand1!);
    const stood = invokeAi(runtime, cand1!, 'ai.gov', {
      act: 'stand',
      target: 'mayor',
      text: '实事求是修路护农',
    });
    expect(stood.ok, stood.ok ? undefined : JSON.stringify(stood)).toBe(true);
    runtime.finishTurn(cand1!, { summary: 'stand' });

    // `civic_governance(action="vote_bill", bill_or_target_id= "mayor", choice= cand1)` succeeds.
    runtime.beginTurn(voter1!);
    const v1 = invokeAi(runtime, voter1!, 'ai.gov', {
      act: 'vote',
      target: 'mayor',
      value: cand1!,
    });
    expect(v1.ok, v1.ok ? undefined : JSON.stringify(v1)).toBe(true);
    expect(
      runtime.state.world.publicGovernance!.authority.offices!.seats['mayor']!.ballots[voter1!]
        ?.candidateId,
    ).toBe(cand1);
    runtime.finishTurn(voter1!, { summary: 'vote-1' });

    // `civic_governance(action="vote_bill", bill_or_target_id= "election=mayor", choice= cand1)` also routes cleanly.
    runtime.beginTurn(voter2!);
    const bad = invokeAi(runtime, voter2!, 'ai.gov', {
      act: 'vote',
      target: 'election:mayor',
      value: 'nonexistent-person',
    });
    expect(bad.ok).toBe(false);
    expect((bad as AiToolErr).error).toBe('candidate-required');
    expect((bad as AiToolErr).candidates?.some((c) => c.id === cand1)).toBe(true);

    const v2 = invokeAi(runtime, voter2!, 'ai.gov', {
      act: 'vote',
      target: 'election:mayor',
      value: cand1!,
    });
    expect(v2.ok, v2.ok ? undefined : JSON.stringify(v2)).toBe(true);
    expect(
      runtime.state.world.publicGovernance!.authority.offices!.seats['mayor']!.ballots[voter2!]
        ?.candidateId,
    ).toBe(cand1);
    runtime.finishTurn(voter2!, { summary: 'vote-2' });
  });
});
