/**
 * W1 view models: the production/commerce layer of one observation document, arranged for
 * reading. This module only groups, labels and orders what the document recorded; it never
 * computes a domain result. An enterprise's PnL is the report the document carried, an import
 * share is the one derived value (imported / (imported + domestic)) with both inputs shown.
 */
import type {
  SocietyW1Enterprise,
  SocietyW1Flow,
  SocietyW1ImportShare,
  SocietyW1ImportWindow,
  SocietyW1Layer,
  SocietyW1StandingOrder,
  SocietyW1Transfer,
} from '@aivilization/observability';

export type ChainStage = {
  readonly commodity: string;
  readonly flows: readonly SocietyW1Flow[];
  readonly quantity: number;
};

export type ChainView = {
  readonly id: string;
  readonly label: string;
  readonly stages: readonly ChainStage[];
  readonly quantity: number;
};

export type ExternalFlowView = {
  readonly key: string;
  readonly direction: 'import' | 'export';
  readonly commodity: string;
  readonly quantity: number;
  readonly from: string;
  readonly to: string;
};

export type ImportShareRow = {
  readonly commodity: string;
  readonly windows: readonly SocietyW1ImportWindow[];
  readonly latest: SocietyW1ImportWindow | undefined;
  readonly first: SocietyW1ImportWindow | undefined;
  /** latest − first import share; a falling share is local substitution. */
  readonly delta: number;
  readonly trend: 'falling' | 'rising' | 'flat';
};

export type TransferRow = {
  readonly transferKind: 'superior-grant' | 'remittance';
  readonly total: number;
  readonly entries: readonly SocietyW1Transfer[];
};

export type IndustryView = {
  readonly chains: readonly ChainView[];
  /** Local flows not named by any chain, grouped by commodity. */
  readonly unchained: readonly ChainStage[];
  readonly external: readonly ExternalFlowView[];
  readonly imports: readonly ImportShareRow[];
  readonly transfers: readonly TransferRow[];
};

const TREND_EPSILON = 0.01;

function stageOf(commodity: string, flows: readonly SocietyW1Flow[]): ChainStage {
  return {
    commodity,
    flows,
    quantity: flows.reduce((total, flow) => total + flow.quantity, 0),
  };
}

export function buildIndustryView(layer: SocietyW1Layer): IndustryView {
  const local = layer.flows.filter((flow) => flow.direction === 'local');
  const chains: ChainView[] = layer.chains.map((chain) => {
    const stages = chain.commodities.map((commodity) =>
      stageOf(
        commodity,
        local.filter((flow) => flow.commodity === commodity),
      ),
    );
    return {
      id: chain.id,
      label: chain.label ?? chain.id,
      stages,
      quantity: stages.reduce((total, stage) => total + stage.quantity, 0),
    };
  });
  const chained = new Set(layer.chains.flatMap((chain) => chain.commodities));
  const unchainedCommodities = [
    ...new Set(local.filter((flow) => !chained.has(flow.commodity)).map((flow) => flow.commodity)),
  ].sort();
  const unchained = unchainedCommodities.map((commodity) =>
    stageOf(
      commodity,
      local.filter((flow) => flow.commodity === commodity),
    ),
  );
  const external = layer.flows
    .filter((flow) => flow.direction !== 'local')
    .map((flow, index) => ({
      key: `${flow.direction}:${flow.commodity}:${index}`,
      direction: flow.direction === 'import' ? ('import' as const) : ('export' as const),
      commodity: flow.commodity,
      quantity: flow.quantity,
      from: flow.from,
      to: flow.to,
    }))
    .sort(
      (a, b) => a.direction.localeCompare(b.direction) || a.commodity.localeCompare(b.commodity),
    );
  const imports = layer.importSubstitution
    .map((row) => importRow(row))
    .sort((a, b) => a.commodity.localeCompare(b.commodity));
  const transfers = transferRows(layer.transfers);
  return { chains, unchained, external, imports, transfers };
}

function importRow(row: SocietyW1ImportShare): ImportShareRow {
  const first = row.windows[0];
  const latest = row.windows.at(-1);
  const delta = (latest?.importShare ?? 0) - (first?.importShare ?? 0);
  const trend =
    row.windows.length < 2 || Math.abs(delta) < TREND_EPSILON
      ? 'flat'
      : delta < 0
        ? 'falling'
        : 'rising';
  return { commodity: row.commodity, windows: row.windows, latest, first, delta, trend };
}

function transferRows(transfers: readonly SocietyW1Transfer[]): TransferRow[] {
  const kinds: TransferRow['transferKind'][] = ['superior-grant', 'remittance'];
  return kinds
    .map((transferKind) => {
      const entries = transfers
        .filter((transfer) => transfer.transferKind === transferKind)
        .sort((a, b) => a.period.localeCompare(b.period) || a.ruleId.localeCompare(b.ruleId));
      return {
        transferKind,
        total: entries.reduce((total, entry) => total + entry.amount, 0),
        entries,
      };
    })
    .filter((row) => row.entries.length > 0);
}

export type EnterpriseOrderView = SocietyW1StandingOrder & {
  readonly role: 'buyer' | 'seller';
};

export type EnterpriseCard = {
  readonly enterpriseId: string;
  readonly displayName: string;
  readonly status: SocietyW1Enterprise['status'];
  readonly cash: number | null;
  readonly revenue: number | null;
  readonly cost: number | null;
  readonly net: number | null;
  readonly margin: number | null;
  readonly pnlLines: readonly {
    readonly id: string;
    readonly label: string;
    readonly amount: number;
  }[];
  readonly inputCosts: readonly { readonly commodity: string; readonly amount: number }[];
  readonly inventory: readonly { readonly commodity: string; readonly quantity: number }[];
  readonly employees: readonly string[];
  readonly orders: readonly EnterpriseOrderView[];
  readonly hasReport: boolean;
};

export function buildEnterpriseCard(
  layer: SocietyW1Layer,
  enterprise: SocietyW1Enterprise,
): EnterpriseCard {
  const pnl = enterprise.pnl;
  const inputCost = pnl?.inputCost.reduce((total, line) => total + line.amount, 0) ?? 0;
  const cost =
    pnl === undefined
      ? null
      : inputCost + pnl.wages + pnl.rent + pnl.interest + pnl.tax + pnl.toolWear + pnl.spoilage;
  const members = new Set([
    enterprise.enterpriseId,
    ...(enterprise.memberIds ?? []),
    ...(enterprise.employees ?? []),
  ]);
  const orders: EnterpriseOrderView[] = layer.standingOrders
    .filter((order) => members.has(order.buyerId) || members.has(order.sellerId))
    .map((order) => ({
      ...order,
      role: members.has(order.buyerId) ? ('buyer' as const) : ('seller' as const),
    }))
    .sort((a, b) => a.orderId.localeCompare(b.orderId));
  const pnlLines =
    pnl === undefined
      ? []
      : (
          [
            ['inputCost', '原料成本', inputCost],
            ['wages', '工资', pnl.wages],
            ['rent', '租金', pnl.rent],
            ['interest', '利息', pnl.interest],
            ['tax', '税', pnl.tax],
            ['toolWear', '工具磨损', pnl.toolWear],
            ['spoilage', '腐坏损失', pnl.spoilage],
          ] as const
        )
          .map(([id, label, amount]) => ({ id, label, amount }))
          .filter((line) => line.amount > 0);
  return {
    enterpriseId: enterprise.enterpriseId,
    displayName: enterprise.displayName ?? enterprise.enterpriseId,
    status: enterprise.status,
    cash: enterprise.cash ?? null,
    revenue: pnl?.revenue ?? null,
    cost,
    net: pnl?.net ?? null,
    margin: pnl === undefined || pnl.revenue <= 0 ? null : pnl.net / pnl.revenue,
    pnlLines,
    inputCosts: pnl?.inputCost ?? [],
    inventory: enterprise.inventory ?? [],
    employees: enterprise.employees ?? [],
    orders,
    hasReport: pnl !== undefined,
  };
}

export function buildEnterpriseCards(layer: SocietyW1Layer): EnterpriseCard[] {
  return [...layer.enterprises]
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId))
    .map((enterprise) => buildEnterpriseCard(layer, enterprise));
}

export function findEnterpriseCard(
  layer: SocietyW1Layer,
  enterpriseId: string | null,
): EnterpriseCard | undefined {
  if (enterpriseId === null) return undefined;
  const enterprise = layer.enterprises.find((entry) => entry.enterpriseId === enterpriseId);
  return enterprise === undefined ? undefined : buildEnterpriseCard(layer, enterprise);
}

export const ENTERPRISE_STATUS_LABELS: Record<SocietyW1Enterprise['status'], string> = {
  active: '营业',
  insolvent: '资不抵债',
  closed: '已关闭',
  bankrupt: '已破产',
  unknown: '未记录',
};

export const TRANSFER_LABELS: Record<TransferRow['transferKind'], string> = {
  'superior-grant': '上级转移支付',
  remittance: '外出务工汇款',
};
