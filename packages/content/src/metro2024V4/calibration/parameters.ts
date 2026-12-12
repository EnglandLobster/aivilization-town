/**
 * Block Ⅱ's `metro-town-2024-v4` calibration parameters (RFC W4 §9 标定; evidence class
 * "实证·量级": magnitudes from public 2024 statistics, rounded, never fitted to a run).
 *
 * Every number here is data the definition carries; the code that reads it names none of it. The
 * basis of each group is in its comment and in `specs/METRO_2024_CALIBRATION.md`.
 */
import { deepFreeze } from '../../deepFreeze';
import type { MetroV4DistrictId } from '../spatial';

/**
 * Non-residential floor prices (cents per m², 2024). Basis: prefecture-level city commercial
 * property transaction prices of 2024 (CBD office/retail 15–20k, old-core street shops 12–15k,
 * the west residential quarter's shops ~10k, east industrial sheds and yards 2.5–4k including land,
 * south new-town retail ~9k). The opening registration value of a holding is its floor area times
 * the price of its district: the "开局登记值" the property-holding tax reads until a sale is committed.
 */
export const METRO_V4_FLOOR_PRICE_PER_M2: Readonly<Record<MetroV4DistrictId, number>> = deepFreeze({
  'district-old-core': 1_300_000,
  'district-cbd': 1_800_000,
  'district-west-residential': 1_000_000,
  'district-east-industrial-logistics': 300_000,
  'district-south-science-education': 900_000,
});

/**
 * Floor area (m²) of one enterprise's unit by place type. Basis: typical unit sizes (street shop
 * 60–90 m², office floor share 150 m², workshop/shed 250–450 m², warehouse 600 m², clinic 200 m²,
 * school and hospital campuses registered by their operator's teaching or ward building).
 */
export const METRO_V4_UNIT_AREA_M2: Readonly<Record<string, number>> = deepFreeze({
  面馆: 80,
  日杂店: 60,
  茶馆: 90,
  成衣铺: 60,
  理发店: 40,
  写字楼: 150,
  超市: 300,
  酒馆: 90,
  修理铺: 60,
  食堂: 120,
  砖窑: 450,
  木工房: 250,
  磨坊: 300,
  五金作坊: 250,
  纺织作坊: 350,
  屠宰点: 260,
  球馆: 400,
  仓库: 600,
  运输队: 500,
  菜市: 200,
  卫生室: 200,
  医院: 2_400,
  小学: 1_500,
  中学: 2_000,
  职教中心: 1_800,
  研究所: 1_200,
});

/** The occupation an ordinary opening firm runs on, by the place type it stands in. */
export const METRO_V4_FIRM_OCCUPATION: Readonly<Record<string, string>> = deepFreeze({
  面馆: '面馆厨师',
  日杂店: '店主',
  茶馆: '茶馆店员',
  成衣铺: '成衣工',
  理发店: '理发师',
  写字楼: '私营业主',
  超市: '超市店员',
  酒馆: '茶馆店员',
  修理铺: '家电维修工',
  食堂: '面馆厨师',
  砖窑: '砖瓦工',
  木工房: '木工',
  磨坊: '磨坊工',
  五金作坊: '五金工',
  纺织作坊: '纺织工',
  屠宰点: '屠宰工',
  球馆: '球馆管理员',
  仓库: '司机',
  运输队: '司机',
  菜市: '店主',
});

/** Public-facility operators by place type: the staff occupation and the opening stock and cash (cents). */
export const METRO_V4_FACILITY_OPERATORS: Readonly<
  Record<
    string,
    {
      readonly occupation: string;
      readonly staff: number;
      readonly balance: number;
      readonly stock: Readonly<Record<string, number>>;
    }
  >
> = deepFreeze({
  // Basis: a township clinic sees ~20 patients a day (2024 health statistics yearbook magnitudes);
  // the stock covers about a month of its consumables at the tier's per-visit use.
  卫生室: { occupation: '医生', staff: 3, balance: 6_000_000, stock: { 药品: 600 } },
  医院: { occupation: '医生', staff: 6, balance: 40_000_000, stock: { 药品: 3_000 } },
  小学: { occupation: '教师', staff: 4, balance: 3_000_000, stock: {} },
  中学: { occupation: '教师', staff: 4, balance: 4_000_000, stock: {} },
  职教中心: { occupation: '职教教师', staff: 3, balance: 6_000_000, stock: {} },
  研究所: { occupation: '教师', staff: 2, balance: 8_000_000, stock: {} },
});

/**
 * Ordinary firms' opening cash (cents). Basis: 2024 small private firms' working capital, 20k–150k
 * (the county v2 capital bounds are 1k–5M); seeded per firm inside the band.
 */
export const METRO_V4_FIRM_CASH_BAND = deepFreeze({ minimum: 2_000_000, maximum: 15_000_000 });

/** A multi-branch chain's opening cash and the goods its head holds to stock its branches. */
export const METRO_V4_CHAIN_OPENING = deepFreeze({
  balance: 30_000_000,
  stock: { 日用品: 400, 挂面: 300 },
});

/**
 * Property-holding tax (RFC W4 §9): non-residential only, 1.2% a year on 70% of the latest committed
 * price (China's 房产税 从价计征 rule: 1.2% of the original value after a 10–30% deduction), assessed
 * monthly. Withholding falls due ten days after assessment.
 */
export const METRO_V4_PROPERTY_HOLDING = deepFreeze({
  assessedShareBps: 7_000,
  annualRateBps: 120,
  residentialExempt: true,
  dueDays: 10,
});

/**
 * District offices (RFC W4 §9 开局宪制: CBD and west residential). Annual enacted budgets: about 0.5%
 * of the opening treasury per thousand residents served, rounded (basis: 2024 sub-district office
 * budgets of 3–8 million yuan for 50–100k residents, scaled to the district's population).
 */
export const METRO_V4_DISTRICT_OFFICE_BUDGET_PER_RESIDENT = 120_000;

/** Public-debt calibration: the county v3 law, with the trailing revenue the fiscal ledger opens with. */
export const METRO_V4_PUBLIC_DEBT_LAW = deepFreeze({
  maxMultipleOfTrailingRevenue: 1.5,
  annualDebtServiceBps: 1_500,
  receivershipAfterDays: 90,
  couponPeriodDays: 30,
});

/**
 * Tiered public services (RFC W4 D11). Fees: 2024 outpatient visit ~30 yuan at a community clinic,
 * an inpatient day at a general hospital ~300 yuan out of pocket; public primary and middle school
 * tuition-free; vocational college ~1,500 yuan a term. Programme days are the simulated calendar's
 * compressed terms (one simulated day stands for a teaching week), not years.
 */
export const METRO_V4_SERVICE_FEES = deepFreeze({
  clinic: 3000,
  hospital: 30_000,
  primary: 0,
  middle: 0,
  vocational: 150_000,
  research: 0,
});

/** Cross-district bus: 3 yuan per vehicle-km over a ~20 km round trip (2024 urban bus cost). */
export const METRO_V4_TRANSIT_DEPARTURE_COST = 6_000;
