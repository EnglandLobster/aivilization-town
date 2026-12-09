import w1Observation from './fixtures/w1-county-observation-v1.json';
import societyObservation from './fixtures/society-observation-v1.json';
import { parseSocietyObservationDocument } from '@aivilization/observability';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { EnterpriseLayer } from '../client/society/components/EnterpriseLayer';
import { IndustryLayer } from '../client/society/components/IndustryLayer';
import { SocietyScreen } from '../client/society/components/SocietyScreen';
import { buildEnterpriseCards, buildIndustryView } from '../client/society/logic/w1';
import type { SocietyActions, SocietySnapshot } from '../client/society/store';
import { orderedFrames } from '../client/society/logic/timeline';

const county = parseSocietyObservationDocument(w1Observation);
const countyW1 = county.w1!;
const historical = parseSocietyObservationDocument(societyObservation);
const noop = {} as unknown as SocietyActions;

function snapshot(document: typeof county, patch: Partial<SocietySnapshot> = {}): SocietySnapshot {
  const frames = orderedFrames(document.frames);
  return {
    status: 'ready',
    loading: false,
    mode: 'replay',
    document,
    frames,
    cursorAt: frames.at(-1)?.at ?? 0,
    playing: false,
    speed: 1,
    loop: false,
    layer: 'life',
    selectedResidentId: document.residents[0]?.residentId ?? null,
    selectedEnterpriseId: document.w1?.enterprises[0]?.enterpriseId ?? null,
    drawerOpen: false,
    theme: 'light',
    sourceLabel: '离线夹具',
    sourceDetail: 'w1-county-observation-v1.json',
    tokenSet: false,
    errors: [],
    notices: [],
    lastLoadedAt: 0,
    ...patch,
  };
}

describe('W1 county fixture carries a role-complete industry layer', () => {
  test('the document is v2 and keeps the W1 section contract-valid', () => {
    expect(county.version.facts).toBe('observation-facts-v2');
    expect(countyW1.chains.map((chain) => chain.id)).toEqual([
      'field-to-noodle',
      'forest-to-house',
    ]);
    expect(countyW1.localProduction?.map((line) => line.commodity)).toEqual([
      'bricks',
      'flour',
      'grain',
      'noodles',
      'planks',
    ]);
    expect(countyW1.transfers).toHaveLength(2);
    expect(countyW1.reportPeriods).toHaveLength(1);
  });

  test('groups local chain flows apart from port flows', () => {
    const view = buildIndustryView(countyW1);
    expect(view.chains).toHaveLength(2);
    expect(view.chains[0]?.stages.map((stage) => stage.commodity)).toEqual([
      'grain',
      'flour',
      'noodles',
    ]);
    expect(view.chains[0]?.quantity).toBe(40 + 30 + 1);
    expect(view.unchained).toEqual([]);
    expect(view.external.map((flow) => `${flow.direction}:${flow.commodity}`).sort()).toEqual([
      'export:bricks',
      'import:flour',
    ]);
    expect(view.external.find((flow) => flow.direction === 'import')?.quantity).toBe(10);
  });

  test('reads the import-share windows and the falling trend without recomputing them', () => {
    const view = buildIndustryView(countyW1);
    const flour = view.imports.find((row) => row.commodity === 'flour')!;
    expect(flour.windows.map((window) => window.importShare)).toEqual([0.75, 0.529, 0.222]);
    expect(flour.trend).toBe('falling');
    expect(flour.delta).toBeCloseTo(0.222 - 0.75, 6);
    const bricks = view.imports.find((row) => row.commodity === 'bricks')!;
    expect(bricks.trend).toBe('flat');
  });

  test('sums the two transfer kinds and keeps every posting', () => {
    const view = buildIndustryView(countyW1);
    const grants = view.transfers.find((row) => row.transferKind === 'superior-grant')!;
    const remittances = view.transfers.find((row) => row.transferKind === 'remittance')!;
    expect(grants.total).toBe(2_000);
    expect(grants.entries[0]?.ruleId).toBe('grant-per-capita');
    expect(remittances.total).toBe(800);
    expect(remittances.entries[0]?.householdId).toBe('household-chen');
  });
});

describe('W1 enterprise cards', () => {
  test('shows the recorded PnL for the enterprises that have a report', () => {
    const cards = buildEnterpriseCards(countyW1);
    expect(cards.map((card) => card.enterpriseId)).toEqual([
      'e-grocery',
      'e-kiln',
      'e-mill',
      'e-noodle',
    ]);
    const mill = cards.find((card) => card.enterpriseId === 'e-mill')!;
    expect(mill.hasReport).toBe(true);
    expect(mill.revenue).toBe(1_800);
    expect(mill.net).toBe(714);
    expect(mill.cost).toBe(600 + 300 + 100 + 0 + 54 + 20 + 12);
    expect(mill.margin).toBeCloseTo(714 / 1_800, 6);
    expect(mill.pnlLines.map((line) => line.id)).toContain('toolWear');
  });

  test('an enterprise without a report says so instead of printing zeroes', () => {
    const cards = buildEnterpriseCards(countyW1);
    const kiln = cards.find((card) => card.enterpriseId === 'e-kiln')!;
    expect(kiln.hasReport).toBe(false);
    expect(kiln.revenue).toBeNull();
    expect(kiln.cost).toBeNull();
    expect(kiln.net).toBeNull();
    expect(kiln.margin).toBeNull();
    expect(kiln.pnlLines).toEqual([]);
  });

  test('attaches standing orders with their buyer/seller role and stop reason', () => {
    const cards = buildEnterpriseCards(countyW1);
    const noodle = cards.find((card) => card.enterpriseId === 'e-noodle')!;
    expect(noodle.orders).toHaveLength(1);
    expect(noodle.orders[0]?.orderId).toBe('order-flour');
    expect(noodle.orders[0]?.role).toBe('buyer');
    expect(noodle.orders[0]?.lastExecution).toEqual({ quantity: 5, unitPrice: 6, total: 30 });
    const grain = countyW1.standingOrders.find((order) => order.orderId === 'order-grain')!;
    expect(grain.status).toBe('stopped');
    expect(grain.stopReason).toBe('price-above-limit');
  });
});

describe('W1 layers render from the county fixture', () => {
  test('industry layer shows both chains, the port split and the import-share table', () => {
    const html = renderToStaticMarkup(
      createElement(IndustryLayer, { layer: countyW1, currency: 'CNY' }),
    );
    expect(html).toContain('产业链货流');
    expect(html).toContain('field-to-noodle');
    expect(html).toContain('forest-to-house');
    expect(html).toContain('口岸进出');
    expect(html).toContain('进口');
    expect(html).toContain('出口');
    expect(html).toContain('按商品的进口份额');
    expect(html).toContain('进口份额下降');
    expect(html).toContain('75.0%');
    expect(html).toContain('上级转移支付');
    expect(html).toContain('外出务工汇款');
    expect(html).toContain('2,000');
    expect(html).toContain('800');
    expect(html).not.toMatch(/\sstyle=/);
  });

  test('enterprise layer renders the PnL card, inventory, employees and orders', () => {
    const html = renderToStaticMarkup(
      createElement(EnterpriseLayer, {
        layer: countyW1,
        currency: 'CNY',
        selectedEnterpriseId: 'e-noodle',
        onSelectEnterprise: () => undefined,
      }),
    );
    expect(html).toContain('企业损益与经营');
    expect(html).toContain('e-noodle');
    expect(html).toContain('营业收入');
    expect(html).toContain('原料成本');
    expect(html).toContain('工具磨损');
    expect(html).toContain('损益收支');
    expect(html).toContain('常备单');
    expect(html).toContain('执行');
    expect(html).toContain('30 CNY');
    expect(html).not.toMatch(/\sstyle=/);
  });

  test('the screen exposes the W1 tabs only when the document has a W1 section', () => {
    const withW1 = renderToStaticMarkup(
      createElement(SocietyScreen, {
        snapshot: snapshot(county, { layer: 'industry' }),
        actions: noop,
      }),
    );
    expect(withW1).toContain('产业链与口岸');
    expect(withW1).toContain('企业损益');
    expect(withW1).toContain('产业链货流');
    const withoutW1 = renderToStaticMarkup(
      createElement(SocietyScreen, {
        snapshot: snapshot(historical, { layer: 'life' }),
        actions: noop,
      }),
    );
    expect(withoutW1).not.toContain('产业链与口岸');
    expect(withoutW1).not.toContain('企业损益');
  });

  test('forcing a W1 layer on a historical town degrades to an explicit note', () => {
    const html = renderToStaticMarkup(
      createElement(SocietyScreen, {
        snapshot: snapshot(historical, { layer: 'industry' }),
        actions: noop,
      }),
    );
    expect(html).toContain('此镇没有 W1 观察数据');
    expect(html).not.toContain('产业链货流');
  });

  test('the W1 stylesheet is local and adapts down to a 390px phone', async () => {
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const css = readFileSync(
      fileURLToPath(new URL('../client/society/society.css', import.meta.url)),
      'utf8',
    );
    for (const token of ['soc-chain-grid', 'soc-enterprise-layout', 'soc-pnl-summary'])
      expect(css).toContain(token);
    expect(css).toMatch(/@media \(max-width: 420px\)/);
    expect(css).toContain('grid-template-columns: minmax(0, 1fr)');
    expect(css).not.toContain('@import');
    expect(css).not.toMatch(/url\(\s*['"]?https?:/);
  });
});
