/**
 * The resident card: one day, as recorded.
 *
 * Three visual languages are kept apart on purpose: a system fact is neutral and carries its
 * `factId`; a body stage is derived from replay keyframes and marked approximate; the resident's own
 * words sit in a quotation block tagged 「居民原话」 with the fact they belong to. The card never
 * paraphrases speech into a fact row and never turns mood labels into a verdict.
 */
import type { ResidentView } from '../logic/card';
import {
  formatAmount,
  formatDuration,
  formatNumber,
  formatPercent,
  simClock,
} from '../logic/format';
import { Badge, EmptyNote, KeyValue, Meter, SectionTitle } from './Bits';

export type ResidentPanelProps = {
  readonly view: ResidentView | null;
  readonly selectedResidentId: string | null;
  readonly onClose: () => void;
};

const CATEGORY_LABELS: Record<string, string> = { resident: '常住居民', visitor: '过客' };

export function ResidentPanel({ view, selectedResidentId, onClose }: ResidentPanelProps) {
  if (!view) {
    return (
      <aside className="soc-rail-card soc-rail-empty" aria-label="居民详情">
        <SectionTitle
          eyebrow="RESIDENT CARD"
          title="点开一位居民"
          note="从地图上的圆点、上方居民条或时间轴选择；卡片只显示已提交事实。"
        />
        <ul className="soc-rail-hints">
          <li>一天时间轴：系统事实与身体阶段分列。</li>
          <li>生理与心情：记录缺失时显示“未记录”，不显示 0。</li>
          <li>账目、关系与原话：原话逐字引用并标注事实编号。</li>
        </ul>
        {selectedResidentId ? (
          <EmptyNote>已选择的居民不在当前关键帧，也没有当天卡片。</EmptyNote>
        ) : null}
      </aside>
    );
  }
  return (
    <aside className="soc-rail-card" aria-label="居民详情">
      <header className="soc-resident-head">
        <span className={`soc-avatar soc-person-tone-${view.tone}`}>{view.initial}</span>
        <div>
          <h2>{view.name}</h2>
          <p>
            <code>{view.residentId}</code> · {CATEGORY_LABELS[view.category] ?? view.category}
          </p>
        </div>
        <button type="button" className="soc-close" aria-label="关闭居民详情" onClick={onClose}>
          ×
        </button>
      </header>
      <div className={`soc-resident-now${view.present ? '' : ' soc-resident-absent'}`}>
        <div>
          <span className="soc-eyebrow">NOW · 关键帧</span>
          <strong>{view.stageLabel}</strong>
          <p>
            {view.present
              ? `${view.placeLabel} · 自 ${view.stageSinceLabel}`
              : '当前关键帧没有他的位置'}
          </p>
        </div>
        <Badge tone={view.present ? 'ok' : 'warn'}>{view.present ? '在图中' : '不在关键帧'}</Badge>
      </div>

      <section className="soc-section">
        <SectionTitle
          eyebrow="BODY FACTS"
          title="生理与心情"
          note="只显示文档记录的数值；未记录时明确写出，不补 0。"
        />
        {view.physiology.length === 0 ? (
          <EmptyNote>该镇/该帧未记录生理或心情事实。</EmptyNote>
        ) : (
          <div className="soc-meters">
            {view.physiology.map((fact) => (
              <Meter
                key={fact.key}
                label={fact.label}
                value={fact.value}
                max={fact.max}
                display={
                  fact.max === 1
                    ? formatPercent(fact.value)
                    : formatNumber(fact.value, Number.isInteger(fact.value) ? 0 : 1)
                }
                tone={
                  fact.key === 'stress'
                    ? fact.value > 0.6
                      ? 'warn'
                      : 'neutral'
                    : fact.value <= 0.2
                      ? 'warn'
                      : 'good'
                }
              />
            ))}
          </div>
        )}
      </section>

      <section className="soc-section">
        <SectionTitle
          eyebrow="ONE DAY"
          title="他的一天"
          note={`窗口 ${view.windowLabel} · 阶段由关键帧推定。`}
        />
        {view.timeline.length === 0 ? (
          <EmptyNote>没有可显示的事实或阶段。</EmptyNote>
        ) : (
          <ol className="soc-day">
            {view.timeline.map((row) => (
              <li key={row.key} className={`soc-day-row soc-day-${row.lane} soc-tone-${row.tone}`}>
                <span className="soc-day-time">{simClock(row.at).short}</span>
                <span className="soc-day-marker" aria-hidden="true" />
                <div>
                  <strong>{row.label}</strong>
                  {row.rawLabel && row.lane === 'fact' ? (
                    <code className="soc-day-raw">{row.rawLabel}</code>
                  ) : null}
                  <p>
                    {row.lane === 'activity' ? (
                      <span className="soc-day-lane">身体阶段 · 推定</span>
                    ) : (
                      <span className="soc-day-lane">系统事实</span>
                    )}
                    {row.until !== undefined ? ` · ${formatDuration(row.until - row.at)}` : ''}
                    {row.locationId ? ` · ${row.locationId}` : ''}
                    {row.factId ? (
                      <>
                        {' · '}
                        <code>{row.factId}</code>
                      </>
                    ) : null}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="soc-section">
        <SectionTitle eyebrow="LEDGER" title="个人账目" note="窗口内支出/收入，正负号按方向。" />
        {view.ledger.count === 0 ? (
          <EmptyNote>该窗口没有记账行。</EmptyNote>
        ) : (
          <>
            <div className="soc-ledger-summary">
              <KeyValue label="收入">
                {formatAmount(view.ledger.inflow, view.ledger.currency)}
              </KeyValue>
              <KeyValue label="支出">
                {formatAmount(view.ledger.outflow, view.ledger.currency)}
              </KeyValue>
              <KeyValue label="净额">
                <span className={view.ledger.net < 0 ? 'soc-negative' : 'soc-positive'}>
                  {view.ledger.net >= 0 ? '+' : ''}
                  {formatAmount(view.ledger.net, view.ledger.currency)}
                </span>
              </KeyValue>
              <KeyValue label="行数">{formatNumber(view.ledger.count)}</KeyValue>
            </div>
            <ul className="soc-ledger">
              {view.ledger.rows.map((row) => (
                <li key={row.key}>
                  <span className={`soc-ledger-dir soc-ledger-${row.direction}`}>
                    {row.direction === 'in' ? '＋' : '−'}
                  </span>
                  <div>
                    <strong>{row.amountLabel}</strong>
                    <p>
                      {row.description} · {row.counterparty}
                      {row.factId ? (
                        <>
                          {' · '}
                          <code>{row.factId}</code>
                        </>
                      ) : null}
                    </p>
                  </div>
                  <time>{simClock(row.at).short}</time>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="soc-section">
        <SectionTitle
          eyebrow="RELATIONSHIPS"
          title="家庭 · 雇佣 · 人际"
          note="按已提交事实聚合。"
        />
        {view.relationships.length === 0 ? (
          <EmptyNote>该窗口没有家庭、雇佣或人际事实。</EmptyNote>
        ) : (
          <ul className="soc-relations">
            {view.relationships.map((relationship) => (
              <li key={relationship.key}>
                <span className={`soc-relation-kind soc-relation-${relationship.kind}`}>
                  {relationship.label}
                </span>
                <strong>{relationship.otherName}</strong>
                <span className="soc-relation-count">{formatNumber(relationship.count)} 次</span>
                <details>
                  <summary>事实</summary>
                  <p>{relationship.factIds.join(' · ') || '未附带事实编号'}</p>
                </details>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="soc-section soc-section-quotes">
        <SectionTitle
          eyebrow="RESIDENT ORIGINAL WORDS"
          title="居民原话"
          note="逐字引用，不转述、不改写；与系统事实分列。"
          aside={<Badge tone="accent">{view.quotes.length} 条</Badge>}
        />
        {view.quotes.length === 0 ? (
          <EmptyNote>该窗口没有居民原话记录。</EmptyNote>
        ) : (
          <ol className="soc-quotes">
            {view.quotes.map((quote) => (
              <li key={quote.key} className="soc-quote">
                <div className="soc-quote-head">
                  <span className="soc-quote-badge">{quote.badge}</span>
                  <span>{quote.channel}</span>
                  <time>{quote.atLabel}</time>
                  <code>fact:{quote.factId}</code>
                </div>
                <blockquote>{quote.text}</blockquote>
                <p className="soc-quote-author">—— {quote.authorName}</p>
              </li>
            ))}
          </ol>
        )}
      </section>
      <p className="soc-rail-foot">
        卡片只读：位置与阶段来自已提交关键帧，账目与关系来自中立事实；没有估算，也没有排名。
      </p>
    </aside>
  );
}
