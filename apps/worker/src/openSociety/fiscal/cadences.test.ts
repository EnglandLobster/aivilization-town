import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateResidentMood } from '@aivilization/society';
import { moodSocialByAgent } from '../gen2/moodSocial';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { initialOpenSocietyState } from '../state';
import { advanceFiscalCadences } from './cadences';

const DAY_MS = 86_400_000;

describe('advanceFiscalCadences (county-g2)', () => {
  it('bills active metered enterprises and households on the compressed 2-day cadence, creating utility obligation when unpaid', () => {
    const manifest = createTownManifest({
      profile: 'county-g2',
      count: 40,
      seed: 'loop-audit-s0',
      ...townV2LifeFeatures(1),
    });
    const base = initialOpenSocietyState(manifest);
    const state = {
      ...base,
      world: {
        ...base.world,
        agents: {
          ...base.world.agents,
          'g2-r01': { ...base.world.agents['g2-r01']!, balance: 100 },
        },
      },
    };
    const eff = advanceFiscalCadences({
      state,
      manifest,
      requestId: 'test-day2',
      from: DAY_MS,
      now: 2 * DAY_MS,
    });
    expect(eff).toBeDefined();
    const bills = (eff?.worldEvents ?? []).filter((e) => e.type === 'NetworkUsageBilled');
    const unpaidBills = bills.filter((e) => (e.payload as { unpaid?: boolean }).unpaid === true);
    const paidBills = bills.filter((e) => (e.payload as { unpaid?: boolean }).unpaid !== true);
    expect(paidBills.length).toBeGreaterThan(20);
    expect(unpaidBills.length).toBe(2);
    expect(eff?.agreementEvents?.length).toBe(2);
    expect(
      eff?.agreementEvents?.every(
        (ev) =>
          ev.type === 'ObligationChanged' &&
          ev.change === 'created' &&
          ev.obligation.source.kind === 'utility' &&
          ev.obligation.debtorId === 'g2-r01',
      ),
    ).toBe(true);
  });

  it('persists unpaid utility obligations through OpenSocietyRuntime.advanceTime', () => {
    const root = mkdtempSync(join(tmpdir(), 'fiscal-cadence-rt-'));
    try {
      const base = createTownManifest({
        profile: 'county-g2',
        count: 40,
        seed: 'loop-audit-s0',
      });
      const ledger = base.initialWorld.premises!.utilityNetwork!;
      const manifest = {
        ...base,
        initialWorld: {
          ...base.initialWorld,
          agents: {
            ...base.initialWorld.agents,
            'g2-r01': { ...base.initialWorld.agents['g2-r01']!, balance: 100 },
          },
          premises: {
            ...base.initialWorld.premises!,
            utilityNetwork: {
              ...ledger,
              law: { ...ledger.law, periodDays: 1 },
            },
          },
        },
      };
      const runtime = new OpenSocietyRuntime(root, manifest);
      // The county puts others in the two offices, so the poor payer draws no office salary.
      expect(runtime.appointByCounty('mayor', 'g2-r02').ok).toBe(true);
      expect(runtime.appointByCounty('judge', 'g2-r03').ok).toBe(true);
      let n = 0;
      while (runtime.state.world.clock.now < DAY_MS + 3_600_000) {
        const target = Math.min(3_600_000, DAY_MS + 3_600_000 - runtime.state.world.clock.now);
        const res = runtime.advanceTime(target, `step-${++n}`);
        expect(res.ok, res.error).toBe(true);
      }
      const obs = Object.values(runtime.state.agreements?.obligations ?? {}).filter(
        (o) => o.source.kind === 'utility' && o.status === 'open' && o.debtorId === 'g2-r01',
      );
      runtime.close();
      expect(obs.length).toBe(2);
      // Reopening from disk replays the ordered advance commit and preserves utility obligations.
      const reopened = new OpenSocietyRuntime(root, manifest);
      const replayedObs = Object.values(reopened.state.agreements?.obligations ?? {}).filter(
        (o) => o.source.kind === 'utility' && o.status === 'open' && o.debtorId === 'g2-r01',
      );
      expect(replayedObs).toEqual(obs);
      // Paying the utility obligation via `obligations.settle` transfers cash to treasury & conserves supply.
      const targetOb = replayedObs[0]!;
      const richId = Object.keys(reopened.state.world.agents).find(
        (id) => id !== 'g2-r01' && reopened.state.world.agents[id]!.balance >= 50_000,
      )!;
      reopened.beginTurn(richId);
      const gave = reopened.invoke(richId, {
        name: 'payments.transfer',
        arguments: { targetId: 'g2-r01', amount: 300, note: 'fund' },
        requestId: 'fund-debtor',
      });
      reopened.finishTurn(richId, { summary: 'fund' });
      expect(gave.ok, gave.error).toBe(true);
      const treasuryBefore = reopened.state.world.treasury ?? 0;
      const supplyBefore = reopened.state.world.moneySupply;
      reopened.beginTurn('g2-r01');
      const settled = reopened.invoke('g2-r01', {
        name: 'obligations.settle',
        arguments: { ref: targetOb.id },
        requestId: 'pay-utility',
      });
      reopened.finishTurn('g2-r01', { summary: 'pay' });
      reopened.close();
      expect(settled.ok, settled.error).toBe(true);
      expect((reopened.state.world.treasury ?? 0) - treasuryBefore).toBe(
        targetOb.content.kind === 'money' ? targetOb.content.amountCents : 0,
      );
      expect(reopened.state.world.moneySupply).toBe(supplyBefore);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('connects unpaid utility obligations, bank loans, and public relief to resident-mood-v3', () => {
    const manifest = createTownManifest({
      profile: 'county-g2',
      count: 40,
      seed: 'loop-audit-s0',
      ...townV2LifeFeatures(1),
    });
    const base = initialOpenSocietyState(manifest);
    const now = 5 * DAY_MS;
    const obId = 'utility:conn-g2-electric-g2-h05:day5';
    const state = {
      ...base,
      world: {
        ...base.world,
        clock: { ...base.world.clock, now },
        agents: {
          ...base.world.agents,
          'g2-r01': { ...base.world.agents['g2-r01']!, balance: 1_000 },
        },
      },
      agreements: {
        ...base.agreements!,
        obligations: {
          ...base.agreements!.obligations,
          [obId]: {
            id: obId,
            source: { kind: 'utility' as const, id: 'conn-g2-electric-g2-h05' },
            debtorId: 'g2-r01',
            creditorId: 'public',
            content: { kind: 'money' as const, amountCents: 18_000 },
            dueAt: now,
            graceUntil: now + 3 * DAY_MS,
            status: 'open' as const,
            createdAt: now,
          },
        },
        openObligations: [...base.agreements!.openObligations, obId],
      },
      gen2: {
        ...base.gen2!,
        lastReliefAt: { 'g2-r01': now - 3_600_000 },
      },
    };
    const social = moodSocialByAgent(state, manifest, manifest.townDefinition!);
    expect(social?.['g2-r01']).toMatchObject({
      householdShortfall: true,
      recentRelief: true,
    });
    expect(social?.['g2-r01']?.debtDueRatio ?? 0).toBeGreaterThan(0.9);
    const evaluated = evaluateResidentMood({
      previous: { mood: 50, stress: 50 },
      inputs: {
        dietTier: 2,
        residentialTier: 1,
        housed: true,
        restedSeconds: 0,
        leisureActive: false,
        recentLaborMs: 0,
        ill: false,
        elapsedMs: 3_600_000,
        social: social!['g2-r01']!,
      },
      policy: manifest.policy.mood!,
    });
    expect(evaluated.factorContributions.stress.household).toBeGreaterThan(0);
    expect(evaluated.factorContributions.stress.debt).toBeGreaterThan(0);
    expect(evaluated.factorContributions.mood.relief).toBe(-2);
    expect(evaluated.factorContributions.stress.relief).toBe(-2);
  });
});
