/**
 * Long-run harness regression suite (live-run-9 & live-run-10 findings):
 * - Issue 2: open governance proposals & elections appear in stakes, signposts and pre-deadline
 *   wakes without forcing anyone to vote.
 * - Issue 3: accepting a job offer while the applicant is asleep or employer is working succeeds
 *   without `employ:join-refused` / `employ:post-refused`; once a firm is full, menus omit broken
 *   accept handles and direct refusal returns actionable `next` guidance.
 * - Issue 4: firm raw-material stockouts appear in the owner's stakes ledger, status briefing and
 *   next-checkpoint wakeups (deciding whether to restock stays with the owner).
 * - Issue 5: landlords see market rent & migrant wallet facts; proposing rent above a migrant's
 *   wallet is delivered to the migrant's brief (not system-blocked with `migrant:rent-unaffordable`),
 *   and the migrant can counter-offer at their own price for the landlord to accept.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { readW3CityProjection } from '@aivilization/world';
import { createTownManifest, townV2LifeFeatures } from './runProfile';
import { openWorldPolicies } from './manifest';
import { OpenSocietyRuntime } from './runtime';
import { legalCapacityOf } from './lifeCourseV2/legalCapacity';
import { signpostLinesFor } from './cityApps/signpostRegistry';
import { GOVERNANCE_VOTE_WAKE_LEAD_MS, nextBodyBoundary } from './interrupts/checkpoints';
import { withInterruptSignals } from './interrupts/interruptDelivery';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function g2Town(seed: string) {
  const root = mkdtempSync(join(tmpdir(), `long-run-harness-${seed}-`));
  roots.push(root);
  const manifest = createTownManifest({
    profile: 'county-g2',
    count: 40,
    seed,
    ...townV2LifeFeatures(1),
  });
  const runtime = new OpenSocietyRuntime(root, manifest);
  let seq = 0;
  const invoke = (actorId: string, name: string, args: Record<string, unknown> = {}) => {
    const res = runtime.invoke(actorId, {
      name,
      arguments: args,
      requestId: `req-${seed}-${++seq}`,
    });
    return res;
  };
  const ok = (actorId: string, name: string, args: Record<string, unknown> = {}) => {
    const res = invoke(actorId, name, args);
    expect(res.ok, `${actorId} ${name} failed: ${res.error} ${JSON.stringify(res.data)}`).toBe(
      true,
    );
    return res;
  };
  const turn = (actorId: string, fn: () => void) => {
    runtime.beginTurn(actorId);
    try {
      fn();
    } finally {
      runtime.finishTurn(actorId, { summary: 'test' });
    }
  };
  const contextOf = (actorId: string) => runtime.context(actorId) as Record<string, unknown>;
  return { runtime, manifest, invoke, ok, turn, contextOf };
}

describe('long-run harness fixes (issues 2–5)', () => {
  test('issue 2: open governance proposal & election surface in stakes, signposts and pre-deadline wake', () => {
    const t = g2Town('issue2');
    const adults = Object.keys(t.runtime.state.residents)
      .sort()
      .filter((id) => legalCapacityOf(t.runtime.state, id) === 'full');
    const [proposer, voter, candidate] = adults as [string, string, string];

    // Proposer creates a treasury payment proposal closing in 6 hours; candidate stands for mayor.
    const authority = t.runtime.state.world.publicGovernance!.authority;
    const closesAt = t.runtime.state.world.clock.now + 6 * 3_600_000;
    t.turn(proposer, () => {
      t.ok(proposer, 'governance.propose', {
        id: 'prop-subsidy',
        text: '从镇财政发放补贴 50 元给居民',
        action: {
          kind: 'pay',
          source: { kind: 'treasury' },
          recipient: { kind: 'resident', id: voter },
          amount: 50,
          purpose: '补贴',
        },
        closesAt,
        expectedProcedureRevision: authority.procedureRevision,
      });
    });
    t.turn(candidate, () => {
      t.ok(candidate, 'governance.stand', { office: 'mayor', statement: '我参选镇长' });
    });

    // Voter's stakes ledger and government signpost both surface the open proposal and election.
    const ctx = t.contextOf(voter);
    const stakes = ctx.stakes as { lines: readonly { relation: string; text: string }[] };
    const voteLines = stakes.lines.filter((l) => l.relation === 'governance-vote');
    expect(
      voteLines.some(
        (l) => l.text.includes('从镇财政发放补贴') && l.text.includes('直接涉及付给你款项'),
      ),
    ).toBe(true);
    expect(
      voteLines.some((l) => l.text.includes('正在选举') && l.text.includes('投不投由你定')),
    ).toBe(true);
    const govSignpost = signpostLinesFor({ actorId: voter, state: t.runtime.state }).find(
      (s) => s.app === 'government',
    );
    expect(govSignpost?.count ?? 0).toBeGreaterThanOrEqual(2);

    // nextBodyBoundary stops at closesAt - GOVERNANCE_VOTE_WAKE_LEAD_MS (4h before close).
    const leadAt = closesAt - GOVERNANCE_VOTE_WAKE_LEAD_MS;
    const boundary = nextBodyBoundary(t.runtime.state, voter, {
      dayLengthMs: 86_400_000,
      wakeGridQuantumMs: 300_000,
    });
    expect(boundary).toBeDefined();
    expect(boundary!).toBeLessThanOrEqual(leadAt);

    // Once advanceTime reaches the 4h pre-deadline window, the runtime automatically queues the
    // governance-vote interrupt for the unvoted resident (no forced vote).
    t.runtime.advanceTime(leadAt - t.runtime.state.world.clock.now, 'adv-vote-lead');
    const voterState = t.runtime.state.residents[voter];
    expect(voterState?.attention?.pending.some((s) => s.type === 'governance-vote')).toBe(true);
    t.runtime.close();
  });

  test('issue 3: hiring succeeds while applicant sleeps & full firm omits broken accept handle with guidance', () => {
    const t = g2Town('issue3');
    const firms = Object.values(t.runtime.state.world.enterprises).filter(
      (f) => f.status === 'active' && f.maxEmployees > f.employeeAgentIds.length,
    );
    const firm = firms[0]!;
    const owner = firm.ownerAgentId;
    const unemployed = Object.keys(t.runtime.state.residents)
      .sort()
      .filter((id) => {
        const a = t.runtime.state.world.agents[id];
        return (
          a !== undefined &&
          a.job === null &&
          legalCapacityOf(t.runtime.state, id) === 'full' &&
          id !== owner
        );
      });
    const openSlots = firm.maxEmployees - firm.employeeAgentIds.length;
    expect(unemployed.length).toBeGreaterThanOrEqual(openSlots + 1);
    const applicants = unemployed.slice(0, openSlots + 1);
    const sleepingApplicant = applicants[0]!;

    // Owner posts a job opening so applicants apply through the real gen2 职场 menu.
    t.turn(owner, () => {
      t.ok(owner, 'world.post_job', {
        enterpriseId: firm.enterpriseId,
        wageOffer: 200,
        openSlots: firm.maxEmployees,
      });
    });

    // All applicants apply via the 职场 menu; first applicant then goes to sleep.
    const refs: string[] = [];
    for (const applicant of applicants) {
      t.turn(applicant, () => {
        const looked = t.ok(applicant, 'affordances.look', { app: '职场', more: true });
        const menu = (looked.data as { menu: readonly string[] }).menu;
        const applyLine = menu.find((line) => line.includes('应聘') && line.includes(firm.name));
        expect(applyLine, `missing apply line for ${firm.name}`).toBeDefined();
        const handle = /^\[([^\]]+)\]/u.exec(applyLine!)![1]!;
        const res = t.ok(applicant, 'affordances.do', { app: '职场', handle });
        refs.push((res.data as { proposed: string }).proposed);
      });
    }
    // Put the first applicant to sleep before the owner accepts.
    t.turn(sleepingApplicant, () => {
      t.ok(sleepingApplicant, 'world.sleep', { durationSeconds: 8 * 3600 });
    });

    // Owner fills all open slots, starting with the sleeping applicant — succeeds with zero busy error!
    t.turn(owner, () => {
      for (let i = 0; i < openSlots; i++) {
        t.ok(owner, 'agreements.respond', { ref: refs[i]!, answer: 'accept' });
      }
      // For the remaining (overflow) application, pendingRequests says the firm is full and omits accept handle.
      const overflowRef = refs[openSlots]!;
      const ctx = t.contextOf(owner);
      const pending =
        (ctx.pendingRequests as { lines: readonly string[] } | undefined)?.lines ?? [];
      const line = pending.find((l) => l.startsWith(`[${overflowRef}]`));
      expect(line).toBeDefined();
      expect(line).toContain('人手已满');
      expect(line).not.toContain('答应 do [');
      expect(line).toContain('拒绝 do [');

      // Direct accept refusal includes clear actionable `next` guidance.
      const refused = t.invoke(owner, 'agreements.respond', {
        ref: overflowRef,
        answer: 'accept',
      });
      expect(refused.ok).toBe(false);
      expect(refused.error).toBe('employ:join-refused');
      expect((refused.data as { next?: string }).next).toContain('人手已满');
      expect((refused.data as { next?: string }).next).toContain('decline');
    });
    t.runtime.close();
  });

  test('issue 4: firm raw-material stockout surfaces in owner stakes, status briefing and stockout interrupt', () => {
    const t = g2Town('issue4');
    const recipes =
      openWorldPolicies(
        t.manifest.seed,
        t.runtime.state.world,
        t.manifest.rhythm,
        t.manifest.canonicalPolicyContinuation,
        t.manifest.townDefinition,
      ).firmRecipes ?? [];
    // Pick an active firm whose active recipe consumes at least one input.
    const firm = Object.values(t.runtime.state.world.enterprises).find((f) => {
      if (f.status !== 'active') return false;
      const r =
        recipes.find((x) => x.id === f.productionRecipeId && x.industryTag === f.industryTag) ??
        recipes.find((x) => x.industryTag === f.industryTag);
      return r !== undefined && Object.keys(r.inputs).length > 0;
    })!;
    const recipe =
      recipes.find((x) => x.id === firm.productionRecipeId && x.industryTag === firm.industryTag) ??
      recipes.find((x) => x.industryTag === firm.industryTag)!;
    const owner = firm.ownerAgentId;
    const missingGood = Object.keys(recipe.inputs)[0]!;

    // Create a state snapshot where that input dropped from > 0 to 0.
    const before = t.runtime.state;
    const depletedFirm = {
      ...firm,
      inventory: { ...firm.inventory, [missingGood]: 0 },
    };
    const after = {
      ...before,
      world: {
        ...before.world,
        enterprises: {
          ...before.world.enterprises,
          [firm.enterpriseId]: depletedFirm,
        },
      },
    };
    // Ensure prev had > 0 so crossing is detected.
    const prevWithStock = {
      ...before,
      world: {
        ...before.world,
        enterprises: {
          ...before.world.enterprises,
          [firm.enterpriseId]: { ...firm, inventory: { ...firm.inventory, [missingGood]: 5 } },
        },
      },
    };

    // Stockout interrupt fires for the owner when stock hits 0.
    const effects = withInterruptSignals(
      prevWithStock,
      t.manifest.policy,
      {},
      'system',
      before.world.clock.now,
      after,
      { dayLengthMs: 86_400_000, wakeGridQuantumMs: 300_000 },
    );
    const ownerUpdate = (effects.residents ?? []).find((r) => r.actorId === owner);
    expect(ownerUpdate?.attention?.pending.some((s) => s.type === 'firm-stockout')).toBe(true);

    // Mutate runtime state in-place for read check on stakes & status briefing.
    (t.runtime.state.world.enterprises as Record<string, typeof depletedFirm>)[firm.enterpriseId] =
      depletedFirm;
    const ctx = t.contextOf(owner);
    const stakes = ctx.stakes as { lines: readonly { relation: string; text: string }[] };
    expect(
      stakes.lines.some(
        (l) =>
          l.relation === 'firm-stock' &&
          l.text.includes('店里缺料') &&
          l.text.includes(missingGood),
      ),
    ).toBe(true);

    t.turn(owner, () => {
      const lookOrg = t.ok(owner, 'affordances.look', { app: '组织' });
      const now = (lookOrg.data as { now?: readonly string[] }).now ?? [];
      expect(now.some((line) => line.includes('缺料停产') && line.includes(missingGood))).toBe(
        true,
      );
    });
    t.runtime.close();
  });

  test('issue 5: migrant rent above wallet is not system-blocked; migrant sees offer and bargains with landlord', () => {
    const t = g2Town('issue5');
    const cohort = t.runtime.townDefinition.w3!.migrantLabor!;
    const migrantId = `${cohort.cohortId}-0001`;
    // Migrant arrives in town.
    const arrive = t.runtime.migrantInvoke(migrantId, {
      requestId: 'migrant-arrive-1',
      operation: 'migrant.consider',
      payload: JSON.stringify({ decision: 'come' }),
    });
    expect(arrive.ok, arrive.error).toBe(true);
    const migrant = readW3CityProjection(t.runtime.state.world)!.migrants![migrantId]!;
    const walletYuan = Math.floor(migrant.walletBalance / 100);
    expect(walletYuan).toBeGreaterThan(20);

    // Pick a resident currently at their own residence.
    const landlord = Object.keys(t.runtime.state.residents)
      .sort()
      .find((id) => {
        const a = t.runtime.state.world.agents[id];
        return (
          a !== undefined &&
          legalCapacityOf(t.runtime.state, id) === 'full' &&
          a.residenceLocationId !== null &&
          a.locationId === a.residenceLocationId
        );
      })!;
    const homeId = t.runtime.state.world.agents[landlord]!.residenceLocationId!;

    // Landlord's menu shows migrant's wallet affordability and town rent info.
    t.turn(landlord, () => {
      const looked = t.ok(landlord, 'affordances.look', { more: true });
      const menu = (looked.data as { menu: readonly string[] }).menu;
      const rentLine = menu.find((line) => line.includes(migrantId) && line.includes('租给'));
      expect(rentLine).toBeDefined();
      expect(rentLine).toContain('对方手头最多能付约');
      const handle = /^\[([^\]]+)\]/u.exec(rentLine!)![1]!;

      // Landlord proposes rent ABOVE the migrant's wallet balance: NOT rejected with migrant:rent-unaffordable!
      const highRent = walletYuan + 200;
      const proposed = t.ok(landlord, 'affordances.do', {
        handle,
        amount: `${highRent} 元`,
      });
      expect((proposed.data as { status?: string }).status).toBe('proposed');
    });

    // Migrant reads brief: sees the unaffordable offer with `affordable: false` and counter-offer template.
    const brief = t.runtime.migrantInvoke(migrantId, {
      requestId: 'migrant-brief-1',
      operation: 'migrant.brief',
    });
    expect(brief.ok, brief.error).toBe(true);
    const offers = (brief.data as { offers?: readonly Record<string, unknown>[] }).offers ?? [];
    expect(offers.length).toBe(1);
    expect(offers[0]!.affordable).toBe(false);
    expect(offers[0]!.counterOfferWith).toBeDefined();

    // Migrant counter-offers an affordable rent of their own choice.
    const counterYuan = Math.max(10, Math.floor(walletYuan / 2));
    const counter = t.runtime.migrantInvoke(migrantId, {
      requestId: 'migrant-counter-1',
      operation: 'migrant.rent',
      payload: JSON.stringify({
        visitorId: migrantId,
        landlordId: landlord,
        placeId: homeId,
        monthlyRent: counterYuan,
        floorAreaM2: 12,
      }),
    });
    expect(counter.ok, counter.error).toBe(true);
    const counterRef = (counter.data as { agreement: string }).agreement;

    // Landlord sees the counter-offer in pendingRequests and accepts it -> migrant is housed!
    t.turn(landlord, () => {
      const ctx = t.contextOf(landlord);
      const pending =
        (ctx.pendingRequests as { lines: readonly string[] } | undefined)?.lines ?? [];
      expect(pending.some((l) => l.startsWith(`[${counterRef}]`))).toBe(true);
      t.ok(landlord, 'agreements.respond', { ref: counterRef, answer: 'accept' });
    });
    const housed = readW3CityProjection(t.runtime.state.world)!.migrants![migrantId]!;
    expect(housed.housing?.landlordId).toBe(landlord);
    expect(housed.housing?.placeId).toBe(homeId);
    expect(housed.walletBalance).toBe(migrant.walletBalance - counterYuan * 100);
    t.runtime.close();
  });
});
