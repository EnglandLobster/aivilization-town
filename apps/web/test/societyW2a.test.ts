import w2aObservation from './fixtures/w2a-county-observation-v1.json';
import historicalObservation from './fixtures/society-observation-v1.json';
import { parseSocietyObservationDocument } from '@aivilization/observability';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { SocietyScreen } from '../client/society/components/SocietyScreen';
import type { SocietyLayer } from '../client/society/model';
import type { SocietyActions, SocietySnapshot } from '../client/society/store';
import { orderedFrames } from '../client/society/logic/timeline';

const w2a = parseSocietyObservationDocument(w2aObservation);
const historical = parseSocietyObservationDocument(historicalObservation);
const noop = {} as unknown as SocietyActions;

function snapshot(document: typeof w2a, patch: Partial<SocietySnapshot> = {}): SocietySnapshot {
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
    selectedEnterpriseId: null,
    drawerOpen: false,
    theme: 'light',
    sourceLabel: '离线夹具',
    sourceDetail: 'w2a-county-observation-v1.json',
    tokenSet: false,
    errors: [],
    notices: [],
    lastLoadedAt: 0,
    ...patch,
  };
}

function render(document: typeof w2a, layer: SocietyLayer): string {
  return renderToStaticMarkup(
    createElement(SocietyScreen, { snapshot: snapshot(document, { layer }), actions: noop }),
  );
}

describe('W2a county fixture renders the six new cards', () => {
  test('the document is v3 and carries the W2a layer', () => {
    expect(w2a.version.facts).toBe('observation-facts-v3');
    expect(w2a.w2a?.version).toBe('society-w2a-v1');
    expect(w2a.w2a?.districts.length).toBeGreaterThan(0);
    expect(w2a.w2a?.builtStock).toHaveLength(3);
    expect(w2a.w2a?.utilities).toHaveLength(2);
  });

  test('districts shows foot traffic, third places and the organic metrics', () => {
    const html = render(w2a, 'districts');
    expect(html).toContain('街区与第三空间人流');
    expect(html).toContain('有机成熟度与价值构成');
    expect(html).toContain('说—办比');
    expect(html).toContain('企业中间投入率');
    expect(html).toContain('60.0%');
    expect(html).toContain('第三空间');
  });

  test('built stock shows condition, area and the recorded change history', () => {
    const html = render(w2a, 'builtStock');
    expect(html).toContain('建成存量年代与建筑状态');
    expect(html).toContain('b-noodle');
    expect(html).toContain('120 m²');
    expect(html).toContain('翻修');
  });

  test('population shows the pyramid and every life-course flow', () => {
    const html = render(w2a, 'population');
    expect(html).toContain('人口金字塔与生命流量');
    expect(html).toContain('adult');
    expect(html).toContain('门槛激活');
    expect(html).toContain('继承托管');
  });

  test('utilities and environment keep quantities and raw readings apart', () => {
    const utilities = render(w2a, 'utilities');
    expect(utilities).toContain('公用网负荷与配给状态');
    expect(utilities).toContain('conn-chen-water-meter');
    expect(utilities).toContain('ration-electricity-peak');
    const environment = render(w2a, 'environment');
    expect(environment).toContain('客观物理读数');
    expect(environment).toContain('near-market');
    expect(environment).toContain('不合成宜居分');
    expect(environment).not.toContain('宜居分：');
  });

  test('visitors show the boundary wallet without granting them a vote', () => {
    const html = render(w2a, 'visitors');
    expect(html).toContain('在镇非居民与边界消费');
    expect(html).toContain('v-traveler-a');
    expect(html).toContain('30 CNY');
  });
});

describe('a historical town degrades without the W2a layer', () => {
  test('the six W2a tabs are hidden when the document has no W2a section', () => {
    const html = render(historical, 'life');
    expect(html).not.toContain('街区与人流');
    expect(html).not.toContain('建成存量');
    expect(html).not.toContain('人口金字塔');
    expect(html).not.toContain('公用网负荷');
  });

  test('an explicitly selected W2a layer shows an honest empty note, not zeroes', () => {
    const html = render(historical, 'districts');
    expect(html).toContain('此镇没有 W2a 观察数据');
    expect(html).not.toContain('有机成熟度与价值构成');
  });

  test('the new cards keep the CSP hygiene rules', () => {
    for (const layer of [
      'districts',
      'builtStock',
      'population',
      'utilities',
      'environment',
      'visitors',
    ] as const) {
      const html = render(w2a, layer);
      expect(html).not.toMatch(/\sstyle=/);
      expect(html).not.toContain('<script');
      expect(html).not.toMatch(/https?:\/\//);
      expect(html).not.toContain('javascript:');
    }
  });
});
