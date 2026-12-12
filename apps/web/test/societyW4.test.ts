/**
 * W4 metropolitan panels (RFC W4 §5): money, fiscal and brain cost render from their own sources,
 * a missing figure shows "—" (never 0), and a document without `w4` (every v1–v5 document) hides
 * the three tabs and renders exactly as before.
 */
import historicalObservation from './fixtures/society-observation-v1.json';
import { parseSocietyObservationDocument, type SocietyW4Layer } from '@aivilization/observability';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { SocietyScreen } from '../client/society/components/SocietyScreen';
import type { SocietyLayer } from '../client/society/model';
import type { SocietyActions, SocietySnapshot } from '../client/society/store';
import { orderedFrames } from '../client/society/logic/timeline';

const historical = parseSocietyObservationDocument(historicalObservation);
const noop = {} as unknown as SocietyActions;

const W4: SocietyW4Layer = {
  money: {
    currency: 'CNY',
    m0: 1_000_000,
    reserves: 120_000,
    currencyInCirculation: 880_000,
    m1: null,
    m2: null,
    multiplier: null,
    banks: [],
  },
  fiscal: {
    currency: 'CNY',
    months: [
      {
        period: '2024-02',
        total: 5_000,
        byBase: [
          { base: 'income', amount: 3_000 },
          { base: 'property-holding', amount: 2_000 },
        ],
      },
    ],
    trailingRevenue: null,
    arrears: { count: 1, amount: 120 },
    districtBudgets: [{ districtId: 'district-cbd', amount: 900 }],
  },
  brainCost: {
    routingIds: ['brain-routing-a', 'brain-routing-b'],
    byTier: [
      { tier: 'A', residents: 3, wakes: 40, promptTokens: 9_000, completionTokens: 800 },
      { tier: 'B', residents: 20, wakes: 120, promptTokens: 20_000, completionTokens: 2_000 },
      { tier: 'C', residents: 7, wakes: 7, promptTokens: 700, completionTokens: 70 },
    ],
    promotions: 2,
    upgrades: 3,
    downgrades: 7,
    significantEvents: 5,
    scannedThrough: 1234,
  },
};

const withW4 = parseSocietyObservationDocument({ ...historicalObservation, w4: W4 });

function render(document: typeof historical, layer: SocietyLayer): string {
  const frames = orderedFrames(document.frames);
  const snapshot: SocietySnapshot = {
    status: 'ready',
    loading: false,
    mode: 'replay',
    document,
    frames,
    cursorAt: frames.at(-1)?.at ?? 0,
    playing: false,
    speed: 1,
    loop: false,
    layer,
    selectedResidentId: document.residents[0]?.residentId ?? null,
    selectedEnterpriseId: null,
    drawerOpen: false,
    theme: 'light',
    sourceLabel: '离线夹具',
    sourceDetail: 'society-observation-v1.json',
    tokenSet: false,
    errors: [],
    notices: [],
    lastLoadedAt: 0,
  };
  return renderToStaticMarkup(createElement(SocietyScreen, { snapshot, actions: noop }));
}

describe('W4 panels', () => {
  test('a historical document has no W4 tab and its life layer renders unchanged', () => {
    expect(historical.w4).toBeUndefined();
    const html = render(historical, 'life');
    for (const label of ['货币与银行', '财政', '大脑成本']) expect(html).not.toContain(label);
    expect(render(historical, 'money')).toContain('此镇没有 W4 观察数据');
  });

  test('money: M0 and C from state, M1/M2 unknown until a bank publishes a sheet', () => {
    const html = render(withW4, 'money');
    expect(html).toContain('货币与银行');
    // The facts are cents; the panel shows 元.
    expect(html).toContain('10,000.00');
    expect(html).toContain('8,800.00');
    expect(html).toContain('还没有任何银行发布资产负债摘要');
    expect(html).toContain('—');
  });

  test('fiscal: monthly revenue by base, arrears and district budgets', () => {
    const html = render(withW4, 'fiscal');
    expect(html).toContain('2024-02');
    expect(html).toContain('property-holding');
    expect(html).toContain('district-cbd');
  });

  test('brain cost: per tier, and two run configurations are flagged as reported apart', () => {
    const html = render(withW4, 'brainCost');
    expect(html).toContain('运维账 brain-ledger-v2');
    expect(html).toContain('2 种运行配置');
    expect(html).toContain('9,000');
  });

  test('a malformed panel is refused by the contract', () => {
    expect(() =>
      parseSocietyObservationDocument({ ...historicalObservation, w4: { banks: [] } }),
    ).toThrow('invalid-contract:w4.banks:unknown-panel');
  });
});
