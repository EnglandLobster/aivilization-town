import societyObservation from './fixtures/society-observation-v1.json';
import { parseSocietyObservationDocument } from '@aivilization/observability';
import { describe, expect, test } from 'vitest';
import {
  FLOW_SECTORS,
  buildFlowDiagram,
  edgeLabelPoint,
  edgePath,
  edgeWidthClass,
  sectorInfo,
} from '../client/society/logic/flows';
import {
  DAY_MS,
  compactAmount,
  formatAmount,
  formatDuration,
  formatNumber,
  formatPercent,
  formatRate,
  simClock,
} from '../client/society/logic/format';

const document = parseSocietyObservationDocument(societyObservation);
const matrix = document.moneyFlow;

describe('five-sector flow diagram', () => {
  test('always shows the five sectors plus the separate authority and named residual', () => {
    const diagram = buildFlowDiagram(matrix);
    expect(
      diagram.nodes.filter((node) => node.id !== 'monetary-authority' && node.id !== 'residual'),
    ).toHaveLength(5);
    expect(diagram.nodes.map((node) => node.id)).toEqual([
      'household',
      'enterprise',
      'treasury',
      'bank',
      'outside',
      'monetary-authority',
      'residual',
    ]);
    const authority = diagram.nodes.find((node) => node.id === 'monetary-authority')!;
    expect(authority.detail).toContain('单列');
    expect(authority.net).toBe(matrix.monetaryAuthority.net);
    expect(diagram.nodes.find((node) => node.id === 'residual')!.balance).toBe(
      matrix.residual.amount,
    );
  });

  test('keeps zero-activity sectors visible instead of hiding them', () => {
    const diagram = buildFlowDiagram(matrix);
    const enterprise = diagram.nodes.find((node) => node.id === 'enterprise')!;
    expect(enterprise.balance).toBe(0);
    expect(enterprise.inflow).toBe(0);
    expect(enterprise.outflow).toBe(0);
    expect(FLOW_SECTORS).toHaveLength(5);
  });

  test('formats recorded edges with a bounded magnitude and deterministic order', () => {
    const diagram = buildFlowDiagram(matrix);
    expect(diagram.edges.length).toBe(matrix.flows.length);
    expect(diagram.maxAmount).toBe(180);
    for (const edge of diagram.edges) {
      expect(edge.amount).toBeGreaterThan(0);
      expect(edge.magnitude).toBeGreaterThan(0);
      expect(edge.magnitude).toBeLessThanOrEqual(1);
      expect(edge).toHaveProperty('fromLabel');
      expect(edge).toHaveProperty('toLabel');
    }
    const amounts = diagram.edges.map((edge) => edge.amount);
    expect(amounts).toEqual([...amounts].sort((a, b) => b - a));
    expect(edgeWidthClass(1)).toBe('soc-edge-w4');
    expect(edgeWidthClass(0.1)).toBe('soc-edge-w1');
  });

  test('passes the checks the document supports and reports the named residual', () => {
    const diagram = buildFlowDiagram(matrix);
    const byId = new Map(diagram.findings.map((finding) => [finding.id, finding]));
    expect(diagram.reconciled).toBe(true);
    expect(byId.get('conservation')?.severity).toBe('ok');
    expect(byId.get('money-supply')?.severity).toBe('ok');
    expect(byId.get('sector-flow-sums')?.severity).toBe('ok');
    expect(byId.get('residual')?.severity).toBe('warn');
    expect(byId.get('monetary-authority')?.severity).toBe('ok');
  });

  test('reports a broken conservation flag and a money-supply gap as findings', () => {
    const broken = {
      ...matrix,
      conservation: {
        ...matrix.conservation,
        reconciled: false,
        circulatingAccounts: matrix.conservation.moneySupply + 10,
      },
    };
    const diagram = buildFlowDiagram(broken);
    const byId = new Map(diagram.findings.map((finding) => [finding.id, finding]));
    expect(diagram.reconciled).toBe(false);
    expect(byId.get('conservation')?.severity).toBe('error');
    expect(byId.get('money-supply')?.severity).toBe('error');
  });

  test('geometries are deterministic and opposite directions bend apart', () => {
    expect(edgePath('household', 'outside')).toBe(edgePath('household', 'outside'));
    expect(edgePath('household', 'outside')).not.toBe(edgePath('outside', 'household'));
    const point = edgeLabelPoint('household', 'outside');
    expect(Number.isFinite(point.x)).toBe(true);
    expect(Number.isFinite(point.y)).toBe(true);
    expect(sectorInfo('bank').label).toBe('银行');
  });
});

describe('deterministic formatting', () => {
  test('groups thousands and keeps non-finite values explicit', () => {
    expect(formatNumber(1234.5)).toBe('1,235');
    expect(formatNumber(1234.5, 1)).toBe('1,234.5');
    expect(formatNumber(-9876.54, 2)).toBe('-9,876.54');
    expect(formatNumber(Number.NaN)).toBe('—');
    expect(formatAmount(10, 'unit')).toBe('10 unit');
    expect(formatAmount(3.3333, 'unit')).toBe('3.33 unit');
    expect(formatAmount(Number.POSITIVE_INFINITY)).toBe('—');
  });

  test('compacts magnitudes', () => {
    expect(compactAmount(12)).toBe('12');
    expect(compactAmount(999)).toBe('999');
    expect(compactAmount(1_500)).toBe('1.5k');
    expect(compactAmount(2_400_000)).toBe('2.4M');
    expect(compactAmount(-1_200)).toBe('-1.2k');
  });

  test('formats a simulation day clock from the canonical 24h day', () => {
    expect(simClock(0)).toMatchObject({ day: 0, hour: 0, minute: 0, label: '第 1 天 00:00' });
    expect(simClock(3_600_000).short).toBe('01:00');
    expect(simClock(DAY_MS + 90 * 60_000).label).toBe('第 2 天 01:30');
    expect(simClock(-5).short).toBe('00:00');
    expect(formatDuration(90 * 60_000)).toBe('1 小时 30 分');
    expect(formatDuration(30_000)).toBe('<1 分');
    expect(formatDuration(1)).toBe('<1 分');
  });

  test('never turns a missing rate into 0', () => {
    expect(formatPercent(null)).toBe('—');
    expect(formatPercent(0)).toBe('0%');
    expect(formatPercent(0.456, 1)).toBe('45.6%');
    expect(formatRate(null)).toBe('—');
    expect(formatRate(0)).toBe('0.0');
    expect(formatRate(2.5)).toBe('2.50');
  });
});
