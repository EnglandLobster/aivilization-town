/**
 * The civ-v5 institutional comparison table (W5 block Ⅱ, RFC W5 §9; evidence class "empirical
 * magnitude", `specs/CIVILIZATION_2024_V5.md`). The three towns share every mechanism; only these
 * numbers differ, so the comparison is one factor at a time. Data only.
 *
 * - Tax scales multiply the county-v3 law: every income-tax bracket rate and the trade tax
 *   (personal), every sector-tax rate (business).
 * - The public budget scale multiplies the founding treasury endowment.
 * - Public-bank rates are annual and replace the county-v3 terms; commercial banks open with the
 *   listed paid-in capital (their posted rates are their officers' own acts, never preset).
 * - The world port: distance, import markup and export discount on every port good, and a
 *   multiplier on the daily import and export depth.
 */
import type { CivV5TownId } from '../namespace';

export type CivV5TownParameters = {
  readonly townId: CivV5TownId;
  /** What the town is for, in one line (documentation, never read by a rule). */
  readonly profile: string;
  readonly personalTaxScale: number;
  readonly businessTaxScale: number;
  readonly publicBudgetScale: number;
  readonly publicBank: { readonly depositAnnualRate: number; readonly loanAnnualRate: number };
  /** Opening commercial banks, each with its paid-in capital in cents. */
  readonly commercialBanks: readonly {
    readonly name: string;
    readonly paidInCapitalCents: number;
  }[];
  readonly port: {
    readonly distanceKm: number;
    readonly importMarkup: number;
    readonly exportDiscount: number;
    readonly depthScale: number;
  };
};

const BANK_CAPITAL_CENTS = 200_000_000; // 2 000 000 yuan, the Item 27 opening bank.

export const CIV_V5_TOWN_PARAMETERS: Readonly<Record<CivV5TownId, CivV5TownParameters>> = {
  qingshui: {
    townId: 'qingshui',
    profile: '高税、高公共服务（教育、医疗、服务）',
    personalTaxScale: 1.5,
    businessTaxScale: 1.2,
    publicBudgetScale: 1.5,
    publicBank: { depositAnnualRate: 0.015, loanAnnualRate: 0.045 },
    commercialBanks: [{ name: '清水商业银行', paidInCapitalCents: BANK_CAPITAL_CENTS }],
    port: { distanceKm: 120, importMarkup: 0.18, exportDiscount: 0.18, depthScale: 1 },
  },
  dongdu: {
    townId: 'dongdu',
    profile: '低税、自由商业（零售、餐饮、手作）',
    personalTaxScale: 0.5,
    businessTaxScale: 0.5,
    publicBudgetScale: 0.7,
    publicBank: { depositAnnualRate: 0.018, loanAnnualRate: 0.042 },
    commercialBanks: [
      { name: '东渡商业银行甲', paidInCapitalCents: BANK_CAPITAL_CENTS },
      { name: '东渡商业银行乙', paidInCapitalCents: BANK_CAPITAL_CENTS },
    ],
    port: { distanceKm: 120, importMarkup: 0.18, exportDiscount: 0.18, depthScale: 1 },
  },
  beiling: {
    townId: 'beiling',
    profile: '工业、能源港口（制造、仓储、能源）',
    personalTaxScale: 1,
    businessTaxScale: 1,
    publicBudgetScale: 1,
    publicBank: { depositAnnualRate: 0.015, loanAnnualRate: 0.045 },
    commercialBanks: [{ name: '北岭商业银行', paidInCapitalCents: BANK_CAPITAL_CENTS }],
    // W5.F: the RFC's 5 km and 6 % export discount fail the county definition audit (`init` gate):
    // at 5 km raw clay and sand export at a profit with no labour (recipe-cost-covering), and a 6 %
    // export discount opens import-process-export money pumps (quantity-path-no-arbitrage). Beiling
    // keeps the cheapest imports (6 % against 18 %) and the nearest port at 40 km, the closest
    // distance with zero audit errors; exports leave at the inland towns' 18 % discount.
    port: { distanceKm: 40, importMarkup: 0.06, exportDiscount: 0.18, depthScale: 3 },
  },
};
