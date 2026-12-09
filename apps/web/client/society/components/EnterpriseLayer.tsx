/**
 * W1 enterprise layer: one operating card per enterprise, read from the recorded PnL statement and
 * the projection's own enterprise record. The card never judges the business: it lists revenue,
 * each recorded cost, inventory, employees and standing orders (with the closed-set stop reason).
 * A statement that was not recorded says so; it is not shown as zeroes.
 */
import type { SocietyW1 } from '../model';
import {
  buildEnterpriseCards,
  ENTERPRISE_STATUS_LABELS,
  findEnterpriseCard,
  type EnterpriseCard,
} from '../logic/w1';
import { formatAmount, formatNumber, formatPercent } from '../logic/format';
import { Badge, EmptyNote, SectionTitle } from './Bits';

export type EnterpriseLayerProps = {
  readonly layer: SocietyW1;
  readonly currency: string;
  readonly selectedEnterpriseId: string | null;
  readonly onSelectEnterprise: (enterpriseId: string | null) => void;
};

function statusTone(status: EnterpriseCard['status']): 'ok' | 'warn' | 'error' | 'neutral' {
  if (status === 'active') return 'ok';
  if (status === 'insolvent') return 'warn';
  if (status === 'closed' || status === 'bankrupt') return 'error';
  return 'neutral';
}

function EnterpriseDetail({ card, currency }: { card: EnterpriseCard; currency: string }) {
  return (
    <article className="soc-enterprise-card" aria-label={`${card.displayName} 经营卡片`}>
      <header>
        <div>
          <span className="soc-eyebrow">OPERATING CARD</span>
          <h4>{card.displayName}</h4>
          <small>{card.enterpriseId}</small>
        </div>
        <Badge tone={statusTone(card.status)}>{ENTERPRISE_STATUS_LABELS[card.status]}</Badge>
      </header>

      <dl className="soc-pnl-summary">
        <div>
          <dt>营业收入</dt>
          <dd>{card.revenue === null ? '未记录' : formatAmount(card.revenue, currency)}</dd>
        </div>
        <div>
          <dt>成本合计</dt>
          <dd>{card.cost === null ? '未记录' : formatAmount(card.cost, currency)}</dd>
        </div>
        <div>
          <dt>净额</dt>
          <dd className={card.net !== null && card.net < 0 ? 'soc-negative' : 'soc-positive'}>
            {card.net === null ? '未记录' : formatAmount(card.net, currency)}
          </dd>
        </div>
        <div>
          <dt>净利率</dt>
          <dd>{card.margin === null ? '未记录' : formatPercent(card.margin, 1)}</dd>
        </div>
      </dl>

      {card.hasReport ? (
        <div className="soc-pnl-lines">
          <h5>损益收支</h5>
          <ul>
            {card.pnlLines.map((line) => (
              <li key={line.id}>
                <span>{line.label}</span>
                <strong>{formatAmount(line.amount, currency)}</strong>
              </li>
            ))}
          </ul>
          {card.inputCosts.length > 0 ? (
            <p className="soc-muted">
              原料明细：
              {card.inputCosts
                .map((line) => `${line.commodity} ${formatAmount(line.amount, currency)}`)
                .join(' · ')}
            </p>
          ) : null}
        </div>
      ) : (
        <EmptyNote>本窗口没有已提交的损益报表；卡片只显示记账事实，不替它推算利润。</EmptyNote>
      )}

      <div className="soc-enterprise-grid">
        <section>
          <h5>存货</h5>
          {card.inventory.length === 0 ? (
            <EmptyNote>没有记录的存货。</EmptyNote>
          ) : (
            <ul className="soc-inventory">
              {card.inventory.map((line) => (
                <li key={line.commodity}>
                  <span>{line.commodity}</span>
                  <strong>{formatNumber(line.quantity)}</strong>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section>
          <h5>在职雇员</h5>
          {card.employees.length === 0 ? (
            <EmptyNote>没有记录的雇员。</EmptyNote>
          ) : (
            <ul className="soc-employees">
              {card.employees.map((employee) => (
                <li key={employee}>{employee}</li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="soc-orders">
        <h5>常备单</h5>
        {card.orders.length === 0 ? (
          <EmptyNote>这家企业没有常备单。</EmptyNote>
        ) : (
          <ul>
            {card.orders.map((order) => (
              <li key={order.orderId} className={`soc-order-${order.status}`}>
                <Badge tone={order.status === 'executed' ? 'ok' : 'warn'}>
                  {order.status === 'executed' ? '执行' : '停下'}
                </Badge>
                <span>{order.orderId}</span>
                <small>
                  {order.role === 'buyer' ? '买' : '卖'} · {order.commodity ?? '未记录商品'}
                </small>
                {order.status === 'stopped' ? (
                  <strong className="soc-stop-reason">{order.stopReason ?? '原因未记录'}</strong>
                ) : order.lastExecution === undefined ? null : (
                  <strong>
                    {formatNumber(order.lastExecution.quantity)} ×{' '}
                    {formatAmount(order.lastExecution.unitPrice, currency)} ={' '}
                    {formatAmount(order.lastExecution.total, currency)}
                  </strong>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </article>
  );
}

export function EnterpriseLayer({
  layer,
  currency,
  selectedEnterpriseId,
  onSelectEnterprise,
}: EnterpriseLayerProps) {
  const cards = buildEnterpriseCards(layer);
  const selected = findEnterpriseCard(layer, selectedEnterpriseId) ?? cards[0];
  if (cards.length === 0)
    return <EmptyNote>这份观察文档没有企业记录；没有企业时不画空卡片。</EmptyNote>;
  return (
    <div className="soc-enterprises">
      <SectionTitle
        eyebrow="W1 ENTERPRISES"
        title="企业损益与经营"
        note="点开任意企业查看损益收支、存货、常备单运行或停下的原因与在职雇员。"
        aside={<Badge tone="info">{cards.length} 家</Badge>}
      />
      <div className="soc-enterprise-layout">
        <ul className="soc-enterprise-list" aria-label="企业列表">
          {cards.map((card) => (
            <li key={card.enterpriseId}>
              <button
                type="button"
                className={selected?.enterpriseId === card.enterpriseId ? 'active' : ''}
                onClick={() => onSelectEnterprise(card.enterpriseId)}
              >
                <span>{card.displayName}</span>
                <small>{card.enterpriseId}</small>
                <Badge tone={statusTone(card.status)}>
                  {ENTERPRISE_STATUS_LABELS[card.status]}
                </Badge>
                <strong className={card.net !== null && card.net < 0 ? 'soc-negative' : ''}>
                  {card.net === null ? '—' : formatAmount(card.net, currency)}
                </strong>
              </button>
            </li>
          ))}
        </ul>
        {selected === undefined ? null : <EnterpriseDetail card={selected} currency={currency} />}
      </div>
    </div>
  );
}
