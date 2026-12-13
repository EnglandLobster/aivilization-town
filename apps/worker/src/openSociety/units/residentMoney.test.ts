/**
 * Regression (money-cents-v1, live-run-1): what a county-g2 resident observes shows every amount of
 * money in 元. The first live run found the education outlook, the credit line and an owner's own
 * business still in raw cents (tuition 4000 read as 4000 元 an hour, a 30000 元 credit line as
 * 3000000), so residents planned on figures a hundred times too large.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/** Keys that name an amount of money; rates, counts, times and quantities are not money. */
const MONEY_NAME =
  /(wage|tuition|loan|amount|earnings|dividend|balance|interest|price|cost|fee|rent|salary|reserve|floor)/iu;
const NOT_MONEY =
  /(rate|ratio|share|count|hours?$|minutes|level|score|bps|ms$|at$|seconds|period)/iu;

function rawMoney(value: unknown, path: string, found: string[]): string[] {
  if (Array.isArray(value)) value.forEach((entry, i) => rawMoney(entry, `${path}[${i}]`, found));
  else if (value !== null && typeof value === 'object')
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const at = `${path}.${key}`;
      if (typeof entry === 'number' && entry !== 0 && MONEY_NAME.test(key) && !NOT_MONEY.test(key))
        found.push(`${at}=${entry}`);
      else if (
        MONEY_NAME.test(key) &&
        entry !== null &&
        typeof entry === 'object' &&
        !Array.isArray(entry) &&
        Object.values(entry).some((v) => typeof v === 'number' && v !== 0)
      )
        found.push(`${at}=${JSON.stringify(entry)}`);
      else rawMoney(entry, at, found);
    }
  return found;
}

test('a county-g2 owner observes money only in 元', { timeout: 120_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'resident-money-'));
  roots.push(dir);
  const runtime = new OpenSocietyRuntime(
    dir,
    createTownManifest({ profile: 'county-g2', count: 40, ...townV2LifeFeatures(1) }),
  );
  try {
    const world = runtime.state.world;
    const owner = Object.values(world.enterprises)
      .filter((e) => e.status === 'active' && (e.employeeAgentIds as readonly string[]).length > 0)
      .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId))[0]!.ownerAgentId as string;
    const observe = (view: string) => {
      runtime.beginTurn(owner);
      const result = runtime.invoke(owner, {
        name: 'world.observe',
        arguments: { view },
        requestId: `money-observe-${view}`,
      });
      runtime.finishTurn(owner, { summary: 'test' });
      expect(result.ok, `${result.error} ${JSON.stringify(result.data)}`).toBe(true);
      return result.data;
    };
    const self = observe('self');
    const enterprises = observe('enterprises');
    // The fields the live run read wrong are present and in 元.
    const text = JSON.stringify(self);
    expect(text).toMatch(/"tuitionPerHour":"\d+(\.\d+)? 元"/u);
    expect(text).toMatch(/"maxLoanAmount":"\d+(\.\d+)? 元"/u);
    expect(JSON.stringify(enterprises)).toMatch(/"retainedEarnings":"-?\d+(\.\d+)? 元"/u);
    expect(rawMoney(self, 'self', [])).toEqual([]);
    expect(rawMoney(enterprises, 'enterprises', [])).toEqual([]);
  } finally {
    runtime.close();
  }
});

test('a county-g2 borrower reads their debt in 元', { timeout: 120_000 }, () => {
  // live-run-1: two 680 元 bank loans showed as "欠款 136000 元" in the status header, and the
  // borrower spent the rest of the day looking for a creditor of 136,000 元.
  const dir = mkdtempSync(join(tmpdir(), 'resident-debt-'));
  roots.push(dir);
  const runtime = new OpenSocietyRuntime(
    dir,
    createTownManifest({ profile: 'county-g2', count: 40, ...townV2LifeFeatures(1) }),
  );
  try {
    const actor = Object.keys(runtime.state.residents).sort()[0]!;
    runtime.beginTurn(actor);
    const borrowed = runtime.invoke(actor, {
      name: 'world.borrow',
      arguments: { amount: 680 },
      requestId: 'debt-borrow',
    });
    runtime.finishTurn(actor, { summary: 'test' });
    expect(borrowed.ok, `${borrowed.error}`).toBe(true);
    const standing = (runtime.context(actor) as unknown as { standing: { debt?: unknown } })
      .standing;
    expect(standing.debt).toBe('680 元');
  } finally {
    runtime.close();
  }
});
