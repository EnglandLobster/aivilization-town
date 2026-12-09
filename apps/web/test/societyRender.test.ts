import societyObservation from './fixtures/society-observation-v1.json';
import { parseSocietyObservationDocument } from '@aivilization/observability';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { SocietyScreen } from '../client/society/components/SocietyScreen';
import type { SocietyLayer } from '../client/society/model';
import type { SocietyActions, SocietySnapshot } from '../client/society/store';
import { orderedFrames } from '../client/society/logic/timeline';

const document = parseSocietyObservationDocument(societyObservation);
const frames = orderedFrames(document.frames);
const noop = {} as unknown as SocietyActions;

function snapshotWith(patch: Partial<SocietySnapshot> = {}): SocietySnapshot {
  return {
    status: 'ready',
    loading: false,
    mode: 'replay',
    document,
    frames,
    cursorAt: frames[6]!.at,
    playing: false,
    speed: 1,
    loop: false,
    layer: 'life',
    selectedResidentId: 'resident-0001',
    selectedEnterpriseId: null,
    drawerOpen: false,
    theme: 'light',
    sourceLabel: '提交序回放',
    sourceDetail: '/observer/v1/observation?mode=replay',
    tokenSet: false,
    errors: [],
    notices: [],
    lastLoadedAt: 0,
    ...patch,
  };
}

function render(layer: SocietyLayer = 'life', patch: Partial<SocietySnapshot> = {}): string {
  return renderToStaticMarkup(
    createElement(SocietyScreen, { snapshot: snapshotWith({ layer, ...patch }), actions: noop }),
  );
}

describe('society screen renders the committed fixture', () => {
  test('renders places, residents, stages and the timeline from the fixture', () => {
    const html = render('life');
    expect(html).toContain('社会显微镜');
    expect(html).toContain('Clinic');
    expect(html).toContain('Market');
    expect(html).toContain('Workshop');
    expect(html).toContain('Residential Block');
    expect(html).toContain('居民 0001');
    expect(html).toContain('居民 0002');
    expect(html).toContain('步行中');
    expect(html).toContain('人流热度');
    expect(html).toContain('提交 #81');
    expect(html).toContain('第 1 天');
    expect(html).toContain('关键帧 7/8');
  });

  test('renders the resident card with body facts, ledger, relations and attributed quotes', () => {
    const html = render('life');
    expect(html).toContain('生理与心情');
    expect(html).toContain('体力');
    expect(html).toContain('心情');
    expect(html).toContain('压力');
    expect(html).toContain('个人账目');
    expect(html).toContain('3.33 unit');
    expect(html).toContain('家庭 · 雇佣 · 人际');
    expect(html).toContain('交易对方');
    expect(html).toContain('居民原话');
    expect(html).toContain('我先去趟诊所，回来再聊。');
    expect(html).toContain('fact:fact-2');
    expect(html).toContain('governance.propose');
    expect(html).toContain('身体阶段 · 推定');
    expect(html).toContain('系统事实');
  });

  test('renders the five-sector money layer with authority and residual kept apart', () => {
    const html = render('flows');
    for (const label of ['家庭', '企业', '国库', '银行', '外部', '货币当局', '具名残差'])
      expect(html).toContain(label);
    expect(html).toContain('对账通过');
    expect(html).toContain('流通货币');
    expect(html).toContain('边界净流入');
    expect(html).toContain('本窗口没有铸币或销毁。');
    expect(html).toContain('五部门之外仍有 180 记在具名账户上');
    expect(html).toContain('货币当局（单列）');
  });

  test('renders the brain layer with scripted-zero and measured/extrapolated labels', () => {
    const html = render('brains');
    expect(html).toContain('大脑唤醒与请求');
    expect(html).toContain('脚本零值');
    expect(html).toContain('实测');
    expect(html).toContain('唤醒');
    expect(html).toContain('请求');
    expect(html).toContain('常住');
    expect(html).toContain('没有按原因记录的唤醒');
    expect(html).toContain('来自运维记录，不是世界事实');
  });

  test('renders a loading splash and an explicit error state without a document', () => {
    const loading = renderToStaticMarkup(
      createElement(SocietyScreen, {
        snapshot: snapshotWith({
          status: 'loading',
          loading: true,
          document: null,
          frames: [],
        }),
        actions: noop,
      }),
    );
    expect(loading).toContain('正在读取观察文档');
    expect(loading).toContain('society-observation-v1');
    const failed = renderToStaticMarkup(
      createElement(SocietyScreen, {
        snapshot: snapshotWith({
          status: 'error',
          document: null,
          frames: [],
          errors: [{ kind: 'load', message: 'observer-token-required: 凭据无效' }],
        }),
        actions: noop,
      }),
    );
    expect(failed).toContain('role="alert"');
    expect(failed).toContain('observer-token-required');
    expect(failed).toContain('重试');
  });

  test('renders without inline styles, scripts or external resources', () => {
    for (const layer of ['life', 'flows', 'brains'] as const) {
      const html = render(layer);
      expect(html).not.toMatch(/\sstyle=/);
      expect(html).not.toContain('javascript:');
      expect(html).not.toContain('<script');
      expect(html).not.toMatch(/https?:\/\//);
      expect(html).not.toContain('dangerouslySetInnerHTML');
    }
  });
});

describe('strict CSP hygiene', () => {
  const societyDir = fileURLToPath(new URL('../client/society/', import.meta.url));

  function filesUnder(directory: string): string[] {
    return readdirSync(directory, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name));
  }

  test('view sources avoid inline code, inline styles and dynamic evaluation', () => {
    const files = filesUnder(societyDir);
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      expect(source, file).not.toContain('unsafe-inline');
      expect(source, file).not.toContain('dangerouslySetInnerHTML');
      expect(source, file).not.toMatch(/\binnerHTML\b/);
      expect(source, file).not.toMatch(/\beval\s*\(/);
      expect(source, file).not.toMatch(/new Function\s*\(/);
      expect(source, file).not.toMatch(/\sstyle=\{/);
      expect(source, file).not.toMatch(/\sstyle="/);
      expect(source, file).not.toContain('javascript:');
    }
  });

  test('the stylesheet has no external imports, fonts or remote urls', () => {
    const css = readFileSync(join(societyDir, 'society.css'), 'utf8');
    expect(css).not.toContain('@import');
    expect(css).not.toMatch(/url\(\s*['"]?https?:/);
    expect(css).not.toContain('expression(');
  });

  test('the built bundle keeps the CSP contract when a build is present', () => {
    const assets = fileURLToPath(new URL('../dist/client/assets/', import.meta.url));
    if (!existsSync(assets)) return;
    const files = readdirSync(assets).filter(
      (name) => name.endsWith('.js') || name.endsWith('.css'),
    );
    expect(files.length).toBeGreaterThan(0);
    for (const name of files) {
      const text = readFileSync(join(assets, name), 'utf8');
      expect(text, name).not.toContain('unsafe-inline');
      expect(text, name).not.toMatch(/\beval\s*\(/);
      if (name.endsWith('.js')) expect(text, name).not.toMatch(/new Function\s*\(/);
    }
    const scripts = files.filter((name) => name.endsWith('.js'));
    const built = scripts.map((name) => readFileSync(join(assets, name), 'utf8')).join('\n');
    expect(built).toContain('社会显微镜');
  });
});
