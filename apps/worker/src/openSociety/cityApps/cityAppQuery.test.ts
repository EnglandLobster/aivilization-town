import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { ToolRefusal } from '../arguments';
import { createTownManifest } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import type { OpenSocietyState } from '../types';
import { executeCityAppQuery } from './cityAppQuery';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];
afterAll(() => {
  for (const runtime of runtimes) runtime.close();
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function town(options: Record<string, unknown> = {}) {
  const manifest = createTownManifest({
    profile: 'town-v2',
    count: 2,
    seed: 'city-app-views',
    cityLedgers: true,
    attestedReviews: true,
    follow: true,
    balanceOfPayments: true,
    ...options,
  });
  const root = mkdtempSync(join(tmpdir(), 'city-app-views-'));
  roots.push(root);
  const runtime = new OpenSocietyRuntime(root, manifest);
  runtimes.push(runtime);
  return { state: runtime.state, actorId: manifest.residents[0]!.id };
}
const refusal = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    if (error instanceof ToolRefusal) return error.reason;
    throw error;
  }
  return 'answered';
};

/** Every view each app lists on this town (`transit` needs a town with public transit). */
const VIEWS: Readonly<Record<string, readonly string[]>> = {
  market: ['offers', 'orders', 'registry', 'prices', 'reviews'],
  reviews: ['recent', 'subject', 'fact', 'market'],
  work: ['postings', 'employment', 'reviews'],
  life: ['posts', 'follow'],
  bank: ['account', 'terms'],
  government: [
    'decisions',
    'offices',
    'registry',
    'associations',
    'archive',
    'courts',
    'education',
    'health',
    'services',
    'fiscal',
    'balance-of-payments',
    'employment',
    'housing',
    'reviews',
  ],
};

describe('city app views on a newly founded town', () => {
  const { state, actorId } = town();

  test('every listed view answers with its app and operation, and paged lists start empty', () => {
    const refused: string[] = [];
    for (const [app, views] of Object.entries(VIEWS))
      for (const operation of views) {
        const args = {
          app,
          operation,
          args: { subjectId: actorId, factKind: 'order', factSourceId: 'order-none' },
        };
        if (refusal(() => executeCityAppQuery({ state, actorId, args })) !== 'answered') {
          refused.push(`${app} ${operation}`);
          continue;
        }
        const data = executeCityAppQuery({ state, actorId, args }).data as Record<string, unknown>;
        expect(data, `${app} ${operation}`).toMatchObject({ app, operation });
        if ('total' in data) expect(data.start, `${app} ${operation}`).toBe(0);
      }
    expect(refused).toEqual([]);
  });

  test('an app without an operation shows its default view', () => {
    for (const [app, operation] of [
      ['market', 'offers'],
      ['reviews', 'recent'],
      ['work', 'postings'],
      ['life', 'posts'],
      ['bank', 'account'],
      ['government', 'decisions'],
    ])
      expect(executeCityAppQuery({ state, actorId, args: { app } }).data).toMatchObject({
        app,
        operation,
      });
  });

  test('a view another app lists, an unknown app and a town without the apps are refused', () => {
    expect(
      refusal(() =>
        executeCityAppQuery({ state, actorId, args: { app: 'government', operation: 'terms' } }),
      ),
    ).toBe('unknown-city-app-operation');
    expect(
      refusal(() =>
        executeCityAppQuery({ state, actorId, args: { app: 'bank', operation: 'fiscal' } }),
      ),
    ).toBe('unknown-city-app-operation');
    expect(refusal(() => executeCityAppQuery({ state, actorId, args: { app: 'casino' } }))).toBe(
      'unknown-city-app',
    );
    expect(refusal(() => executeCityAppQuery({ state, actorId, args: {} }))).toBe(
      'unknown-city-app',
    );
    expect(
      refusal(() =>
        executeCityAppQuery({
          state: Object.fromEntries(
            Object.entries(state).filter(([key]) => key !== 'cityLedgers'),
          ) as OpenSocietyState,
          actorId,
          args: { app: 'market' },
        }),
      ),
    ).toBe('city-apps-v2-not-enabled');
  });
});
