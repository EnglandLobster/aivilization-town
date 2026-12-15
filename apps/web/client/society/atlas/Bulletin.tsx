import { ChartNoAxesCombined, X } from 'lucide-react';
import type { TownStatsBulletin as Issue } from '@aivilization/observability';
import { formatAmount, formatNumber } from '../logic/format';

const money = (c: number) => formatAmount(c, '元');
const percent = (bps: number) => formatNumber(bps / 100, 2) + '%';
const index = (value: number) => formatNumber(value, 1);
type Metric = {
  name: string;
  read: (b: Issue) => number | null;
  format: (value: number) => string;
  short?: (value: number) => string;
};
const metrics: Metric[] = [
  {
    name: '货币 M2',
    read: (b) => b.monetary.m2Cents,
    format: money,
    short: (c) => (Math.abs(c) >= 1e6 ? formatNumber(c / 1e6, 1) + '万' : money(c)),
  },
  { name: '物价 CPI', read: (b) => b.activity.cpiIndex, format: index },
  { name: '失业率', read: (b) => b.livelihood.unemploymentRateBps, format: percent },
  {
    name: '财富基尼',
    read: (b) => b.livelihood.giniBps,
    format: (v) => formatNumber(v / 10000, 4),
  },
  { name: '现金 M0', read: (b) => b.monetary.m0Cents, format: money },
  { name: '货币 M1', read: (b) => b.monetary.m1Cents, format: money },
  { name: '贷款余额', read: (b) => b.monetary.loanBalanceCents, format: money },
  { name: '新增贷款', read: (b) => b.monetary.newLoansCents, format: money },
  { name: '存款年利率', read: (b) => b.monetary.depositAnnualRateBps, format: percent },
  { name: '贷款年利率', read: (b) => b.monetary.loanAnnualRateBps, format: percent },
  { name: '生产 PPI', read: (b) => b.activity.ppiIndex, format: index },
  { name: '本地零售', read: (b) => b.activity.localRetailCents, format: money },
  { name: '人口', read: (b) => b.livelihood.population.total, format: (v) => v + ' 人' },
  { name: '财政收入', read: (b) => b.fiscal.revenueCents, format: money },
  { name: '财政支出', read: (b) => b.fiscal.spendingCents, format: money },
  { name: '财政余额', read: (b) => b.fiscal.balanceCents, format: money },
  { name: '贸易差额', read: (b) => b.external.tradeBalanceCents, format: money },
];
function Trend({ values }: { values: (number | null)[] }) {
  const recorded = values.filter((v) => v !== null);
  if (!recorded.length) return null;
  const min = Math.min(...recorded),
    range = Math.max(...recorded) - min;
  const x = (i: number) => (values.length === 1 ? 40 : 4 + (72 * i) / (values.length - 1));
  const y = (n: number) => (range ? 23 - (19 * (n - min)) / range : 14);
  return (
    <svg viewBox="0 0 80 28" aria-hidden="true">
      {values.map((v, i) => {
        if (v === null) return null;
        const prev = values[i - 1];
        return (
          <g key={i}>
            {prev != null && (
              <line
                x1={x(i - 1)}
                x2={x(i)}
                y1={y(prev)}
                y2={y(v)}
                stroke="currentColor"
                strokeWidth="2"
              />
            )}
            <circle
              cx={x(i)}
              cy={y(v)}
              r={i === values.length - 1 ? 3.4 : 2.3}
              fill="currentColor"
            />
          </g>
        );
      })}
    </svg>
  );
}
export function Bulletin({
  issues,
  open,
  toggle,
}: {
  issues: readonly Issue[];
  open: boolean;
  toggle: () => void;
}) {
  const b = issues.at(-1);
  if (!b) return null;
  const previous = issues.at(-2);
  return (
    <>
      <button
        className="at-ticker at-glass"
        aria-label="统计公报与走势"
        aria-expanded={open}
        onClick={toggle}
      >
        <span>
          <ChartNoAxesCombined />第 {b.period} 期
        </span>
        {metrics.slice(0, 4).map((m) => {
          const n = m.read(b),
            prev = previous ? m.read(previous) : null;
          return (
            <span key={m.name}>
              {m.name}
              {m.name === '失业率' ? ' · ' + b.livelihood.unemployedCount + '人' : ''}
              <b>
                {n === null ? '—' : (m.short ?? m.format)(n)}
                {n !== null && prev !== null && <i>{n > prev ? '↑' : n < prev ? '↓' : '→'}</i>}
              </b>
            </span>
          );
        })}
      </button>
      {open && (
        <aside className="at-panel at-bulletin" aria-label="统计公报">
          <header>
            <small className="at-kicker">
              <ChartNoAxesCombined />
              镇统计公报 · 第 {b.period} 期
            </small>
            <button aria-label="关闭公报" onClick={toggle}>
              <X />
            </button>
          </header>
          <h2>
            第 {b.fromDay}–{b.toDay} 天
          </h2>
          <p>
            劳动年龄 {b.livelihood.workingAgeCount} 人，失业 {b.livelihood.unemployedCount}{' '}
            人。基尼越高，成年居民的现金和存款差距越大。
          </p>
          <p>
            物价基准为 100，缺交易的期次留空。
            {issues.length === 1
              ? '仅发布一期，尚无环比。'
              : '折线从左至右按期排列，展开各项看原数。'}
          </p>
          {metrics.map((m) => {
            const values = issues.map(m.read);
            const n = values.at(-1);
            return (
              <details key={m.name}>
                <summary>
                  <span>
                    {m.name}
                    <b>{n == null ? '—' : m.format(n)}</b>
                  </span>
                  <Trend values={values} />
                </summary>
                {issues.map((issue, i) => {
                  const value = values[i];
                  return (
                    <p key={issue.period}>
                      第 {issue.period} 期 · 第 {issue.fromDay}–{issue.toDay} 天{' '}
                      {value == null ? '无交易' : m.format(value)}
                    </p>
                  );
                })}
              </details>
            );
          })}
        </aside>
      )}
    </>
  );
}
