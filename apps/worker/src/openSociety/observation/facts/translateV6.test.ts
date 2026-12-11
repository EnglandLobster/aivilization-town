/**
 * `observation-facts-v6` (RFC W4 §5, block Ⅲ): a strict superset of v5 that reads
 * `ResidentTimeSettled` exactly (no sub-cent `unclassified` flow, the W3 base debt) and reads the
 * financial-account subjects; the v5 read of the same journal is unchanged.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { BoundaryFlow } from '@aivilization/economy';
import {
  parseObservationFactStreamV5,
  parseObservationFactStreamV6,
} from '@aivilization/observability';
import { forEachCommittedRecord } from '../../journal';
import { createTownManifest } from '../../runProfile';
import { OpenSocietyRuntime } from '../../runtime';
import type { OpenSocietyCommit } from '../../types';
import { financialAccountOfFlows, financialSubjectOf } from './moneyFlow';
import {
  exactTimeSettlementFlows,
  observationFactsV5OfCommits,
  observationFactsV6OfCommits,
} from './translate';

const DAY = 86_400_000;
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const unclassified = (facts: readonly unknown[]) =>
  facts.filter(
    (fact) =>
      (fact as { kind?: string }).kind === 'boundary-flow' &&
      (fact as { category?: string }).category === 'unclassified',
  ) as { amount: number; origin: { eventType?: string } }[];

describe('ResidentTimeSettled read exactly', () => {
  const flow = (amount: number, id: string, direction: 'in' | 'out' = 'out'): BoundaryFlow => ({
    at: 1,
    transactionId: id,
    direction,
    amount,
    category: 'services',
    accountId: 'external:housing-maintenance',
    sector: 'external',
    reason: 'residential-upkeep',
  });

  test('the sub-cent residual goes to the largest flow; the whole equals the committed change', () => {
    const residual = {
      ...flow(0.0004, 'e:residual'),
      category: 'unclassified',
    } as BoundaryFlow;
    const flows = [flow(2, 'e:upkeep:a'), flow(5, 'e:upkeep:b'), residual];
    const exact = exactTimeSettlementFlows(flows, { changes: { moneySupply: 100 - 7.0004 } }, {
      moneySupply: 100,
    } as never);
    expect(exact.map((f) => f.transactionId)).toEqual(['e:upkeep:a', 'e:upkeep:b']);
    expect(exact.every((f) => f.category === 'services')).toBe(true);
    const net = exact.reduce((sum, f) => sum + (f.direction === 'in' ? f.amount : -f.amount), 0);
    expect(net).toBeCloseTo(-7.0004, 12);
    expect(exact[0]!.amount).toBe(2);
  });

  test('a change with no recorded entry becomes one services flow; no change, no flow', () => {
    expect(exactTimeSettlementFlows([], { changes: {} }, { moneySupply: 3 } as never)).toEqual([]);
    const one = exactTimeSettlementFlows([], { changes: { moneySupply: 2.5 } }, {
      moneySupply: 3,
    } as never);
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({ direction: 'out', amount: 0.5, category: 'services' });
  });
});

describe('financial-account subjects', () => {
  test('public debt, the lender of last resort and deposit insurance are read apart', () => {
    expect(financialSubjectOf({ reason: 'public-debt-subscription' })).toBe(
      'financial:public-debt',
    );
    expect(financialSubjectOf({ accountId: 'external:lender-of-last-resort' })).toBe(
      'financial:lender-of-last-resort',
    );
    expect(financialSubjectOf({ reason: 'deposit-insurance-premium' })).toBe(
      'financial:deposit-insurance',
    );
    expect(financialSubjectOf({ reason: 'trade' })).toBeUndefined();
    const account = financialAccountOfFlows([
      {
        kind: 'boundary-flow',
        direction: 'in',
        amount: 100,
        category: 'transfers',
        reason: 'public-debt:issue',
      },
      {
        kind: 'boundary-flow',
        direction: 'out',
        amount: 30,
        category: 'transfers',
        reason: 'public-debt:coupon',
      },
      { kind: 'boundary-flow', direction: 'out', amount: 7, category: 'goods', reason: 'trade' },
    ]);
    expect(account.subjects['financial:public-debt']).toEqual({
      inflow: 100,
      outflow: 30,
      net: 70,
      count: 2,
    });
    expect(account.reclassifiedFromTransfers).toBe(130);
  });
});

describe('a county-v2b journal', () => {
  test(
    'v6 = v5 plus nothing unclassified; v5 bytes unchanged; the stream parses',
    { timeout: 120_000 },
    () => {
      const root = mkdtempSync(join(tmpdir(), 'v6-county-'));
      roots.push(root);
      const manifest = createTownManifest({ profile: 'county-v2b', count: 150, seed: 'v6-exact' });
      const runtime = new OpenSocietyRuntime(root, manifest);
      for (let day = 0; day < 2; day++)
        expect(runtime.advanceTime(DAY, `v6-advance-${day}`).ok).toBe(true);
      runtime.close();
      const commits: OpenSocietyCommit[] = [];
      forEachCommittedRecord(root, (commit) => commits.push(commit));
      const v5 = observationFactsV5OfCommits(manifest, commits);
      const v6 = observationFactsV6OfCommits(manifest, commits);
      const stream = parseObservationFactStreamV6(v6.stream);
      parseObservationFactStreamV5(v5.stream);
      // v6 reads nothing as unclassified; any v5 residual is only the sub-cent time settlement.
      expect(unclassified(stream.facts)).toEqual([]);
      for (const fact of unclassified(v5.stream.facts)) {
        expect(fact.origin.eventType).toBe('ResidentTimeSettled');
        expect(fact.amount).toBeLessThan(0.001);
      }
      expect(unclassified(v5.stream.facts).length).toBeGreaterThan(0);
      expect(v6.context.unattributed).toEqual([]);
      expect(v6.stream.untranslated).toEqual(v5.stream.untranslated);
      // Outside the exact reread, v6 holds every v5 fact.
      const key = (fact: unknown) => JSON.stringify(fact);
      const v6Keys = new Set(stream.facts.map(key));
      const v5Kept = v5.stream.facts.filter(
        (fact) =>
          (fact as { origin?: { eventType?: string } }).origin?.eventType !== 'ResidentTimeSettled',
      );
      for (const fact of v5Kept) expect(v6Keys.has(key(fact))).toBe(true);
      expect(v5.context.financialAccount).toBeUndefined();
      expect(v6.context.financialAccount?.subjects['financial:public-debt'].count).toBe(0);
      // The money map still reconciles under v6.
      expect(v6.context.moneyFlow.conservation.reconciled).toBe(true);
    },
  );
});
