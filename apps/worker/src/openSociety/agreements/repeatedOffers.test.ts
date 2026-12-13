/**
 * Repeated offers (live run 4: 69 routine-overlap refusals, 13 of 112 offers repeated an earlier one). A
 * proposer sees an offer still waiting and an agreement made, as an order book does; the same offer
 * while one waits is that offer; the same shift a keeper already works is that habit; a shift at
 * the same workplace with other hours moves it; a shift at a place the town does not know is
 * refused with the places meant. Money is not touched and the journal replays.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { digest } from '../journal';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

test('a waiting offer, an agreed shift and a moved shift are each seen once', () => {
  const dir = mkdtempSync(join(tmpdir(), 'repeated-offers-'));
  roots.push(dir);
  const runtime = new OpenSocietyRuntime(
    dir,
    createTownManifest({ profile: 'county-g2', count: 40, ...townV2LifeFeatures(1) }),
  );
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    runtime.beginTurn(actor);
    const result = runtime.invoke(actor, { name, arguments: args, requestId: `rep-${++n}` });
    runtime.finishTurn(actor, { summary: 'test' });
    return result;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const result = call(actor, name, args);
    expect(result.ok, `${name}: ${result.error} ${JSON.stringify(result.data)}`).toBe(true);
    return result.data as Record<string, unknown>;
  };
  const stakes = (id: string) =>
    (
      (runtime.context(id) as { stakes?: { lines: readonly { text: string }[] } }).stakes?.lines ??
      []
    )
      .map((line) => line.text)
      .join('\n');
  const shifts = (id: string) =>
    (runtime.state.residents[id]!.routines ?? []).filter(
      (r) => r.status === 'active' && r.spec.kind === 'commute-work',
    );
  try {
    const firm = Object.values(runtime.state.world.enterprises).find(
      (e) =>
        e.status !== 'closed' &&
        e.employeeAgentIds.some((id) => id !== e.ownerAgentId && shifts(id).length === 0),
    )!;
    const owner = firm.ownerAgentId;
    const orgMenu = () =>
      ok(owner, 'affordances.look', { app: '组织', more: true }).menu as string[];
    const worker = firm.employeeAgentIds.find((id) => id !== owner && shifts(id).length === 0)!;
    const shop =
      Object.keys(runtime.state.world.locations).find(
        (id) => runtime.state.world.locations[id]!.name === firm.name,
      ) ?? firm.placeId!;
    const shift = (leaveAt: string, workUntil: string, place = shop) => ({
      to: worker,
      text: `请你每天 ${leaveAt} 到 ${workUntil} 来上工`,
      template: 'shift',
      values: { occupation: '帮工', place, leaveAt, workUntil },
    });

    // A place by its name is refused with the place it may mean (written as 名字（ID）).
    const named = call(owner, 'agreements.propose', shift('08:00', '16:00', firm.name));
    expect(named.error).toBe('agreement:unknown-place');

    expect(orgMenu().join('\n')).toMatch(new RegExp(`给 .*（${worker}）排班`, 'u'));
    const first = ok(owner, 'agreements.propose', shift('08:00', '16:00'));
    const ref = first.proposed as string;
    // The same offer again while it waits is that offer: nothing new reaches the worker.
    const again = ok(owner, 'agreements.propose', shift('08:00', '16:00'));
    expect(again).toMatchObject({ proposed: ref, already: 'same-offer-waiting' });
    expect(runtime.state.agreements!.openAgreements.filter((id) => id === ref)).toHaveLength(1);
    // (The fishbowl also opens with its tenancy, an accepted rent agreement: opening-tenure-v1.)
    expect(
      Object.values(runtime.state.agreements!.agreements).filter((a) => a.proposerId === owner),
    ).toHaveLength(1);
    // The owner's ledger says it waits; the organisation menu offers no second shift for them.
    expect(stakes(owner)).toContain(`约：你向`);
    expect(stakes(owner)).toContain(`${ref}「`);
    expect(orgMenu().join('\n')).not.toMatch(new RegExp(`给 .*（${worker}）排班`, 'u'));

    ok(worker, 'agreements.respond', { ref, answer: 'accept' });
    expect(shifts(worker)).toHaveLength(1);
    expect(stakes(owner)).toMatch(new RegExp(`约：${ref}「.*」已成约（.*答应了你`, 'u'));
    expect(stakes(worker)).toMatch(new RegExp(`约：${ref}「.*」已成约（你答应了`, 'u'));
    const changeLine = orgMenu().find((line) => line.includes(`（${worker}）改班`));
    expect(changeLine).toContain(`现在按 ${ref} 每天 08:00-16:00 上工`);

    // The same shift offered again after it was agreed: the worker's acceptance keeps the habit.
    const repeat = ok(owner, 'agreements.propose', shift('08:00', '16:00')).proposed as string;
    const brief = runtime.context(worker) as { pendingRequests?: { lines: readonly string[] } };
    expect(brief.pendingRequests?.lines.join('\n')).toContain('你已经按这个班上工');
    const accepted = ok(worker, 'agreements.respond', { ref: repeat, answer: 'accept' });
    expect(accepted.acts).toEqual([{ habit: shifts(worker)[0]!.id, already: 'same-shift' }]);
    expect(shifts(worker)).toHaveLength(1);
    // The worker setting the same habit themselves is that habit too.
    const own = ok(worker, 'habits.set', {
      kind: 'commute-work',
      placeId: shop,
      leaveAt: '08:00',
      workUntil: '16:00',
      occupationName: '帮工',
    });
    expect(own.already).toBe('same-shift');

    // New hours at the same workplace move the shift rather than clash with it.
    const moved = ok(owner, 'agreements.propose', shift('09:00', '17:00')).proposed as string;
    ok(worker, 'agreements.respond', { ref: moved, answer: 'accept' });
    expect(shifts(worker).map((r) => [r.spec.kind === 'commute-work' && r.spec.leaveAt])).toEqual([
      ['09:00'],
    ]);

    const live = digest(runtime.state);
    runtime.close();
    const reopened = new OpenSocietyRuntime(dir);
    try {
      expect(digest(reopened.state)).toBe(live);
    } finally {
      reopened.close();
    }
  } finally {
    try {
      runtime.close();
    } catch {
      // closed above
    }
  }
}, 120_000);
