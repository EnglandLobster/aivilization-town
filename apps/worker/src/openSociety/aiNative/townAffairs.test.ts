/** Posts of the town, its firms, its boards and books, and who can be written to: faults of real runs. */
import { asAgentId } from '@aivilization/sim-core';
import { commerceFreedomStateOf, listedParcels, permitsOf } from '@aivilization/world';
import { afterEach, describe, expect, test } from 'vitest';
import { canMessage } from '../communicationTools';
import {
  adultsOf,
  advanceTo,
  bootTown,
  callTool,
  closeTowns,
  giveCash,
  moveTo,
} from '../testFixtures/townForTools';
import { houseTypesOf } from '../property/houseTypes';
import type { OpenSocietyRuntime } from '../runtime';
import type { AiToolErr, AiToolOk } from './index';

afterEach(closeTowns);

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const does = (
  runtime: OpenSocietyRuntime,
  id: string,
  name: string,
  args: Record<string, unknown>,
) => {
  const said = callTool(runtime, id, name, args);
  expect(said.ok, `${name} ${JSON.stringify(said)}`).toBe(true);
  return (said as AiToolOk).data as Record<string, unknown>;
};
const refused = (
  runtime: OpenSocietyRuntime,
  id: string,
  name: string,
  args: Record<string, unknown>,
) => (callTool(runtime, id, name, args) as AiToolErr).error;
/** Puts somebody in a job, as the opening would have. */
const setJob = (runtime: OpenSocietyRuntime, id: string, job: string | null) =>
  Object.assign(runtime.state.world, {
    agents: {
      ...runtime.state.world.agents,
      [id]: { ...runtime.state.world.agents[id]!, job },
    },
  });

describe('town affairs', () => {
  test('who runs a firm of the town is on its staff, may leave it, and may hold a post', () => {
    const { runtime } = bootTown({ count: 150, withLife: true });
    const station = () => runtime.state.world.enterprises['power-station']!;
    const manager = String(station().ownerAgentId);
    expect(station().employeeAgentIds).toContain(manager);

    moveTo(runtime, manager, station().placeId!);
    const before = runtime.state.world.agents[manager]!.balance;
    does(runtime, manager, 'work_shift', { action: 'start', firm_id: 'power-station', hours: 4 });
    advanceTo(runtime, runtime.state.world.clock.now + 5 * HOUR, 'shift');
    expect(runtime.state.world.agents[manager]!.balance).toBeGreaterThan(before);
    // Paid by the minute, and one line of the day in the book for each thing it was for.
    const books = does(runtime, manager, 'query_table', { topic: 'ledger', filter: '工钱' });
    const wages = (books.entries as { amount_yuan: number; account: string }[]).filter(
      ({ account }) => account === 'you',
    );
    expect(wages).toHaveLength(1);
    expect(wages[0]!.amount_yuan).toBeGreaterThan(50);

    does(runtime, manager, 'job_employment', { action: 'apply', public_post: '护士' });
    does(runtime, manager, 'job_employment', { action: 'leave', firm_id: 'power-station' });
    expect(station().ownerAgentId).not.toBe(manager);
    expect(station().status).toBe('active');
    expect(station().employeeAgentIds).not.toContain(asAgentId(manager));
    expect(runtime.state.world.agents[manager]!.job).toBeNull();
  }, 60_000);

  test('a post of the town is in the way of running a shop, a job of the same name is not', () => {
    const { runtime } = bootTown({ count: 40, withLife: true });
    const { enterprises } = runtime.state.world;
    const firm = Object.values(enterprises).find((one) => one.employeeAgentIds.length > 0)!;
    const hand = String(firm.employeeAgentIds[0]);
    const idle = adultsOf(runtime).filter(
      (id) =>
        runtime.state.world.agents[id]!.job === null &&
        Object.values(enterprises).every((one) => String(one.ownerAgentId) !== id),
    );
    const [servant, builder, partner] = idle as [string, string, string];
    for (const id of [hand, servant, builder, partner]) giveCash(runtime, id, 1_000_00);
    setJob(runtime, hand, '护士');
    setJob(runtime, servant, '护士');
    setJob(runtime, builder, '建筑工');
    const opens = { action: 'found', amount_yuan: 100, industry_tag: 'retail' };
    // A firm's hand, and one who works by the day at the building sites, are no servants of the town.
    does(runtime, hand, 'manage_enterprise', { ...opens, firm_name: '甲' });
    does(runtime, builder, 'manage_enterprise', { ...opens, firm_name: '乙' });
    expect(refused(runtime, servant, 'manage_enterprise', { ...opens, firm_name: '丙' })).toBe(
      'public-post-or-firm',
    );
    // Nor do others make a servant of the town the head of theirs: they hear so before anybody signs.
    const together = {
      ...opens,
      firm_name: '丁',
      partners: [
        { person: partner, share_percent: 80 },
        { person: servant, share_percent: 20, amount_yuan: 100 },
      ],
    };
    expect(refused(runtime, partner, 'manage_enterprise', { ...together, run_by: servant })).toBe(
      'public-post-or-firm',
    );

    // Whoever runs a shop reads that the posts are not for them.
    const jobs = does(runtime, builder, 'query_table', { topic: 'jobs', filter: '护士' });
    expect(JSON.stringify(jobs)).toContain('runs-a-firm');
  }, 60_000);

  test('what the mayor asks of the town another office decides', () => {
    const { runtime } = bootTown({ count: 150, withLife: true });
    advanceTo(runtime, runtime.state.world.clock.now + 300_000, 'seats');
    const { seats } = runtime.state.world.publicGovernance!.authority.offices!;
    const mayor = seats['mayor']!.holder!.residentId;
    const judge = seats['judge']!.holder!.residentId;
    const terms = runtime.manifest.townDefinition!.w3!.landGrant!;
    const lot = listedParcels(runtime.state.world, terms).find(
      ({ method }) => method === 'homestead-allocation',
    )!.parcelId;
    giveCash(runtime, mayor, 500_000_00);
    // Somebody else has asked for the same lot: what the mayor asks for is still for the mayor.
    const [other] = adultsOf(runtime, [mayor, judge]);
    giveCash(runtime, other!, 5_000_00);
    does(runtime, other!, 'build_on_land', { action: 'land_grant', parcel_id: lot });
    does(runtime, mayor, 'build_on_land', { action: 'land_grant', parcel_id: lot });
    const asked = Object.values(runtime.state.agreements!.agreements).find(
      ({ proposerId, status }) => proposerId === mayor && status === 'open',
    )!;
    expect(asked.counterpartyIds).toEqual([judge]);
    does(runtime, judge, 'respond_agreement', { ref_id: asked.id, answer: 'accept' });

    const house = houseTypesOf(runtime.manifest.townDefinition!).find(
      (type) => type.areaSqm < 120 && type.uses.every((use) => use === 'residential'),
    )!.houseTypeId;
    does(runtime, mayor, 'build_on_land', {
      action: 'permit_apply',
      parcel_id: lot,
      house_type: house,
    });
    const permit = Object.values(permitsOf(runtime.state.world)).find(
      ({ applicantId }) => applicantId === mayor,
    )!.permitId;
    const decide = { action: 'permit_decide', permit_id: permit, decision: 'grant' };
    expect(refused(runtime, mayor, 'build_on_land', decide)).toBe('permit:self-decision');
    does(runtime, judge, 'build_on_land', decide);
  }, 60_000);

  test('the boards are searched by who wrote, what of and the post itself', () => {
    const { runtime } = bootTown({ count: 40 });
    const [writer, reader] = adultsOf(runtime) as [string, string];
    const long = `出旧自行车一辆，${'车况很好。'.repeat(30)}八成新，有意面谈。`;
    does(runtime, writer, 'post_public', { action: 'post', title: '出旧车', text: long });
    const posts = (filter?: string) =>
      does(runtime, reader, 'query_table', {
        topic: 'board',
        ...(filter === undefined ? {} : { filter }),
      }).posts as { id: string; content: string; author_name: string }[];
    const [listed] = posts();
    expect(listed!.content.length).toBeLessThan(100);
    for (const asked of [listed!.id, listed!.author_name, writer, '自行车'])
      expect(posts(asked).map(({ content }) => content)).toEqual([long]);
    expect(posts('没有人写过的东西')).toEqual([]);
  });

  test('one writes back to whoever spoke to them, and to whoever deals with the public', () => {
    const { runtime } = bootTown({ count: 150, withLife: true });
    const { enterprises } = runtime.state.world;
    const heads = new Set(Object.values(enterprises).map((one) => String(one.ownerAgentId)));
    const plain = adultsOf(runtime).filter((id) => !heads.has(id));
    const caller = plain[0]!;
    const called = plain.find(
      (id) =>
        id !== caller &&
        !canMessage(runtime.state, caller, id) &&
        !canMessage(runtime.state, id, caller),
    )!;
    for (const id of [caller, called]) moveTo(runtime, id, 'county-market');
    does(runtime, caller, 'talk', { to_person: called, text: '你家的伞借我用用？' });
    moveTo(runtime, caller, 'county-gate');
    // They were gone before the answer: it reaches them all the same, and they can go on from there.
    does(runtime, called, 'talk', { to_person: caller, text: '来拿吧。', swap_contacts: true });
    expect(canMessage(runtime.state, caller, called)).toBe(true);

    const stranger = plain.find(
      (id) => ![caller, called].includes(id) && !canMessage(runtime.state, caller, id),
    )!;
    expect(refused(runtime, caller, 'talk', { to_person: stranger, text: '在吗' })).toBe(
      'no-contact',
    );
    does(runtime, stranger, 'post_public', { action: 'post', title: '找活', text: '会做木工。' });
    does(runtime, caller, 'talk', { to_person: stranger, text: '看到你找活。' });
    const boss = String(enterprises['supermarket']!.ownerAgentId);
    expect(canMessage(runtime.state, caller, boss)).toBe(true);
  }, 60_000);

  test('a closed shop is off the books of the town, and opens again under its old name', () => {
    const { runtime } = bootTown({ count: 150, withLife: true });
    const old = runtime.state.world.enterprises['barber']!;
    const keeper = String(old.ownerAgentId);
    moveTo(runtime, keeper, old.placeId!);
    does(runtime, keeper, 'set_shop_policy', {
      firm_id: 'barber',
      service_name: '理发',
      service_price_yuan: 30,
      service_minutes: 30,
    });
    const habits = () =>
      (runtime.state.residents[keeper]!.routines ?? []).filter(
        ({ spec, status }) => spec.kind === 'commute-work' && status !== 'cancelled',
      );
    const venues = () =>
      Object.values(commerceFreedomStateOf(runtime.state.world)!.venues.venues).filter(
        ({ active, serviceLabel }) => active && serviceLabel === '理发',
      );
    expect(venues()).toHaveLength(1);
    does(runtime, keeper, 'manage_enterprise', { action: 'close', firm_id: 'barber' });
    expect(venues()).toEqual([]);
    expect(habits()).toEqual([]);
    const gone = callTool(runtime, keeper, 'manage_enterprise', {
      action: 'fund',
      firm_id: 'barber',
      amount_yuan: 100,
    });
    expect(JSON.stringify(gone)).toContain('重新注册');
    does(runtime, keeper, 'manage_enterprise', {
      action: 'found',
      firm_name: old.name,
      amount_yuan: 5_000,
      industry_tag: 'service',
      place_id: old.placeId,
    });
  }, 60_000);

  test('a short shift says what it comes to before anybody signs', () => {
    const { runtime } = bootTown({ count: 150, withLife: true });
    const boss = String(runtime.state.world.enterprises['supermarket']!.ownerAgentId);
    const hand = adultsOf(runtime, [boss]).find(
      (id) => runtime.state.world.agents[id]!.job === null,
    )!;
    for (const id of [boss, hand]) moveTo(runtime, id, 'county-market');
    const offered = callTool(runtime, boss, 'job_employment', {
      action: 'hire',
      firm_id: 'supermarket',
      employee_id: hand,
      daily_wage_yuan: 120,
      work_from: '12:00',
      work_until: '16:00',
    });
    expect(offered.ok, JSON.stringify(offered)).toBe(true);
    expect(JSON.stringify(offered)).toContain('一天 60 元');
    expect(runtime.state.world.clock.now).toBeLessThan(DAY);
  }, 60_000);
});
