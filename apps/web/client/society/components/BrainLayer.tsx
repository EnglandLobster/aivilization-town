/**
 * Brain layer: wakes and requests, from operations metadata only.
 *
 * This branch never merges with world facts. A rate with no resident-days is shown as "no data",
 * not 0; a number the producer marked `extrapolated` is labelled as such; a scripted town with no
 * model call is labelled "scripted zero" instead of being dressed up as a measured social pattern.
 */
import type { SocietyBrains, SocietyMeta } from '../model';
import { formatNumber, formatRate, simClock } from '../logic/format';
import { Badge, EmptyNote, KeyValue, SectionTitle } from './Bits';

export type BrainLayerProps = {
  readonly brains: SocietyBrains;
  readonly meta: SocietyMeta;
};

const CATEGORY_LABELS: Record<string, string> = { resident: '常住', visitor: '过客' };
const EVIDENCE_LABELS: Record<string, string> = {
  'scripted-fixture': '脚本夹具',
  'scripted-town': '脚本镇',
  'live-town': '真实镇',
  replay: '回放',
};

export function BrainLayer({ brains, meta }: BrainLayerProps) {
  const scripted = meta.evidence === 'scripted-fixture' || meta.evidence === 'scripted-town';
  const zero = brains.wakes.total === 0 && brains.requests.total === 0;
  const maxReason = Math.max(1, ...brains.wakes.byReason.map((reason) => reason.count));
  const rateFor = (residentDays: number, wakes: number): string =>
    residentDays > 0 ? formatRate(wakes / residentDays) : '—';
  return (
    <div className="soc-brains">
      <SectionTitle
        eyebrow="OPERATIONS METADATA"
        title="大脑唤醒与请求"
        note="来自运维记录，不是世界事实；与地图、资金流永不合表。"
        aside={
          <div className="soc-brain-badges">
            <Badge tone="info">{EVIDENCE_LABELS[meta.evidence] ?? meta.evidence}</Badge>
            <Badge tone={brains.extrapolated ? 'warn' : 'ok'}>
              {brains.extrapolated ? '含外推' : '实测'}
            </Badge>
          </div>
        }
      />
      {scripted && zero ? (
        <div className="soc-scripted-zero">
          <strong>脚本零值</strong>
          <p>
            该文档由脚本生成，没有调用模型：本窗口实测 0 次唤醒、0 次请求。这不是社会沉默，
            也不是外推数字。
          </p>
        </div>
      ) : null}
      <div className="soc-brain-grid">
        <div className="soc-brain-card">
          <span className="soc-eyebrow">WAKE-UPS</span>
          <strong className="soc-big-number">{formatNumber(brains.wakes.total)}</strong>
          <p>次唤醒 · 每居民日 {formatRate(brains.wakes.perResidentDay)} 次</p>
          <div className="soc-brain-window">
            窗口 {simClock(brains.window.from).label} – {simClock(brains.window.to).short} ·{' '}
            {formatNumber(brains.residentDays, 2)} 居民日
          </div>
          {brains.wakes.byReason.length === 0 ? (
            <EmptyNote>没有按原因记录的唤醒。</EmptyNote>
          ) : (
            <ul className="soc-reason-list">
              {brains.wakes.byReason.map((reason) => (
                <li key={reason.reason}>
                  <span>{reason.reason}</span>
                  <progress max={maxReason} value={reason.count} aria-label={reason.reason} />
                  <strong>{formatNumber(reason.count)}</strong>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="soc-brain-card">
          <span className="soc-eyebrow">REQUESTS</span>
          <strong className="soc-big-number">{formatNumber(brains.requests.total)}</strong>
          <p>次请求 · 每居民日 {formatRate(brains.requests.perResidentDay)} 次</p>
          <dl className="soc-brain-facts">
            <KeyValue label="被拒请求">{formatNumber(brains.requests.rejected)}</KeyValue>
            <KeyValue label="拒绝原因种类">
              {formatNumber(brains.requests.rejectionReasons.length)}
            </KeyValue>
            {brains.tokens?.prompt !== undefined ? (
              <KeyValue label="Prompt tokens">{formatNumber(brains.tokens.prompt)}</KeyValue>
            ) : null}
            {brains.tokens?.completion !== undefined ? (
              <KeyValue label="Completion tokens">
                {formatNumber(brains.tokens.completion)}
              </KeyValue>
            ) : null}
          </dl>
          {brains.requests.rejectionReasons.length === 0 ? (
            <EmptyNote>没有按原因记录的拒绝。</EmptyNote>
          ) : (
            <ul className="soc-reason-list">
              {brains.requests.rejectionReasons.map((reason) => (
                <li key={reason.reason}>
                  <span>{reason.reason}</span>
                  <progress
                    max={Math.max(1, ...brains.requests.rejectionReasons.map((item) => item.count))}
                    value={reason.count}
                    aria-label={reason.reason}
                  />
                  <strong>{formatNumber(reason.count)}</strong>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <div className="soc-brain-categories">
        <table className="soc-table">
          <caption>居民类别维度</caption>
          <thead>
            <tr>
              <th scope="col">类别</th>
              <th scope="col">居民日</th>
              <th scope="col">唤醒</th>
              <th scope="col">请求</th>
              <th scope="col">唤醒 / 居民日</th>
            </tr>
          </thead>
          <tbody>
            {brains.byCategory.map((category) => (
              <tr key={category.category}>
                <th scope="row">{CATEGORY_LABELS[category.category] ?? category.category}</th>
                <td>{formatNumber(category.residentDays, 2)}</td>
                <td>{formatNumber(category.wakes)}</td>
                <td>{formatNumber(category.requests)}</td>
                <td>{rateFor(category.residentDays, category.wakes)}</td>
              </tr>
            ))}
            {brains.byCategory.length === 0 ? (
              <tr>
                <td colSpan={5}>没有类别记录。</td>
              </tr>
            ) : null}
          </tbody>
        </table>
        <div className="soc-brain-notes">
          <h4>怎么读这张图层</h4>
          <ul>
            <li>唤醒与请求来自运维记录；居民的位置、活动阶段与账目来自世界事实。</li>
            <li>没有居民日时速率显示 “—”，不把短窗口的空样本读成 0 或“死亡”。</li>
            <li>标记 “含外推” 的数字由脚本按每唤醒请求数推算，不与实测混写。</li>
            <li>过客维度保留；当前文档没有过客时，表格只出现常住行。</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
