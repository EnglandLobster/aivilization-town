/**
 * W4 metropolitan panels (RFC W4 §5): money, fiscal and brain cost.
 *
 * Three sources, three panels, never one table: money and fiscal read committed facts; brain cost
 * reads operations metadata (the `brain-ledger-v2` operator ledger). A figure the document does not
 * carry is shown as "—", never as 0; a panel the town did not record is hidden by the screen, and
 * an empty one says so instead of drawing zeros.
 */
import type { SocietyW4Layer } from '@aivilization/observability';
import { formatNumber } from '../logic/format';
import { Badge, EmptyNote, KeyValue, SectionTitle } from './Bits';

type W4LayerId = 'money' | 'fiscal' | 'brainCost';

const dash = (value: number | null | undefined, digits = 2): string =>
  value === null || value === undefined ? '—' : formatNumber(value, digits);
/** Money: the facts are whole cents (`money-cents-v1`); this is the display boundary (元). */
const yuan = (cents: number | null | undefined): string =>
  cents === null || cents === undefined ? '—' : formatNumber(cents / 100, 2);
const percent = (value: number | null | undefined): string =>
  value === null || value === undefined ? '—' : `${formatNumber(value * 100, 2)}%`;

export function W4Layer({ layer, w4 }: { layer: W4LayerId; w4: SocietyW4Layer }) {
  if (layer === 'money') {
    const money = w4.money;
    if (money === undefined) return <EmptyNote>此镇没有银行机制，货币面板已隐藏。</EmptyNote>;
    return (
      <div className="soc-w4 soc-w4-money">
        <SectionTitle
          eyebrow="TWO-TIER MONEY"
          title="货币：M0 · C · M1 · M2"
          note="M0 是全部流通账户（含银行金库）；存款是银行负债，不是货币账户。存款与比率只来自银行按月滞后发布的资产负债摘要。"
          aside={<Badge tone="info">世界事实</Badge>}
        />
        <div className="soc-w4-grid">
          <KeyValue label={`M0（${money.currency}）`}>{yuan(money.m0)}</KeyValue>
          <KeyValue label="银行准备金">{yuan(money.reserves)}</KeyValue>
          <KeyValue label="C = M0 − 准备金">{yuan(money.currencyInCirculation)}</KeyValue>
          <KeyValue label="M1">{yuan(money.m1)}</KeyValue>
          <KeyValue label="M2">{yuan(money.m2)}</KeyValue>
          <KeyValue label="乘数 M2/M0">{dash(money.multiplier, 3)}</KeyValue>
        </div>
        {money.banks.length === 0 ? (
          <EmptyNote>还没有任何银行发布资产负债摘要：M1、M2 与各行比率暂无数据。</EmptyNote>
        ) : (
          <table className="soc-w4-table">
            <thead>
              <tr>
                <th>银行</th>
                <th>摘要期</th>
                <th>准备金率</th>
                <th>资本充足率</th>
                <th>窗口余额</th>
                <th>受保存款</th>
              </tr>
            </thead>
            <tbody>
              {money.banks.map((bank) => (
                <tr key={bank.bankId}>
                  <td>{bank.bankId}</td>
                  <td>{bank.sheetPeriod ?? '—'}</td>
                  <td>{percent(bank.reserveRatio)}</td>
                  <td>{percent(bank.capitalRatio)}</td>
                  <td>{yuan(bank.windowBalance)}</td>
                  <td>{yuan(bank.insuredDeposits)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    );
  }
  if (layer === 'fiscal') {
    const fiscal = w4.fiscal;
    if (fiscal === undefined) return <EmptyNote>此镇没有真实税收机制，财政面板已隐藏。</EmptyNote>;
    return (
      <div className="soc-w4 soc-w4-fiscal">
        <SectionTitle
          eyebrow="FISCAL"
          title="财政：月度税收、滚动收入、欠税、区预算"
          note="只计已提交的税款与拨付；代码不估值，未覆盖的税基不显示。"
          aside={<Badge tone="info">世界事实</Badge>}
        />
        <div className="soc-w4-grid">
          <KeyValue label={`滚动 12 个月收入（${fiscal.currency}）`}>
            {yuan(fiscal.trailingRevenue)}
          </KeyValue>
          <KeyValue label="欠税笔数">{formatNumber(fiscal.arrears.count)}</KeyValue>
          <KeyValue label="欠税金额">{yuan(fiscal.arrears.amount)}</KeyValue>
        </div>
        {fiscal.months.length === 0 ? (
          <EmptyNote>还没有已缴纳的税款记录。</EmptyNote>
        ) : (
          <table className="soc-w4-table">
            <thead>
              <tr>
                <th>月份</th>
                <th>合计</th>
                <th>分税基</th>
              </tr>
            </thead>
            <tbody>
              {fiscal.months.map((month) => (
                <tr key={month.period}>
                  <td>{month.period}</td>
                  <td>{yuan(month.total)}</td>
                  <td>
                    {month.byBase.map((base) => `${base.base} ${yuan(base.amount)}`).join(' · ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {fiscal.districtBudgets.length === 0 ? null : (
          <ul className="soc-w4-list">
            {fiscal.districtBudgets.map((budget) => (
              <li key={budget.districtId}>
                <span>{budget.districtId}</span>
                <strong>{yuan(budget.amount)}</strong>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }
  const brain = w4.brainCost;
  if (brain === undefined) return <EmptyNote>此镇没有开启异构大脑，大脑成本面板已隐藏。</EmptyNote>;
  const wakes = brain.byTier.reduce((sum, row) => sum + row.wakes, 0);
  return (
    <div className="soc-w4 soc-w4-brain">
      <SectionTitle
        eyebrow="OPERATIONS METADATA"
        title="大脑成本：按档位"
        note="来自运维账 brain-ledger-v2，不是世界事实；档位只管何时醒、用哪个模型，居民看不到档位。"
        aside={
          <Badge tone={brain.routingIds.length > 1 ? 'warn' : 'ok'}>
            {brain.routingIds.length === 0
              ? '无模型路由记录'
              : brain.routingIds.length > 1
                ? `${brain.routingIds.length} 种运行配置：分开报告`
                : '单一运行配置'}
          </Badge>
        }
      />
      <table className="soc-w4-table">
        <thead>
          <tr>
            <th>档位</th>
            <th>居民</th>
            <th>醒来次数</th>
            <th>提示 token</th>
            <th>补全 token</th>
          </tr>
        </thead>
        <tbody>
          {brain.byTier.map((row) => (
            <tr key={row.tier}>
              <td>{row.tier}</td>
              <td>{formatNumber(row.residents)}</td>
              <td>{wakes === 0 ? '—' : formatNumber(row.wakes)}</td>
              <td>{wakes === 0 ? '—' : formatNumber(row.promptTokens)}</td>
              <td>{wakes === 0 ? '—' : formatNumber(row.completionTokens)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="soc-w4-grid">
        <KeyValue label="升档">{formatNumber(brain.upgrades)}</KeyValue>
        <KeyValue label="降档">{formatNumber(brain.downgrades)}</KeyValue>
        <KeyValue label="保证升档唤醒">{formatNumber(brain.promotions)}</KeyValue>
        <KeyValue label="显著事件">{formatNumber(brain.significantEvents)}</KeyValue>
        <KeyValue label="账本扫描至提交">#{formatNumber(brain.scannedThrough)}</KeyValue>
      </div>
      {wakes === 0 ? (
        <EmptyNote>
          没有经模型路由的唤醒记录（脚本驱动或未传 --brain-tiers）：醒来次数与 token 显示为 —。
        </EmptyNote>
      ) : null}
    </div>
  );
}
