/**
 * Five-sector money-flow view model.
 *
 * The matrix in the contract is the observer's fold of committed accounting entries: five flow
 * sectors, the monetary authority kept apart, and domestic accounts the five do not cover gathered
 * into a *named* residual. This module never recomputes money; it formats the recorded folds and
 * checks the sums it is allowed to check (per-sector flow totals against the recorded inflow and
 * outflow, and the two money-supply figures). Everything the check cannot prove stays unasserted.
 */
import type { FlowSector, SocietyMoneyMatrix } from '../model';

export type FlowNodeId = FlowSector | 'monetary-authority' | 'residual';

export type SectorInfo = {
  readonly id: FlowSector;
  readonly label: string;
  readonly english: string;
  readonly tone: string;
};

export const FLOW_SECTORS: readonly SectorInfo[] = [
  { id: 'household', label: '家庭', english: 'household', tone: 'household' },
  { id: 'enterprise', label: '企业', english: 'enterprise', tone: 'enterprise' },
  { id: 'treasury', label: '国库', english: 'treasury', tone: 'treasury' },
  { id: 'bank', label: '银行', english: 'bank', tone: 'bank' },
  { id: 'outside', label: '外部', english: 'outside', tone: 'outside' },
];

export function sectorInfo(id: FlowSector): SectorInfo {
  return FLOW_SECTORS.find((sector) => sector.id === id) ?? FLOW_SECTORS[0]!;
}

export type FlowNode = {
  readonly id: FlowNodeId;
  readonly label: string;
  readonly english: string;
  readonly tone: string;
  readonly balance: number;
  readonly inflow: number;
  readonly outflow: number;
  readonly net: number;
  readonly detail: string;
};

export type FlowEdge = {
  readonly key: string;
  readonly from: FlowNodeId;
  readonly to: FlowNodeId;
  readonly amount: number;
  readonly count: number;
  /** 0-1 against the largest edge in the window. */
  readonly magnitude: number;
  readonly fromLabel: string;
  readonly toLabel: string;
};

export type FlowFinding = {
  readonly id: string;
  readonly severity: 'ok' | 'info' | 'warn' | 'error';
  readonly label: string;
  readonly detail: string;
  readonly value?: string;
};

export type FlowDiagram = {
  readonly nodes: readonly FlowNode[];
  readonly edges: readonly FlowEdge[];
  readonly maxAmount: number;
  readonly findings: readonly FlowFinding[];
  readonly reconciled: boolean;
};

const NODE_LABELS: Record<FlowNodeId, { label: string; english: string; tone: string }> = {
  household: { label: '家庭', english: 'household', tone: 'household' },
  enterprise: { label: '企业', english: 'enterprise', tone: 'enterprise' },
  treasury: { label: '国库', english: 'treasury', tone: 'treasury' },
  bank: { label: '银行', english: 'bank', tone: 'bank' },
  outside: { label: '外部', english: 'outside', tone: 'outside' },
  'monetary-authority': {
    label: '货币当局',
    english: 'monetary authority',
    tone: 'authority',
  },
  residual: { label: '具名残差', english: 'named residual', tone: 'residual' },
};

/** Fixed diagram slots (1000 × 560 view box). Kept here so the geometry is testable. */
export const FLOW_NODE_POSITIONS: Record<FlowNodeId, { x: number; y: number }> = {
  enterprise: { x: 390, y: 72 },
  outside: { x: 860, y: 72 },
  household: { x: 150, y: 232 },
  bank: { x: 600, y: 210 },
  residual: { x: 870, y: 232 },
  treasury: { x: 390, y: 388 },
  'monetary-authority': { x: 650, y: 400 },
};

export function flowNode(id: FlowNodeId): FlowNode {
  const meta = NODE_LABELS[id];
  return {
    id,
    label: meta.label,
    english: meta.english,
    tone: meta.tone,
    balance: 0,
    inflow: 0,
    outflow: 0,
    net: 0,
    detail: '',
  };
}

function normalizeAmount(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function findingsFor(matrix: SocietyMoneyMatrix): FlowFinding[] {
  const findings: FlowFinding[] = [];
  const tolerance = 0.011;
  const conservation = matrix.conservation;
  findings.push({
    id: 'conservation',
    severity: conservation.reconciled ? 'ok' : 'error',
    label: conservation.reconciled ? '对账通过' : '对账未通过',
    detail: conservation.reconciled
      ? '观察者记录的恒等式在本窗口成立。'
      : '观察者记录的窗口恒等式不成立；这是一个发现，不能被面板抹平。',
  });
  const supplyGap = Math.abs(
    normalizeAmount(conservation.moneySupply) - normalizeAmount(conservation.circulatingAccounts),
  );
  findings.push({
    id: 'money-supply',
    severity: supplyGap <= tolerance ? 'ok' : 'error',
    label: '流通货币口径',
    detail:
      supplyGap <= tolerance
        ? 'moneySupply 与 circulatingAccounts 一致。'
        : `moneySupply 与 circulatingAccounts 相差 ${supplyGap}。`,
  });

  let sectorMismatch = 0;
  for (const sector of matrix.sectors) {
    const from = matrix.flows
      .filter((flow) => flow.from === sector.sector)
      .reduce((total, flow) => total + normalizeAmount(flow.amount), 0);
    const to = matrix.flows
      .filter((flow) => flow.to === sector.sector)
      .reduce((total, flow) => total + normalizeAmount(flow.amount), 0);
    if (Math.abs(from - normalizeAmount(sector.outflow)) > tolerance) sectorMismatch += 1;
    if (Math.abs(to - normalizeAmount(sector.inflow)) > tolerance) sectorMismatch += 1;
  }
  findings.push({
    id: 'sector-flow-sums',
    severity: sectorMismatch === 0 ? 'ok' : 'warn',
    label: '部门收支合计',
    detail:
      sectorMismatch === 0
        ? '五部门各自的流入/流出与流向明细合计一致。'
        : `${sectorMismatch} 项部门流入/流出与流向明细不一致，明细见下表。`,
  });

  findings.push({
    id: 'residual',
    severity: Math.abs(matrix.residual.amount) <= tolerance ? 'ok' : 'warn',
    label: '具名残差',
    detail:
      Math.abs(matrix.residual.amount) <= tolerance
        ? '本窗口没有落在五部门之外的记账。'
        : `五部门之外仍有 ${matrix.residual.amount} 记在具名账户上；没有被折进相邻部门。`,
    ...(Math.abs(matrix.residual.amount) <= tolerance
      ? {}
      : { value: String(matrix.residual.amount) }),
  });

  findings.push({
    id: 'monetary-authority',
    severity:
      matrix.monetaryAuthority.injections === 0 && matrix.monetaryAuthority.withdrawals === 0
        ? 'ok'
        : 'info',
    label: '货币当局',
    detail:
      matrix.monetaryAuthority.injections === 0 && matrix.monetaryAuthority.withdrawals === 0
        ? '本窗口没有铸币或销毁。'
        : '本窗口存在铸币/销毁，单独列出，不并入五部门。',
  });
  return findings;
}

export function buildFlowDiagram(matrix: SocietyMoneyMatrix): FlowDiagram {
  const sectorNodes: FlowNode[] = FLOW_SECTORS.map((sector) => {
    const recorded = matrix.sectors.find((entry) => entry.sector === sector.id);
    const inflow = normalizeAmount(recorded?.inflow ?? 0);
    const outflow = normalizeAmount(recorded?.outflow ?? 0);
    const balance = normalizeAmount(recorded?.balance ?? 0);
    return {
      ...flowNode(sector.id),
      balance,
      inflow,
      outflow,
      net: inflow - outflow,
      detail: `流入 ${inflow} · 流出 ${outflow} · 余额 ${balance}`,
    };
  });
  const authority: FlowNode = {
    ...flowNode('monetary-authority'),
    balance: normalizeAmount(matrix.monetaryAuthority.net),
    inflow: normalizeAmount(matrix.monetaryAuthority.injections),
    outflow: normalizeAmount(matrix.monetaryAuthority.withdrawals),
    net: normalizeAmount(matrix.monetaryAuthority.net),
    detail: '铸币/销毁单列，不计入五部门',
  };
  const residual: FlowNode = {
    ...flowNode('residual'),
    balance: normalizeAmount(matrix.residual.amount),
    net: normalizeAmount(matrix.residual.amount),
    detail: `${matrix.residual.accounts.length} 个未归入五部门的具名账户`,
  };
  const nodes = [...sectorNodes, authority, residual];

  const maxAmount = Math.max(0, ...matrix.flows.map((flow) => normalizeAmount(flow.amount)));
  const edges: FlowEdge[] = matrix.flows
    .map((flow, index) => {
      const from = flow.from as FlowNodeId;
      const to = flow.to as FlowNodeId;
      return {
        key: `${from}->${to}:${index}`,
        from,
        to,
        amount: normalizeAmount(flow.amount),
        count: flow.count,
        magnitude: maxAmount > 0 ? normalizeAmount(flow.amount) / maxAmount : 0,
        fromLabel: NODE_LABELS[from].label,
        toLabel: NODE_LABELS[to].label,
      };
    })
    .filter((edge) => edge.amount > 0)
    .sort((a, b) => b.amount - a.amount || a.key.localeCompare(b.key));

  return {
    nodes,
    edges,
    maxAmount,
    findings: findingsFor(matrix),
    reconciled: matrix.conservation.reconciled,
  };
}

/** Curved edge path with a perpendicular bend so opposite directions never overlap. */
export function edgePath(from: FlowNodeId, to: FlowNodeId, bend = 26): string {
  const a = FLOW_NODE_POSITIONS[from];
  const b = FLOW_NODE_POSITIONS[to];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy) || 1;
  const normalX = -dy / length;
  const normalY = dx / length;
  const midX = (a.x + b.x) / 2 + normalX * bend;
  const midY = (a.y + b.y) / 2 + normalY * bend;
  return `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${midX.toFixed(1)} ${midY.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
}

/** Where an edge's amount label sits: the curve's midpoint at t = 0.5. */
export function edgeLabelPoint(
  from: FlowNodeId,
  to: FlowNodeId,
  bend = 26,
): { x: number; y: number } {
  const a = FLOW_NODE_POSITIONS[from];
  const b = FLOW_NODE_POSITIONS[to];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy) || 1;
  const controlX = (a.x + b.x) / 2 + (-dy / length) * bend;
  const controlY = (a.y + b.y) / 2 + (dx / length) * bend;
  return {
    x: 0.25 * a.x + 0.5 * controlX + 0.25 * b.x,
    y: 0.25 * a.y + 0.5 * controlY + 0.25 * b.y,
  };
}

/** Edge width class so no inline style is needed. */
export function edgeWidthClass(magnitude: number): string {
  if (magnitude >= 0.75) return 'soc-edge-w4';
  if (magnitude >= 0.5) return 'soc-edge-w3';
  if (magnitude >= 0.25) return 'soc-edge-w2';
  return 'soc-edge-w1';
}
