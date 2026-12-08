import { expect, test } from 'vitest';
import type { ObserverProviderContext } from './ports';
import { fallbackBrainLayer, fallbackMoneyFlow } from './fallback';

function context(
  worldEvents: unknown[],
  residents = 2,
  moneySupply = 100,
): ObserverProviderContext {
  return {
    manifest: {
      simulationId: 'fallback',
      seed: 'seed',
      residents: [{ id: 'r1' }, { id: 'r2' }],
      rhythm: { dayLengthMs: 86_400_000 },
      townDefinition: {},
    },
    state: {
      residents: Object.fromEntries(
        Array.from({ length: residents }, (_, index) => [`r${index + 1}`, {}]),
      ),
      world: {
        moneySupply,
        agents: { r1: { balance: 10 }, r2: { balance: 10 } },
        enterprises: {},
        locations: {},
        marketPools: {},
      },
    },
    commits: [{ sequence: 1, worldEvents }],
    window: { from: 0, to: 86_400_000 },
    currency: 'unit',
    dayLengthMs: 86_400_000,
    openingMoneySupply: 100,
  } as unknown as ObserverProviderContext;
}

test('the fallback money fold classifies the event families it knows', () => {
  const flows = fallbackMoneyFlow(
    context([
      {
        type: 'ExternalTradeExecuted',
        payload: { direction: 'import', trader: { agentId: 'r1' }, totalCurrency: 5 },
      },
      {
        type: 'ExternalTradeExecuted',
        payload: { direction: 'export', trader: { enterpriseId: 'e1' }, totalCurrency: 3 },
      },
      { type: 'MedicalTreatmentCharged', payload: { amount: 2 } },
      { type: 'IncomeTaxCharged', payload: { amount: 1 } },
      { type: 'PublicBudgetSpent', payload: { amount: 4 } },
      { type: 'WagePaid', payload: { amount: 6, agentId: 'r1', fundingSource: 'mint' } },
      { type: 'WagePaid', payload: { amount: 7, agentId: 'r1', fundingSource: 'employer' } },
      { type: 'WagePaid', payload: { amount: 8, agentId: 'r1', fundingSource: 'treasury' } },
      { type: 'SubsidyPaid', payload: { amount: 9, agentId: 'r1', fundingSource: 'mint' } },
      { type: 'SafetyNetGranted', payload: { amount: 10, agentId: 'r1' } },
      { type: 'PensionPaid', payload: { amount: 11, agentId: 'r1', fundingSource: 'treasury' } },
    ]),
  );
  expect(flows.sectors.map((sector) => sector.sector)).toEqual([
    'household',
    'enterprise',
    'treasury',
    'bank',
    'outside',
  ]);
  expect(flows.monetaryAuthority.injections).toBeGreaterThan(0);
  expect(flows.flows.length).toBeGreaterThan(0);
});

test('the fallback brain layer reports a null rate when there are no resident-days', () => {
  const brain = fallbackBrainLayer(context([], 0));
  expect(brain.available).toBe(false);
  expect(brain.residentDays).toBe(0);
  expect(brain.wakes.perResidentDay).toBeNull();
  expect(brain.requests.perResidentDay).toBeNull();
});
