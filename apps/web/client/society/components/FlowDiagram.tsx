/**
 * Five-sector money-flow layer.
 *
 * The diagram shows the recorded fold, not a computed one: five sectors (always all five, even at
 * zero), the monetary authority kept separate, and a named residual for domestic accounts the five
 * do not cover. Edge width is a visual scale of the recorded amount. The checks under the diagram
 * only assert what the document itself lets us assert.
 */
import type { SocietyMoneyMatrix } from '../model';
import {
  buildFlowDiagram,
  edgeLabelPoint,
  edgePath,
  edgeWidthClass,
  FLOW_NODE_POSITIONS,
  type FlowNode,
} from '../logic/flows';
import { compactAmount, formatAmount, formatNumber, simClock } from '../logic/format';
import { Badge, EmptyNote, SectionTitle } from './Bits';

export type FlowDiagramProps = {
  readonly matrix: SocietyMoneyMatrix;
};

function NodeBox({ node }: { node: FlowNode }) {
  const position = FLOW_NODE_POSITIONS[node.id];
  const special = node.id === 'monetary-authority' || node.id === 'residual';
  return (
    <g
      className={`soc-flow-node soc-flow-node-${node.tone}${special ? ' soc-flow-node-special' : ''}`}
      transform={`translate(${position.x} ${position.y})`}
    >
      <rect x="-76" y="-38" width="152" height="76" rx="18" />
      <text className="soc-flow-node-label" textAnchor="middle" y="-10">
        {node.label}
      </text>
      <text className="soc-flow-node-value" textAnchor="middle" y="14">
        {compactAmount(node.balance)}
      </text>
      <text className="soc-flow-node-english" textAnchor="middle" y="30">
        {node.id === 'monetary-authority'
          ? `净注入 ${compactAmount(node.net)}`
          : node.id === 'residual'
            ? '具名 · 不并入相邻部门'
            : `净 ${node.net >= 0 ? '+' : ''}${compactAmount(node.net)}`}
      </text>
    </g>
  );
}

export function FlowDiagram({ matrix }: FlowDiagramProps) {
  const diagram = buildFlowDiagram(matrix);
  const currency = matrix.currency;
  return (
    <div className="soc-flow">
      <div className="soc-flow-main">
        <div className="soc-flow-canvas">
          <svg
            className="soc-flow-svg"
            viewBox="0 0 1000 470"
            role="img"
            aria-label="五部门资金流图"
          >
            <defs>
              <marker
                id="soc-flow-arrow"
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="7"
                markerHeight="7"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" className="soc-flow-arrow" />
              </marker>
            </defs>
            <text className="soc-flow-caption" x="24" y="28">
              窗口 {simClock(matrix.window.from).label} – {simClock(matrix.window.to).short} · 单位{' '}
              {currency}
            </text>
            {diagram.edges.map((edge) => {
              const label = edgeLabelPoint(edge.from, edge.to);
              return (
                <g key={edge.key} className="soc-edge-group">
                  <path
                    className={`soc-edge ${edgeWidthClass(edge.magnitude)}`}
                    d={edgePath(edge.from, edge.to)}
                    markerEnd="url(#soc-flow-arrow)"
                  />
                  <text className="soc-edge-label" x={label.x} y={label.y} textAnchor="middle">
                    {compactAmount(edge.amount)} · {formatNumber(edge.count)} 笔
                  </text>
                </g>
              );
            })}
            {diagram.nodes.map((node) => (
              <NodeBox key={node.id} node={node} />
            ))}
            {diagram.edges.length === 0 ? (
              <text className="soc-flow-empty" x="500" y="300" textAnchor="middle">
                本窗口没有跨部门流动
              </text>
            ) : null}
          </svg>
          <div className="soc-flow-top">
            <span className="soc-eyebrow">LARGEST FLOWS</span>
            {diagram.edges.length === 0 ? (
              <p className="soc-muted">本窗口没有跨部门流动。</p>
            ) : (
              <ul>
                {diagram.edges.slice(0, 4).map((edge) => (
                  <li key={edge.key}>
                    <span>
                      {edge.fromLabel} → {edge.toLabel}
                    </span>
                    <strong>{formatAmount(edge.amount)}</strong>
                    <small>{formatNumber(edge.count)} 笔</small>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <p className="soc-flow-note">
            箭头粗细 ∝ 窗口内记账金额；货币当局与具名残差单列，不折进相邻部门。部门余额是存量，
            流入/流出是窗口流量。
          </p>
        </div>
        <div className="soc-flow-findings">
          <SectionTitle
            eyebrow="RECONCILIATION"
            title="对账与发现"
            note="只显示文档记录的值与这里能复算的合计，不自算货币供应。"
            aside={
              <Badge tone={diagram.reconciled ? 'ok' : 'error'}>
                {diagram.reconciled ? 'reconciled' : 'not reconciled'}
              </Badge>
            }
          />
          <ul className="soc-findings">
            {diagram.findings.map((finding) => (
              <li key={finding.id} className={`soc-finding soc-finding-${finding.severity}`}>
                <span className="soc-finding-dot" aria-hidden="true" />
                <div>
                  <strong>{finding.label}</strong>
                  <p>{finding.detail}</p>
                </div>
              </li>
            ))}
          </ul>
          <dl className="soc-conservation">
            <div>
              <dt>流通货币</dt>
              <dd>{formatAmount(matrix.conservation.moneySupply, currency)}</dd>
            </div>
            <div>
              <dt>流通账户合计</dt>
              <dd>{formatAmount(matrix.conservation.circulatingAccounts, currency)}</dd>
            </div>
            <div>
              <dt>边界净流入</dt>
              <dd>{formatAmount(matrix.conservation.boundaryNet, currency)}</dd>
            </div>
            <div>
              <dt>货币当局净注入</dt>
              <dd>{formatAmount(matrix.conservation.monetaryAuthorityNet, currency)}</dd>
            </div>
          </dl>
        </div>
      </div>
      <div className="soc-flow-tables">
        <table className="soc-table">
          <caption>五部门 · 窗口收支（{currency}）</caption>
          <thead>
            <tr>
              <th scope="col">部门</th>
              <th scope="col">存量余额</th>
              <th scope="col">窗口流入</th>
              <th scope="col">窗口流出</th>
              <th scope="col">净额</th>
            </tr>
          </thead>
          <tbody>
            {diagram.nodes
              .filter((node) => node.id !== 'monetary-authority' && node.id !== 'residual')
              .map((node) => (
                <tr key={node.id} className={`soc-flow-row-${node.tone}`}>
                  <th scope="row">
                    <span className="soc-flow-swatch" aria-hidden="true" />
                    {node.label}
                    <small>{node.english}</small>
                  </th>
                  <td>{formatAmount(node.balance)}</td>
                  <td>{formatAmount(node.inflow)}</td>
                  <td>{formatAmount(node.outflow)}</td>
                  <td className={node.net < 0 ? 'soc-negative' : 'soc-positive'}>
                    {node.net >= 0 ? '+' : ''}
                    {formatAmount(node.net)}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
        <div className="soc-flow-aside">
          <div className="soc-flow-special">
            <span className="soc-eyebrow">MONETARY AUTHORITY</span>
            <strong>货币当局（单列）</strong>
            <p>
              注入 {formatAmount(matrix.monetaryAuthority.injections, currency)} · 销毁{' '}
              {formatAmount(matrix.monetaryAuthority.withdrawals, currency)} · 净额{' '}
              {formatAmount(matrix.monetaryAuthority.net, currency)}
            </p>
            <p className="soc-muted">铸币/销毁不产生部门间转移，因此不画成五部门箭头。</p>
          </div>
          <div className="soc-flow-special soc-flow-residual">
            <span className="soc-eyebrow">NAMED RESIDUAL</span>
            <strong>具名残差 · {formatAmount(matrix.residual.amount, currency)}</strong>
            {matrix.residual.accounts.length === 0 ? (
              <EmptyNote>本窗口没有落在五部门之外的具名账户。</EmptyNote>
            ) : (
              <ul>
                {matrix.residual.accounts.map((account) => (
                  <li key={`${account.sector}:${account.accountId}`}>
                    <span>{account.accountId}</span>
                    <small>{account.sector}</small>
                    <strong>{formatAmount(account.balance)}</strong>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
