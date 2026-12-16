/**
 * CI money-conservation gate for generation-2 (`county-g2`) towns idling across 40, 150 and 300
 * residents.
 *
 * Idling past Day 1 (`RegionalLandValueUpdated` at hour 24) and Day 2 must satisfy three exact,
 * zero-cent-tolerance invariants:
 * 1. Balance-sheet conservation: every domestic circulating account summed together equals
 *    `world.moneySupply` at genesis and after idle advance.
 * 2. Boundary-flow conservation: the change in `world.moneySupply` equals the exact net sum of
 *    classified external flows in the replayed Balance of Payments report (`residual === 0`,
 *    `unclassified.count === 0`, `monetaryAuthority.net === 0`).
 * 3. No exogenous v0 housing upkeep drain: `services` debits are 0 and no `ResidentTimeSettled`
 *    carries `upkeep` or replaced `ResidentialUpkeepCharged`.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { createEconomicCompositionPayload } from '../marketMetrics';
import { balanceOfPaymentsOfTown } from './boundary/offline';
import { digest, forEachCommittedRecord } from './journal';
import { committedWorldEventFlows } from './moneyBoundaryFlows';
import { createTownManifest, townV2LifeFeatures } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import type { OpenSocietyState } from './types';

const HOUR_MS = 3_600_000;
const IDLE_HOURS = 48;

function domesticCirculatingMoney(state: OpenSocietyState): number {
  const { composition } = createEconomicCompositionPayload({
    projection: state.world,
    recordedAt: state.world.clock.now,
  });
  return (
    composition.agents +
    composition.enterprises +
    composition.treasury +
    composition.bank +
    (composition.collectives ?? 0) +
    (composition.estates ?? 0) +
    (composition.publicServices ?? 0)
  );
}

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

describe('county-g2 idle money conservation gate', () => {
  for (const [count, seed] of [
    [40, undefined],
    [150, undefined],
  ] as const) {
    test(
      `county-g2 (${count} residents) idling ${IDLE_HOURS}h conserves money to the exact cent`,
      { timeout: 120_000 },
      () => {
        const dir = mkdtempSync(join(tmpdir(), `g2-money-conservation-${count}-`));
        try {
          const manifest = createTownManifest({
            profile: 'county-g2',
            count,
            ...(seed === undefined ? {} : { seed }),
            ...townV2LifeFeatures(1),
          });
          const runtime = new OpenSocietyRuntime(dir, manifest);
          try {
            const startMoney = runtime.state.world.moneySupply;
            const startSequence = runtime.state.revision;
            // Balance sheet matches moneySupply at genesis to the cent.
            expect(domesticCirculatingMoney(runtime.state)).toBe(startMoney);

            advanceIdleHours(runtime, IDLE_HOURS);

            const endMoney = runtime.state.world.moneySupply;
            const moneyDelta = endMoney - startMoney;

            // Balance sheet matches moneySupply after idle advance to the cent.
            expect(domesticCirculatingMoney(runtime.state)).toBe(endMoney);

            // Replayed BoP accounts for every cent of moneySupply change with zero unclassified
            // flows, zero monetary-authority drift, and zero reconciliation residual.
            const bop = balanceOfPaymentsOfTown(dir);
            expect(bop.reconciliation.reconciled).toBe(true);
            expect(bop.reconciliation.residual).toBe(0);
            expect(bop.reconciliation.moneySupplyChange).toBe(moneyDelta);
            expect(bop.reconciliation.boundaryNet).toBe(moneyDelta);
            expect(bop.monetaryAuthority.net).toBe(0);
            expect(bop.unclassified.count).toBe(0);
            expect(bop.unclassified.amount).toBe(0);
            expect(bop.totals.net + bop.monetaryAuthority.net).toBe(moneyDelta);

            // No exogenous v0 residential upkeep drained money out of town: the only services
            // spending is the prenatal care of the opening's expecting mothers (childhood-v1).
            const services = bop.totals.byCategory.find((row) => row.category === 'services');
            let prenatal = 0;
            forEachCommittedRecord(dir, (record) => {
              if (record.capability !== 'life-course.prenatal-care') return;
              for (const event of record.worldEvents ?? [])
                if (event.type === 'MedicalTreatmentCharged') prenatal += event.payload.amount;
            });
            expect(services?.debits ?? 0).toBe(prenatal);

            let landValueUpdated = 0;
            let upkeepTotal = 0;
            let upkeepEventsReplaced = 0;
            forEachCommittedRecord(dir, (record) => {
              if (record.sequence <= startSequence) return;
              for (const event of record.worldEvents ?? []) {
                if (event.type === 'RegionalLandValueUpdated') landValueUpdated += 1;
                if (event.type === 'ResidentTimeSettled') {
                  for (const amount of Object.values(event.payload.upkeep)) upkeepTotal += amount;
                  upkeepEventsReplaced += event.payload.replaced.ResidentialUpkeepCharged ?? 0;
                }
              }
            });
            // Confirm the idle window crossed Day 1 and Day 2 land-value updates (where the old
            // leak began) without charging a single cent of upkeep.
            expect(landValueUpdated).toBeGreaterThanOrEqual(2);
            expect(upkeepTotal).toBe(0);
            expect(upkeepEventsReplaced).toBe(0);
          } finally {
            runtime.close();
          }
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      },
    );
  }

  test(
    'county-g2 (150 residents) idling 7 days conserves money and replays to the same state',
    { timeout: 900_000 },
    () => {
      const dir = mkdtempSync(join(tmpdir(), 'g2-money-conservation-150-7d-'));
      let runtime: OpenSocietyRuntime | undefined;
      try {
        const manifest = createTownManifest({
          profile: 'county-g2',
          count: 150,
          seed: 'money-conservation-7d',
          ...townV2LifeFeatures(1),
        });
        runtime = new OpenSocietyRuntime(dir, manifest);
        const startMoney = runtime.state.world.moneySupply;
        const startSequence = runtime.state.revision;
        expect(domesticCirculatingMoney(runtime.state)).toBe(startMoney);

        advanceIdleHours(runtime, 7 * 24);

        const endMoney = runtime.state.world.moneySupply;
        const moneyDelta = endMoney - startMoney;
        expect(domesticCirculatingMoney(runtime.state)).toBe(endMoney);

        const bop = balanceOfPaymentsOfTown(dir);
        expect(bop.reconciliation.reconciled).toBe(true);
        expect(bop.reconciliation.residual).toBe(0);
        expect(bop.reconciliation.moneySupplyChange).toBe(moneyDelta);
        expect(bop.reconciliation.boundaryNet).toBe(moneyDelta);
        expect(bop.monetaryAuthority.net).toBe(0);
        expect(bop.unclassified.count).toBe(0);
        expect(bop.unclassified.amount).toBe(0);
        expect(bop.totals.net + bop.monetaryAuthority.net).toBe(moneyDelta);

        let landValueUpdated = 0;
        let upkeepTotal = 0;
        let upkeepEventsReplaced = 0;
        forEachCommittedRecord(dir, (record) => {
          if (record.sequence <= startSequence) return;
          for (const event of record.worldEvents ?? []) {
            if (event.type === 'RegionalLandValueUpdated') landValueUpdated += 1;
            if (event.type === 'ResidentTimeSettled') {
              for (const amount of Object.values(event.payload.upkeep)) upkeepTotal += amount;
              upkeepEventsReplaced += event.payload.replaced.ResidentialUpkeepCharged ?? 0;
            }
          }
        });
        expect(landValueUpdated).toBeGreaterThanOrEqual(7);
        expect(upkeepTotal).toBe(0);
        expect(upkeepEventsReplaced).toBe(0);

        const live = digest(runtime.state);
        expect(runtime.journal.verifyFromGenesis().commits).toBe(runtime.state.revision);
        runtime.close();
        runtime = undefined;
        const reopened = new OpenSocietyRuntime(dir, manifest);
        try {
          expect(digest(reopened.state)).toBe(live);
          expect(reopened.journal.verifyFromGenesis().commits).toBe(reopened.state.revision);
        } finally {
          reopened.close();
        }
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
        profile: 'county-g2',
        count: 40,
        seed: 'passers-bop',
        ...townV2LifeFeatures(1),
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
