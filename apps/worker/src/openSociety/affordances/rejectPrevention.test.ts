/** Menus and the brief do not offer actions the world would refuse right now. */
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

import { asLocationId } from '@aivilization/sim-core';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fresh(): OpenSocietyRuntime {
  const root = mkdtempSync(join(tmpdir(), 'reject-prevention-'));
  roots.push(root);
  const runtime = new OpenSocietyRuntime(
    root,
    createTownManifest({ profile: 'county-g2', count: 150, ...townV2LifeFeatures(1) }),
  );
  runtimes.push(runtime);
  return runtime;
}

function adultPair(runtime: OpenSocietyRuntime): [string, string] {
  const adults = Object.keys(runtime.state.residents)
    .filter((id) => legalCapacityOf(runtime.state, id) === 'full')
    .sort();
  expect(adults.length).toBeGreaterThanOrEqual(2);
  return [adults[0]!, adults[1]!];
}

const waitingOf = (runtime: OpenSocietyRuntime, actorId: string, requestId: string): string[] => {
  const look = runtime.invoke(actorId, {
    name: 'affordances.look',
    arguments: {},
    requestId,
  });
  expect(look.ok, look.error).toBe(true);
  return (look.data as { waitingForYou?: string[] }).waitingForYou ?? [];
};

test('governance refusals say what to read next and list standing candidates', () => {
  const runtime = fresh();
  const [adult] = adultPair(runtime);
  runtime.beginTurn(adult);
  const missing = runtime.invoke(adult, {
    name: 'governance.read',
    arguments: { id: 'do-missing-proposal' },
    requestId: 'gov-missing',
  });
  expect(missing.ok).toBe(false);
  expect(missing.error).toBe('public-proposal-not-found');
  expect((missing.data as { next?: string } | null)?.next).toContain('governance list');
  const offices = runtime.state.world.publicGovernance?.authority.offices;
  expect(offices).toBeDefined();
  const office = offices!.offices[0]!.id;
  const elect = runtime.invoke(adult, {
    name: 'governance.elect',
    arguments: { office, candidate: 'not-a-resident' },
    requestId: 'gov-elect',
  });
  expect(elect.ok).toBe(false);
  expect(elect.error).toBe('public-office-candidate-not-standing');
  const data = elect.data as { next?: string; candidates?: unknown[] } | null;
  expect(data?.next).toContain('candidates');
  expect(Array.isArray(data?.candidates)).toBe(true);
  runtime.finishTurn(adult, { summary: 'tested' });
});

test('an open offer whose handover cannot happen now is explained, offers no accept handle, and becomes acceptable once they meet', () => {
  const runtime = fresh();
  const [seller, buyer] = adultPair(runtime);
  const agents = runtime.state.world.agents as unknown as Record<
    string,
    { locationId: ReturnType<typeof asLocationId> | null; inventory: Record<string, number> }
  >;
  agents[seller]!.locationId = asLocationId('county-home-1');
  agents[buyer]!.locationId = asLocationId('county-home-2');
  agents[seller]!.inventory['大米'] = 5;

  runtime.beginTurn(seller);
  const proposed = runtime.invoke(seller, {
    name: 'agreements.propose',
    arguments: {
      to: buyer,
      text: '卖你一份大米，当场交货',
      legs: [
        { kind: 'deliver', from: 'me', commodity: '大米', quantity: 1 },
        { kind: 'pay', from: 'them', amount: '10 元' },
      ],
    },
    requestId: 'propose-handover',
  });
  expect(proposed.ok, proposed.error).toBe(true);
  const proposalId = (proposed.data as { proposed: string }).proposed;
  runtime.finishTurn(seller, { summary: 'proposed' });

  runtime.beginTurn(buyer);
  const blocked = waitingOf(runtime, buyer, 'look-blocked').join('\n');
  expect(blocked).toContain('现在先别答应');
  expect(blocked).toContain('不在同一处');
  expect(blocked).toContain('拒绝 do [');
  expect(blocked).not.toContain('答应 do [');
  const direct = runtime.invoke(buyer, {
    name: 'agreements.respond',
    arguments: { ref: proposalId, answer: 'accept' },
    requestId: 'accept-blocked',
  });
  expect(direct.ok).toBe(false);
  expect(direct.error).toBe('goods-not-handed-over');

  agents[buyer]!.locationId = asLocationId('county-home-1');
  const open = waitingOf(runtime, buyer, 'look-meeting').join('\n');
  expect(open).not.toContain('现在先别答应');
  const handle = /答应 do \[(h[0-9a-z]+)\]/u.exec(open)?.[1];
  expect(handle).toBeDefined();
  const accepted = runtime.invoke(buyer, {
    name: 'affordances.do',
    arguments: { handle: handle! },
    requestId: 'accept-handle',
  });
  expect(accepted.ok, accepted.error).toBe(true);
  runtime.finishTurn(buyer, { summary: 'accepted' });
});

test('a shift offer with unreadable clock fields is refused at propose; a valid one already clashing with the keeper’s habit says so and hides accept', () => {
  const runtime = fresh();
  const [manager, keeper] = adultPair(runtime);
  runtime.beginTurn(manager);
  const bad = runtime.invoke(manager, {
    name: 'agreements.propose',
    arguments: {
      to: keeper,
      text: '请按班上工',
      template: 'shift',
      values: {
        occupation: '店员',
        place: 'county-grocery',
        leaveAt: '第 2 天 16:00',
        workUntil: '第 2 天 20:00',
      },
    },
    requestId: 'propose-bad-shift',
  });
  expect(bad.ok).toBe(false);
  expect(bad.error).toBe('routine-spec-incomplete');
  expect(runtime.state.agreements!.openAgreements).toEqual([]);

  const keeperResident = runtime.state.residents[keeper] as unknown as {
    routines: unknown[];
  };
  keeperResident.routines = [
    ...(keeperResident.routines ?? []),
    {
      id: 'founding-draft',
      ownerId: keeper,
      revision: 1,
      status: 'draft',
      origin: 'founding-draft',
      spec: {
        kind: 'commute-work',
        leaveAt: '08:00',
        workUntil: '16:00',
        occupationName: '店员',
        placeId: 'county-grocery',
        travel: { mode: 'walk' },
        returnHome: true,
      },
    },
    {
      id: 'routine-current-shift',
      ownerId: keeper,
      revision: 1,
      status: 'active',
      origin: 'resident',
      spec: {
        kind: 'commute-work',
        leaveAt: '09:00',
        workUntil: '17:00',
        occupationName: '磨坊工',
        placeId: 'county-mill',
        travel: { mode: 'walk' },
        returnHome: true,
      },
    },
  ];
  const good = runtime.invoke(manager, {
    name: 'agreements.propose',
    arguments: {
      to: keeper,
      text: '请每天 08:00 到 16:00 在杂货店做店员',
      template: 'shift',
      values: {
        occupation: '店员',
        place: 'county-grocery',
        leaveAt: '08:00',
        workUntil: '16:00',
      },
    },
    requestId: 'propose-good-shift',
  });
  expect(good.ok, good.error).toBe(true);
  const shiftId = (good.data as { proposed: string }).proposed;
  runtime.finishTurn(manager, { summary: 'proposed' });

  runtime.beginTurn(keeper);
  const jobsLook = runtime.invoke(keeper, {
    name: 'affordances.look',
    arguments: { app: '职场' },
    requestId: 'look-jobs',
  });
  expect(jobsLook.ok, jobsLook.error).toBe(true);
  expect((jobsLook.data as { menu: string[] }).menu.join('\n')).not.toContain('开镇前你的上班钟点');
  const waiting = waitingOf(runtime, keeper, 'look-shift').join('\n');
  expect(waiting).toContain('现在先别答应');
  expect(waiting).toContain('时间重叠');
  expect(waiting).not.toContain('答应 do [');
  const direct = runtime.invoke(keeper, {
    name: 'agreements.respond',
    arguments: { ref: shiftId, answer: 'accept' },
    requestId: 'accept-shift',
  });
  expect(direct.ok).toBe(false);
  expect(direct.error).toBe('routine-overlap');
  runtime.finishTurn(keeper, { summary: 'declined' });
});

test('a counter restock line hides a full shelf and caps quantity to shelf headroom', () => {
  const runtime = fresh();
  const [actor] = adultPair(runtime);
  const offer = Object.values(runtime.state.world.residentCommerce!.offers).find(
    (entry) => entry.active && entry.counter === true,
  );
  expect(offer).toBeDefined();
  const agents = runtime.state.world.agents as unknown as Record<
    string,
    {
      locationId: ReturnType<typeof asLocationId> | null;
      residenceLocationId: ReturnType<typeof asLocationId>;
      inventory: Record<string, number>;
    }
  >;
  const agent = agents[actor]!;
  agent.locationId = agent.residenceLocationId;
  agent.inventory[offer!.commodity] = 50;
  const raw = offer as unknown as Record<string, unknown>;
  raw.sellerId = actor;
  delete raw.sellerAccount;
  raw.placeId = agent.residenceLocationId;
  raw.active = true;
  raw.counter = true;
  raw.commodity = offer!.commodity;
  const maxShelf = runtime.state.world.residentCommerce!.counter!.maxShelf;
  raw.shelf = maxShelf;

  runtime.beginTurn(actor);
  const full = runtime.invoke(actor, {
    name: 'affordances.look',
    arguments: { app: '市集', object: offer!.commodity, limit: 30 },
    requestId: 'look-full-shelf',
  });
  expect(full.ok, full.error).toBe(true);
  expect((full.data as { menu: string[] }).menu.join('\n')).not.toContain('补上这里的柜台');

  raw.shelf = maxShelf - 2;
  const roomLook = runtime.invoke(actor, {
    name: 'affordances.look',
    arguments: { app: '市集', object: offer!.commodity, limit: 30 },
    requestId: 'look-room-shelf',
  });
  expect(roomLook.ok, roomLook.error).toBe(true);
  const line = (roomLook.data as { menu: string[] }).menu.find((entry) =>
    entry.includes('补上这里的柜台'),
  );
  expect(line).toBeDefined();
  expect(line).toContain('还能补 2');
  const handle = /^\[(h[0-9a-z]+)\]/u.exec(line!)![1]!;
  const tooMany = runtime.invoke(actor, {
    name: 'affordances.do',
    arguments: { handle, quantity: '5' },
    requestId: 'restock-too-many',
  });
  expect(tooMany.ok).toBe(false);
  expect(tooMany.error).toBe('quantity-not-enough');
  const two = runtime.invoke(actor, {
    name: 'affordances.do',
    arguments: { handle, quantity: '2' },
    requestId: 'restock-two',
  });
  expect(two.ok, two.error).toBe(true);
  expect(runtime.state.world.residentCommerce!.offers[offer!.id]!.shelf).toBe(maxShelf);
  runtime.finishTurn(actor, { summary: 'restocked' });
});
