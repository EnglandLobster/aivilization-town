/**
 * The `/ui/society` screen: one read-only shell over an observation document.
 *
 * Layout: a source/status header, a one-line overview, the layer stage, a resident rail (a bottom
 * drawer on narrow screens), and the replay bar. Everything is derived from the document and the
 * cursor; the screen never fetches, never decides, and has no state of its own so it can be rendered
 * statically in tests.
 */
import { useRef } from 'react';
import type { SocietyLayer } from '../model';
import type { SocietyActions, SocietySnapshot } from '../store';
import { buildPlaceNodes } from './../logic/layout';
import { footTraffic } from './../logic/traffic';
import { cursorAt } from './../logic/timeline';
import { buildResidentView, residentList } from './../logic/card';
import { formatAmount, formatNumber, simClock } from './../logic/format';
import { LivingMap } from './LivingMap';
import { FlowDiagram } from './FlowDiagram';
import { BrainLayer } from './BrainLayer';
import { IndustryLayer } from './IndustryLayer';
import { EnterpriseLayer } from './EnterpriseLayer';
import { W2aLayer } from './W2aLayer';
import { W4Layer } from './W4Layer';
import { Timeline } from './Timeline';
import { ResidentPanel } from './ResidentPanel';
import { ResidentIndex } from './ResidentIndex';
import { SourceBar } from './SourceBar';
import { Badge, EmptyNote, SectionTitle } from './Bits';

type SocietyScreenProps = {
  readonly snapshot: SocietySnapshot;
  readonly actions: SocietyActions;
};

const LAYERS: {
  id: SocietyLayer;
  label: string;
  hint: string;
  w1?: true;
  w2a?: true;
  w4?: 'money' | 'fiscal' | 'brainCost';
}[] = [
  {
    id: 'life',
    label: '人流与活动',
    hint: '地点、人流热度、每位居民的位置与身体阶段',
  },
  { id: 'flows', label: '五部门资金流', hint: '家庭 · 企业 · 国库 · 银行 · 外部，货币当局单列' },
  { id: 'brains', label: '大脑唤醒与请求', hint: '运维元数据：唤醒原因、请求、居民类别' },
  {
    id: 'industry',
    label: '产业链与口岸',
    hint: '两条链的本地流向、口岸进出、按商品的进口份额与转移入账',
    w1: true,
  },
  {
    id: 'enterprises',
    label: '企业损益',
    hint: '点开企业查看损益收支、存货、常备单停下原因与在职雇员',
    w1: true,
  },
  {
    id: 'districts',
    label: '街区与人流',
    hint: '到场人次与第三空间标记，并列出有机成熟度与六源五指标',
    w2a: true,
  },
  {
    id: 'builtStock',
    label: '建成存量',
    hint: '建筑用途、面积、折旧条件与翻修 / 加层 / 改用途历史',
    w2a: true,
  },
  {
    id: 'population',
    label: '人口金字塔',
    hint: '阶段人数与出生、门槛激活、退休、继承托管流量',
    w2a: true,
  },
  {
    id: 'utilities',
    label: '公用网负荷',
    hint: '装表与包月接入、用量、账单与配给次数',
    w2a: true,
  },
  {
    id: 'environment',
    label: '环境场与垃圾',
    hint: '地点级污染 / 噪声 / 垃圾堆积读数与收运，不合成评分',
    w2a: true,
  },
  {
    id: 'visitors',
    label: '过客流动',
    hint: '在镇非居民的到访、镇内消费与离镇余款',
    w2a: true,
  },
  {
    id: 'money',
    label: '货币与银行',
    hint: 'M0 · C · M1 · M2 与乘数；各行准备金率、资本充足率、窗口余额、受保存款',
    w4: 'money',
  },
  {
    id: 'fiscal',
    label: '财政',
    hint: '月度税收分税基、滚动收入、欠税与区预算',
    w4: 'fiscal',
  },
  {
    id: 'brainCost',
    label: '大脑成本',
    hint: '运维账：每档醒来次数、token、升降档与保证升档',
    w4: 'brainCost',
  },
];

export function SocietyScreen({ snapshot, actions }: SocietyScreenProps) {
  const document = snapshot.document;
  const frames = snapshot.frames;
  const cursor = cursorAt(frames, snapshot.cursorAt);
  const frame = cursor ? (frames[cursor.index] ?? null) : null;
  const nodes = document
    ? buildPlaceNodes(document.places, frame ? frame.people.map((person) => person.locationId) : [])
    : [];
  const traffic = document ? footTraffic(document.places, snapshot.cursorAt) : new Map();
  const placeLabels = new Map(nodes.map((node) => [node.locationId, node.label]));
  const residents = document ? residentList(document, frame ?? undefined, placeLabels) : [];
  const selectedView =
    document && snapshot.selectedResidentId
      ? buildResidentView(document, snapshot.selectedResidentId, frame ?? undefined, placeLabels)
      : null;
  const overview = document?.overview;
  const availableLayers = LAYERS.filter(
    (entry) =>
      (entry.w1 !== true || document?.w1 !== undefined) &&
      (entry.w2a !== true || document?.w2a !== undefined) &&
      (entry.w4 === undefined || document?.w4?.[entry.w4] !== undefined),
  );
  const layer = LAYERS.find((entry) => entry.id === snapshot.layer) ?? LAYERS[0]!;
  const simLabel = simClock(snapshot.cursorAt);
  return (
    <div className="soc-app">
      <header className="soc-header">
        <a className="soc-brand" href="/" aria-label="返回城镇视图">
          <span className="soc-brand-mark" aria-hidden="true">
            <svg viewBox="0 0 32 32" role="presentation">
              <circle cx="16" cy="16" r="11" />
              <circle cx="16" cy="16" r="4" />
              <path d="M16 1v6M16 25v6M1 16h6M25 16h6" />
            </svg>
          </span>
          <span>
            <strong>社会显微镜</strong>
            <small>SOCIETY OBSERVATORY · 只读</small>
          </span>
        </a>
        <SourceBar snapshot={snapshot} actions={actions} />
        <div className="soc-header-tools">
          <a href="?view=town">三维小镇</a>
          <Badge tone="info">society-observation-v1</Badge>
          <button
            type="button"
            className="soc-icon-button"
            aria-label={`切换到${snapshot.theme === 'light' ? '深色' : '浅色'}主题`}
            onClick={() => actions.toggleTheme()}
          >
            {snapshot.theme === 'light' ? '◐' : '◑'}
          </button>
        </div>
      </header>

      {document && overview ? (
        <>
          <div className="soc-overview" aria-label="镇概览">
            <OverviewStat
              label="居民 / 过客"
              value={`${formatNumber(overview.population.residents)} / ${formatNumber(overview.population.visitors)}`}
              hint="常住 / 过客分列"
            />
            <OverviewStat
              label="流通货币"
              value={formatAmount(overview.moneySupply, overview.currency)}
              hint={document.moneyFlow.conservation.reconciled ? '对账通过' : '对账未通过'}
              tone={document.moneyFlow.conservation.reconciled ? 'ok' : 'warn'}
            />
            <OverviewStat
              label="成交"
              value={`${formatNumber(overview.trades.total)} 笔`}
              hint={`镇内 ${formatNumber(overview.trades.insideTown)} 笔`}
            />
            <OverviewStat
              label="发言"
              value={`${formatNumber(overview.speech.inPerson + overview.speech.directMessages)} 条`}
              hint={`当面 ${formatNumber(overview.speech.inPerson)} · 私信 ${formatNumber(overview.speech.directMessages)}`}
            />
            <OverviewStat
              label="企业"
              value={`${formatNumber(overview.enterprises.open)} 营业`}
              hint={`成立 ${formatNumber(overview.enterprises.founded)} · 关闭 ${formatNumber(overview.enterprises.closed)}`}
            />
            <OverviewStat
              label="仿真时钟"
              value={simLabel.label}
              hint={`提交 #${cursor?.commit ?? '—'} · 种子 ${document.meta.seed}`}
            />
          </div>

          <main className="soc-body">
            <section className="soc-stage-panel" aria-label="图层">
              <div className="soc-stage-head">
                <div className="soc-tabs" role="tablist" aria-label="图层切换">
                  {availableLayers.map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      role="tab"
                      aria-selected={snapshot.layer === entry.id}
                      className={snapshot.layer === entry.id ? 'active' : ''}
                      onClick={() => actions.setLayer(entry.id)}
                    >
                      {entry.label}
                    </button>
                  ))}
                </div>
                <p className="soc-stage-hint">
                  {layer.hint}
                  <span>·</span>
                  {snapshot.mode === 'live'
                    ? '实时轮询'
                    : snapshot.mode === 'replay'
                      ? '按提交序回放'
                      : '离线夹具'}
                </p>
              </div>
              <ResidentIndex
                residents={residents}
                selectedResidentId={snapshot.selectedResidentId}
                onSelect={(residentId) => actions.selectResident(residentId)}
              />
              <div className="soc-stage-content" role="tabpanel" aria-label={layer.label}>
                {snapshot.layer === 'life' ? (
                  <LivingMap
                    places={document.places}
                    frame={frame}
                    nodes={nodes}
                    traffic={traffic}
                    at={snapshot.cursorAt}
                    selectedResidentId={snapshot.selectedResidentId}
                    onSelectResident={(residentId) => actions.selectResident(residentId)}
                  />
                ) : null}
                {snapshot.layer === 'flows' ? <FlowDiagram matrix={document.moneyFlow} /> : null}
                {snapshot.layer === 'brains' ? (
                  <BrainLayer brains={document.brains} meta={document.meta} />
                ) : null}
                {snapshot.layer === 'industry' ? (
                  document.w1 ? (
                    <IndustryLayer layer={document.w1} currency={document.moneyFlow.currency} />
                  ) : (
                    <EmptyNote>此镇没有 W1 观察数据，产业链面板已隐藏。</EmptyNote>
                  )
                ) : null}
                {snapshot.layer === 'enterprises' ? (
                  document.w1 ? (
                    <EnterpriseLayer
                      layer={document.w1}
                      currency={document.moneyFlow.currency}
                      selectedEnterpriseId={snapshot.selectedEnterpriseId}
                      onSelectEnterprise={(enterpriseId) => actions.selectEnterprise(enterpriseId)}
                    />
                  ) : (
                    <EmptyNote>此镇没有 W1 观察数据，企业损益面板已隐藏。</EmptyNote>
                  )
                ) : null}
                {snapshot.layer === 'districts' ||
                snapshot.layer === 'builtStock' ||
                snapshot.layer === 'population' ||
                snapshot.layer === 'utilities' ||
                snapshot.layer === 'environment' ||
                snapshot.layer === 'visitors' ? (
                  document.w2a ? (
                    <W2aLayer
                      layer={snapshot.layer}
                      w2a={document.w2a}
                      currency={document.moneyFlow.currency}
                    />
                  ) : (
                    <EmptyNote>此镇没有 W2a 观察数据，该面板已隐藏。</EmptyNote>
                  )
                ) : null}
                {snapshot.layer === 'money' ||
                snapshot.layer === 'fiscal' ||
                snapshot.layer === 'brainCost' ? (
                  document.w4 ? (
                    <W4Layer layer={snapshot.layer} w4={document.w4} />
                  ) : (
                    <EmptyNote>此镇没有 W4 观察数据，该面板已隐藏。</EmptyNote>
                  )
                ) : null}
              </div>
              <footer className="soc-stage-foot">
                <span>
                  关键帧 {cursor ? cursor.index + 1 : 0}/{frames.length} · 提交 #
                  {cursor?.commit ?? '—'} · 仿真 {simLabel.label}
                </span>
                <span>
                  {document.meta.evidence === 'scripted-fixture'
                    ? '脚本夹具 · 不作为真实运行证据'
                    : document.meta.evidence === 'scripted-town'
                      ? '脚本镇 · 非模型运行'
                      : document.meta.evidence === 'live-town'
                        ? '真实运行'
                        : '回放'}
                </span>
              </footer>
            </section>

            <div
              className="soc-drawer-backdrop"
              data-open={snapshot.drawerOpen}
              role="presentation"
              onClick={() => actions.setDrawer(false)}
            />
            <div className="soc-rail" data-open={snapshot.drawerOpen}>
              <button
                type="button"
                className="soc-drawer-handle"
                aria-expanded={snapshot.drawerOpen}
                onClick={() => actions.setDrawer(!snapshot.drawerOpen)}
              >
                <span />
                {snapshot.drawerOpen ? '收起居民详情' : '展开居民详情'}
              </button>
              <ResidentPanel
                view={selectedView}
                selectedResidentId={snapshot.selectedResidentId}
                onClose={() => actions.selectResident(null)}
              />
            </div>
          </main>

          <Timeline
            frames={frames}
            cursor={cursor}
            cursorAt={snapshot.cursorAt}
            playing={snapshot.playing}
            speed={snapshot.speed}
            loop={snapshot.loop}
            mode={snapshot.mode}
            actions={actions}
          />
        </>
      ) : (
        <Splash snapshot={snapshot} actions={actions} />
      )}

      {snapshot.errors.length > 0 ? (
        <div className="soc-errors" role="alert">
          <strong>读取失败</strong>
          <ul>
            {snapshot.errors.map((error, index) => (
              <li key={`${error.kind}:${index}`}>
                <code>{error.kind}</code> {error.message}
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => void actions.refresh()}>
            重试
          </button>
        </div>
      ) : null}
      {snapshot.notices.length > 0 && document ? (
        <ul className="soc-notices">
          {snapshot.notices.map((notice, index) => (
            <li key={index}>{notice}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function OverviewStat({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint: string;
  tone?: 'ok' | 'warn';
}) {
  return (
    <div className={`soc-stat${tone ? ` soc-stat-${tone}` : ''}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{hint}</small>
    </div>
  );
}

function Splash({ snapshot, actions }: SocietyScreenProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const readFile = (file: File | undefined) => {
    if (!file) return;
    void file.text().then((text) => actions.loadFixtureText(text, file.name));
  };
  return (
    <main className="soc-splash">
      <div className="soc-splash-card">
        <SectionTitle
          eyebrow="OFFLINE PREVIEW"
          title={
            snapshot.status === 'error'
              ? '观察文档没有加载'
              : snapshot.loading
                ? '正在读取观察文档'
                : '用一份 society-observation-v1 开始'
          }
          note="活地图、资金流、大脑图层与居民卡片都只读同一份观察文档；不连接镇子也能离线预览。"
          aside={
            <Badge tone={snapshot.status === 'error' ? 'error' : 'info'}>
              {snapshot.status === 'error' ? 'error' : snapshot.loading ? 'loading' : 'idle'}
            </Badge>
          }
        />
        <div
          className="soc-drop"
          role="region"
          aria-label="拖入或选择观察文档"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            readFile(event.dataTransfer.files?.[0]);
          }}
        >
          <p>把 JSON 拖到这里，或</p>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            aria-label="选择 society-observation-v1 JSON"
            onChange={(event) => {
              readFile(event.currentTarget.files?.[0]);
              event.currentTarget.value = '';
            }}
          />
          <button type="button" onClick={() => fileRef.current?.click()}>
            选择 society-observation-v1 JSON
          </button>
          <small>
            默认夹具：<code>apps/web/test/fixtures/society-observation-v1.json</code>
          </small>
        </div>
        <div className="soc-splash-modes">
          <div>
            <h4>实时</h4>
            <p>
              轮询 <code>GET /observer/v1/observation?mode=live</code>，带 observer bearer
              token；只读。
            </p>
          </div>
          <div>
            <h4>回放</h4>
            <p>
              同一路由的 <code>?mode=replay</code> 返回按提交序排列的关键帧，时间轴在本地拖动。
            </p>
          </div>
          <div>
            <h4>离线</h4>
            <p>
              直接读取一份 JSON 夹具；也可用 <code>?fixture=/same-origin/path.json</code> 打开。
            </p>
          </div>
        </div>
        {snapshot.notices.length > 0 ? (
          <ul className="soc-splash-notices">
            {snapshot.notices.map((notice, index) => (
              <li key={index}>{notice}</li>
            ))}
          </ul>
        ) : null}
        {snapshot.status === 'error' ? (
          <EmptyNote>检查右上角的来源模式、观察者凭据或同源地址后重试。</EmptyNote>
        ) : null}
      </div>
    </main>
  );
}
