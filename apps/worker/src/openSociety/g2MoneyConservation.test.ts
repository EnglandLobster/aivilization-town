/**
 * Money over a week in which nobody does anything: births, retirements, passers-by, utility bills,
 * land values and transfers still run. Towns where residents act are audited the same way
 * (`auditTown`) at the end of every `verify:loops` loop and every `verify:rehearsal` run.
 */
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { balanceOfPaymentsOfTown } from './boundary/offline';
import { digest, forEachCommittedRecord } from './journal';
import { committedWorldEventFlows } from './moneyBoundaryFlows';
import { createTownManifest, townLifeFeatures } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { auditTown, domesticMoney } from './townAudit';

const HOUR_MS = 3_600_000;

function advanceIdleHours(runtime: OpenSocietyRuntime, hours: number, stepHours = 12): void {
  const target = runtime.state.world.clock.now + hours * HOUR_MS;
  const maxStep = stepHours * HOUR_MS;
  let seq = 0;
  while (runtime.state.world.clock.now < target) {
    const remaining = target - runtime.state.world.clock.now;
    const step = Math.min(maxStep, remaining);
    const outcome = runtime.advanceTime(step, `idle-conservation-${++seq}`);
    expect(outcome.ok).toBe(true);
  }
}

describe('county-g2 money conservation', () => {
  test(
    '150 residents idle for 7 days: the town passes its audit, pays no upkeep, and reopens as the same town',
    { timeout: 300_000 },
    () => {
      const dir = mkdtempSync(join(tmpdir(), 'g2-money-conservation-'));
      let runtime: OpenSocietyRuntime | undefined;
      try {
        const manifest = createTownManifest({
          count: 150,
          seed: 'money-conservation-7d',
          ...townLifeFeatures(),
        });
        runtime = new OpenSocietyRuntime(dir, manifest);
        expect(domesticMoney(runtime.state)).toBe(runtime.state.world.moneySupply);
        // What its holders have in each firm. Nobody puts any in or takes any out in this week, so
        // whatever moved a firm's cash (stock, visitors, rent, bills, grants) is in its profit.
        const capital = () =>
          Object.values(runtime!.state.world.enterprises).map((firm) => [
            firm.enterpriseId,
            Math.round(
              firm.balance - (firm.retainedEarnings ?? 0) - (firm.equipmentDepreciation ?? 0),
            ),
          ]);
        const putIn = capital();
        advanceIdleHours(runtime, 7 * 24);
        expect(auditTown(runtime, dir)).toEqual([]);
        expect(capital()).toEqual(putIn);

        // Idle, the only services money spent outside is the prenatal care of expecting mothers, and
        // the town's buses, which run whoever rides.
        let prenatal = 0;
        let buses = 0;
        let landValueUpdated = 0;
        let upkeep = 0;
        forEachCommittedRecord(dir, (record) => {
          for (const event of record.worldEvents ?? []) {
            if (event.type === 'RegionalLandValueUpdated') landValueUpdated += 1;
            if (event.type === 'TrafficHourBegan')
              for (const { reason, entries } of event.payload.transactions ?? [])
                if (reason === 'bus-running') buses += Math.max(...entries.map((e) => e.amount));
            if (event.type === 'ResidentTimeSettled')
              for (const amount of Object.values(event.payload.upkeep)) upkeep += amount;
            if (
              event.type === 'MedicalTreatmentCharged' &&
              record.capability === 'life-course.prenatal-care'
            )
              prenatal += event.payload.amount;
          }
        });
        const { totals, monetaryAuthority } = balanceOfPaymentsOfTown(dir);
        expect(totals.byCategory.find((row) => row.category === 'services')?.debits ?? 0).toBe(
          prenatal + buses,
        );
        expect(buses).toBeGreaterThan(0);
        expect(monetaryAuthority.net).toBe(0);
        expect(landValueUpdated).toBeGreaterThanOrEqual(7);
        expect(upkeep).toBe(0);

        const live = digest(runtime.state);
        runtime.close();
        runtime = new OpenSocietyRuntime(dir, manifest);
        expect(digest(runtime.state)).toBe(live);
      } finally {
        runtime?.close();
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  test('PassersByServed inflows classify as external services rather than unclassified', () => {
    const dir = mkdtempSync(join(tmpdir(), 'g2-passers-bop-'));
    try {
      const manifest = createTownManifest({
        count: 40,
        seed: 'passers-bop',
        ...townLifeFeatures(),
      });
      const runtime = new OpenSocietyRuntime(dir, manifest);
      try {
        const before = runtime.state.world;
        const after = { ...before, moneySupply: before.moneySupply + 14_400 };
        const flows = committedWorldEventFlows({
          event: {
            id: 'passers:test',
            type: 'PassersByServed',
            occurredAt: 43_200_000,
            payload: {
              at: 43_200_000,
              servings: [
                {
                  offerId: 'o1',
                  offerRevision: 1,
                  commodity: '一碗面',
                  unitPrice: 1_200,
                  quantity: 12,
                  amount: 14_400,
                  transaction: createMoneyTransfer({
                    transactionId: 'passers:test:o1',
                    reason: 'passers-by-purchase',
                    from: economicAccount('external', 'passers-by'),
                    to: economicAccount('enterprise', 'noodle-shop'),
                    amount: 14_400,
                  }),
                },
              ],
            },
          },
          before,
          after,
        });
        expect(flows).toHaveLength(1);
        expect(flows[0]).toMatchObject({
          direction: 'in',
          category: 'services',
          amount: 14_400,
          accountId: 'external:passers-by',
          sector: 'external',
          commodity: '一碗面',
        });
      } finally {
        runtime.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
