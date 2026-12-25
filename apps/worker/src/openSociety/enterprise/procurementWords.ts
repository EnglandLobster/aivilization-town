import type { EnterpriseAutoRestockAlertReason, ProcurementPlanResult } from '@aivilization/world';

type Short =
  | EnterpriseAutoRestockAlertReason
  | Extract<ProcurementPlanResult, { readonly ok: false }>['reason'];

/** Why a purchase of materials came up short, as people say it. */
export const PROCUREMENT_SHORT: Readonly<Record<Short, string>> = {
  'supplier-short': '卖家的货不够',
  'price-above-cap': '现价超过了定的最高进价',
  'no-margin': '进价连运费不低于自己的标价，转卖没有赚头，没有进',
  'port-quota-exhausted': '口岸今天的额度用完了',
  'budget-exceeded': '超出了预算',
  'cash-reserve': '现金要留够定的底数',
  'price-band-clamped': '现价超出了允许的范围',
};
