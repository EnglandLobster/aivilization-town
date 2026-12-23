/** Who can be written to without having asked for it. */
import { afterEach, describe, expect, test } from 'vitest';
import { canMessage } from '../communicationTools';
import { OpenSocietyRuntime } from '../runtime';
import {
  adultsOf,
  bootTown,
  callTool,
  closeTowns,
  giveCash,
  moveTo,
} from '../testFixtures/townForTools';
import type { OpenSocietyState } from '../types';

afterEach(closeTowns);

const reach = (state: OpenSocietyState, a: string, b: string): boolean =>
  canMessage(state, a, b) && canMessage(state, b, a);

describe('contacts that come with a relation', () => {
  test('a town opens with those of its employers, debts and tenancies', () => {
    const { runtime } = bootTown({ count: 150 });
    const { state } = runtime;
    const { agents, enterprises } = state.world;
    const pairs = [
      ...Object.values(enterprises).flatMap((firm) =>
        firm.employeeAgentIds.map((id) => [firm.ownerAgentId, id] as const),
      ),
      ...Object.values(state.agreements!.obligations).map(
        (one) => [one.debtorId, one.creditorId] as const,
      ),
      ...runtime.manifest.townDefinition!.gen2!.tenure!.tenancies.map(
        (one) => [one.landlordId, one.tenantId] as const,
      ),
    ].filter(([a, b]) => a !== b && agents[a] !== undefined && agents[b] !== undefined);
    expect(pairs.length).toBeGreaterThan(50);
    expect(pairs.filter(([a, b]) => !reach(state, a, b))).toEqual([]);
  });

  test('taking a job and signing for something to come bring them; a stranger is still asked', () => {
    const { runtime, root, manifest } = bootTown({ count: 150, withLife: true });
    const stranger = (of: string, but: readonly string[] = []) =>
      adultsOf(runtime, [of, ...but]).find(
        (id) =>
          runtime.state.world.agents[id]!.job === null &&
          !canMessage(runtime.state, of, id) &&
          !canMessage(runtime.state, id, of),
      )!;
    const boss = runtime.state.world.enterprises['supermarket']!.ownerAgentId;
    const clerk = stranger(boss);
    const posted = callTool(runtime, boss, 'job_employment', {
      action: 'post_job',
      firm_id: 'supermarket',
      open_slots: 1,
      daily_wage_yuan: 150,
    });
    expect(posted.ok, JSON.stringify(posted)).toBe(true);
    const joined = callTool(runtime, clerk, 'job_employment', {
      action: 'apply',
      firm_id: 'supermarket',
    });
    expect(joined.ok, JSON.stringify(joined)).toBe(true);
    expect(reach(runtime.state, boss, clerk)).toBe(true);

    const lender = stranger(boss, [clerk]);
    const borrower = stranger(lender, [boss, clerk]);
    giveCash(runtime, lender, 100_00);
    for (const id of [lender, borrower]) moveTo(runtime, id, 'county-market');
    const offered = callTool(runtime, lender, 'propose_agreement', {
      template: 'loan',
      to_person: borrower,
      text: '借 50 元，3 天后还 52 元',
      amount_yuan: 50,
      repay_yuan: 52,
      due_time: '3 天后',
    });
    expect(offered.ok, JSON.stringify(offered)).toBe(true);
    // An offer ties nobody.
    expect(canMessage(runtime.state, lender, borrower)).toBe(false);
    const { id } = Object.values(runtime.state.agreements!.agreements).find(
      (one) => one.status === 'open' && one.proposerId === lender,
    )!;
    const signed = callTool(runtime, borrower, 'respond_agreement', {
      ref_id: id,
      answer: 'accept',
    });
    expect(signed.ok, JSON.stringify(signed)).toBe(true);
    expect(reach(runtime.state, lender, borrower)).toBe(true);
    expect(canMessage(runtime.state, clerk, borrower)).toBe(false);

    const contacts = runtime.state.w2b!.families['contacts'];
    runtime.close();
    const again = new OpenSocietyRuntime(root, manifest);
    expect(again.state.w2b!.families['contacts']).toEqual(contacts);
    again.close();
  });
});
