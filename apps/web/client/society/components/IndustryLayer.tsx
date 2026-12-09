/**
 * W1 industry-chain layer: where each good moved inside the town, and what crossed the port.
 *
 * The panel groups the recorded flows by the chain the document names (a chain is data from the
 * definition; no good or industry is hardcoded here). Import share is the one derived number and
 * its two inputs are printed beside it. Everything else is a recorded quantity.
 */
import type { SocietyW1 } from '../model';
import {
  buildIndustryView,
  TRANSFER_LABELS,
  type ChainView,
  type ImportShareRow,
} from '../logic/w1';
import { formatAmount, formatNumber, formatPercent } from '../logic/format';
import { Badge, EmptyNote, SectionTitle } from './Bits';

export type IndustryLayerProps = {
  readonly layer: SocietyW1;
  readonly currency: string;
};

function ChainCard({ chain }: { chain: ChainView }) {
  return (
    <article className="soc-chain">
      <header>
        <div>
          <span className="soc-eyebrow">CHAIN</span>
          <h4>{chain.label}</h4>
        </div>
        <Badge tone="accent">{formatNumber(chain.quantity)} 单位</Badge>
      </header>
      <ol className="soc-chain-stages">
        {chain.stages.map((stage, index) => (
          <li key={stage.commodity} className="soc-chain-stage">
            <div className="soc-chain-stage-head">
              <span className="soc-chain-step">{index + 1}</span>
              <strong>{stage.commodity}</strong>
              <small>{formatNumber(stage.quantity)} 单位</small>
            </div>
            {stage.flows.length === 0 ? (
              <p className="soc-muted">本窗口没有这一步的本地成交。</p>
            ) : (
              <ul className="soc-chain-flows">
                {stage.flows.map((flow, flowIndex) => (
                  <li key={`${flow.from}-${flow.to}-${flowIndex}`}>
                    <span>{flow.from}</span>
                    <span className="soc-chain-arrow" aria-hidden="true">
                      →
                    </span>
                    <span>{flow.to}</span>
                    <strong>{formatNumber(flow.quantity)}</strong>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
    </article>
  );
}

function ImportRow({ row }: { row: ImportShareRow }) {
  return (
    <tr>
      <th scope="row">{row.commodity}</th>
      <td>{row.first === undefined ? '—' : formatPercent(row.first.importShare, 1)}</td>
      <td>{row.latest === undefined ? '—' : formatPercent(row.latest.importShare, 1)}</td>
      <td>
        <Badge
          tone={row.trend === 'falling' ? 'ok' : row.trend === 'rising' ? 'warn' : 'neutral'}
          title={`首窗口 ${formatPercent(row.first?.importShare ?? null, 1)} → 末窗口 ${formatPercent(row.latest?.importShare ?? null, 1)}`}
        >
          {row.trend === 'falling' ? '进口份额下降' : row.trend === 'rising' ? '上升' : '持平'}
        </Badge>
      </td>
      <td className="soc-num">
        {row.windows.map((window) => (
          <span key={window.period} className="soc-window-chip">
            {window.period} · {formatNumber(window.imported)}/
            {formatNumber(window.imported + window.domestic)}
          </span>
        ))}
      </td>
    </tr>
  );
}

export function IndustryLayer({ layer, currency }: IndustryLayerProps) {
  const view = buildIndustryView(layer);
  const hasAny =
    view.chains.length > 0 ||
    view.unchained.length > 0 ||
    view.external.length > 0 ||
    view.imports.length > 0 ||
    view.transfers.length > 0;
  if (!hasAny)
    return (
      <EmptyNote>这份观察文档没有产业链、口岸成交或转移入账记录；没有数据时不画零值。</EmptyNote>
    );
  return (
    <div className="soc-industry">
      <SectionTitle
        eyebrow="W1 INDUSTRY CHAINS"
        title="产业链货流"
        note="本地上下游成交与口岸进出一屏对照；箭头是记录的流向，不是模型推断。"
        aside={<Badge tone="info">{layer.chains.length} 条链</Badge>}
      />
      <div className="soc-chain-grid">
        {view.chains.map((chain) => (
          <ChainCard key={chain.id} chain={chain} />
        ))}
        {view.unchained.map((stage) => (
          <article className="soc-chain soc-chain-open" key={`open-${stage.commodity}`}>
            <header>
              <div>
                <span className="soc-eyebrow">UNNAMED CHAIN</span>
                <h4>{stage.commodity}</h4>
              </div>
              <Badge tone="neutral">{formatNumber(stage.quantity)} 单位</Badge>
            </header>
            <ul className="soc-chain-flows">
              {stage.flows.map((flow, index) => (
                <li key={`${flow.from}-${flow.to}-${index}`}>
                  <span>{flow.from}</span>
                  <span className="soc-chain-arrow" aria-hidden="true">
                    →
                  </span>
                  <span>{flow.to}</span>
                  <strong>{formatNumber(flow.quantity)}</strong>
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>

      <div className="soc-industry-split">
        <section className="soc-card" aria-label="口岸进出">
          <SectionTitle
            eyebrow="PORT"
            title="口岸进出"
            note="外部口岸的买卖单列；进口份额的分母同时列出本地产量。"
          />
          {view.external.length === 0 ? (
            <EmptyNote>本窗口没有口岸成交。</EmptyNote>
          ) : (
            <ul className="soc-external-flows">
              {view.external.map((flow) => (
                <li key={flow.key} className={`soc-external-${flow.direction}`}>
                  <Badge tone={flow.direction === 'import' ? 'warn' : 'ok'}>
                    {flow.direction === 'import' ? '进口' : '出口'}
                  </Badge>
                  <span>{flow.commodity}</span>
                  <small>
                    {flow.from} → {flow.to}
                  </small>
                  <strong>{formatNumber(flow.quantity)}</strong>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="soc-card" aria-label="对外收支">
          <SectionTitle
            eyebrow="TRANSFERS"
            title="转移支付与务工汇款"
            note="按定义日程入账的转移，不是模型编的收入。"
          />
          {view.transfers.length === 0 ? (
            <EmptyNote>本窗口没有转移入账。</EmptyNote>
          ) : (
            <ul className="soc-transfers">
              {view.transfers.map((row) => (
                <li key={row.transferKind}>
                  <div>
                    <strong>{TRANSFER_LABELS[row.transferKind]}</strong>
                    <small>{row.entries.length} 笔</small>
                  </div>
                  <dl>
                    {row.entries.map((entry) => (
                      <div key={`${entry.ruleId}:${entry.period}`}>
                        <dt>
                          {entry.period} · {entry.ruleId}
                        </dt>
                        <dd>{formatAmount(entry.amount, currency)}</dd>
                      </div>
                    ))}
                  </dl>
                  <footer>
                    合计 <strong>{formatAmount(row.total, currency)}</strong>
                  </footer>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="soc-card" aria-label="进口替代">
        <SectionTitle
          eyebrow="IMPORT SUBSTITUTION"
          title="按商品的进口份额"
          note="进口份额 = 进口量 ÷（进口量 + 本地工序产出量）；两个输入都在旁边。"
        />
        {view.imports.length === 0 ? (
          <EmptyNote>本窗口没有按商品记录的进口或本地生产。</EmptyNote>
        ) : (
          <div className="soc-table-scroll">
            <table className="soc-table">
              <caption>进口份额变化（{currency}）</caption>
              <thead>
                <tr>
                  <th scope="col">商品</th>
                  <th scope="col">首窗口</th>
                  <th scope="col">末窗口</th>
                  <th scope="col">趋势</th>
                  <th scope="col">逐窗口 进口/合计</th>
                </tr>
              </thead>
              <tbody>
                {view.imports.map((row) => (
                  <ImportRow key={row.commodity} row={row} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
