/**
 * `town-rules-v1` entries for `county-town-2024-g2`: market day, stall fee, land, growth, bus,
 * social insurance rates and benefits. They are generic town-rule entries, so the mayor changes
 * them through the ordinary `set-town-rule` act and feature code reads the current value through
 * `marketCalendarScheduleOf`; other lines can add their own entries (gambling limits, parcel fees)
 * to the same table without a new action type.
 */
import type { TownRulesTerms } from '@aivilization/world';
import { TOWN_ASKS, TOWN_RULES_VERSION } from '@aivilization/world';

import { COUNTY_LAND_RESERVE } from './base/w3/clauses/land';

/** Neighbouring towns hold their markets on different days, so that who trades can go to each. */
const MARKET_DAYS: readonly (readonly number[])[] = [
  [1, 4, 7],
  [2, 5, 8],
  [3, 6, 9],
];

/** The rules a town opens with; `place` says which of the county's towns it is, `busHeadway` how often its buses run. */
export const townRulesOf = (place: number, busHeadway: number): TownRulesTerms => ({
  version: TOWN_RULES_VERSION,
  rules: [
    {
      key: 'land.releasedLots',
      label: '已放出的预备公地（块）',
      description: '镇上还没开发的公地按次序放出多少块；放出的挂牌让居民申请或购买。',
      kind: 'integer',
      defaultValue: 0,
      bounds: { min: 0, max: COUNTY_LAND_RESERVE.length },
      changeBy: 'mayor',
    },
    {
      key: TOWN_ASKS,
      label: '公家的地和铺面按行情的百分之几收',
      description:
        '挂牌的公地、镇上的空铺和到期续约的铺面，都按当时行情乘这个数收；已经签了的约不变。100 就是照行情。',
      kind: 'integer',
      defaultValue: 100,
      bounds: { min: 50, max: 200 },
      changeBy: 'mayor',
    },
    {
      key: 'growth.zones',
      label: '普通住户能盖哪几片（依次是住家的街、临街铺面、作坊那片，最后一项是都先停）',
      description: '列出来的才准普通住户和开发商盖新楼。居民自己的地不受影响。',
      kind: 'text-list',
      defaultValue: ['home', 'shop', 'work'],
      bounds: { minItems: 1, maxItems: 3, options: ['home', 'shop', 'work', 'none'] },
      changeBy: 'mayor',
    },
    {
      key: 'growth.roads',
      label: '新路先往哪边修（依次是就近、东、南、西、北、给最挤的街分流）',
      description: '老街快盖满时，路头先往哪边接。',
      kind: 'enum',
      defaultValue: 'any',
      bounds: { options: ['any', 'east', 'south', 'west', 'north', 'crowded'] },
      changeBy: 'mayor',
    },
    {
      key: 'bus.headway',
      label: '班车几分钟一班',
      description:
        '两条班车线都按这个间隔从早六点到晚九点对开。每开一趟镇财政出 3 元，车票收进镇财政；镇上没钱就停开。',
      kind: 'integer',
      defaultValue: busHeadway,
      bounds: { min: 5, max: 120 },
      changeBy: 'mayor',
    },
    {
      key: 'market.days',
      label: '集日（农历逢几）',
      description:
        '农历日子的末位是几就赶集，每旬都算；例：[1,4,7] 是逢一四七：初一、初四、初七、十一、十四、十七、廿一、廿四、廿七。10 表示逢十。',
      kind: 'integer-list',
      defaultValue: MARKET_DAYS[place % MARKET_DAYS.length]!,
      bounds: { min: 1, max: 10, minItems: 1, maxItems: 7 },
      changeBy: 'mayor',
    },
    {
      key: 'market.stallFee',
      label: '集市摊位费（分/天）',
      description: '集日在集市一带摆临时摊位每天交的摊位费，进镇国库。',
      kind: 'cents',
      defaultValue: 500,
      bounds: { min: 0, max: 100_000 },
      changeBy: 'mayor',
    },
    {
      key: 'market.places',
      label: '摆摊地点',
      description: '集日开放临时摊位的场所 ID 列表。',
      kind: 'text-list',
      defaultValue: ['county-market'],
      bounds: {
        minItems: 1,
        maxItems: 2,
        options: ['county-market', 'county-gate'],
      },
      changeBy: 'mayor',
    },
    {
      key: 'market.usualDayCrowd',
      label: '平日四乡来客（人/天）',
      description: '平常日子从四乡进镇买东西的外地买家数。',
      kind: 'integer',
      defaultValue: 20,
      bounds: { min: 0, max: 500 },
      changeBy: 'mayor',
    },
    {
      key: 'market.crowdMultiplierBps',
      label: '集日人流倍数（万分比）',
      description: '集日外地买家是平日的多少倍；30000 即 3 倍。',
      kind: 'integer',
      defaultValue: 30_000,
      bounds: { min: 10_000, max: 100_000 },
      changeBy: 'mayor',
    },
    // 2024 rates from specs/data/snapshot-2024-calibration.md §8: employee pension 8% + medical 2%
    // = 10%; employer pension 16% + medical ~6% + work injury ~0.5% rounded to 22% (§8 employer
    // medical and injury shares are estimates). Outpatient reimbursement share (50%), work-injury
    // share of recorded valuation (100%), 45-day incapacity threshold and 300-yuan grant, and the
    // 150-yuan monthly pension (2024 urban-rural resident basic pension floor was 123 yuan/month after
    // the 20-yuan national raise; 150 is a town assumption above that floor) are explicit assumptions
    // where snapshot-2024-calibration.md lists no benefit figure.
    {
      key: 'social_ins.employeeRate',
      label: '社保个人缴工资百分之几',
      description:
        '店里名册上的雇工发工资时，从本人税前工资扣的社保比例（%）；不在店名册受雇的人不扣。',
      kind: 'integer',
      defaultValue: 10,
      bounds: { min: 0, max: 50 },
      changeBy: 'mayor',
    },
    {
      key: 'social_ins.employerRate',
      label: '社保店里另缴工资百分之几',
      description:
        '店里在税前工资之外另缴的社保比例（%），进同一个社保账；店里付完工资现金不够缴时记欠缴，以后补收，不把店账扣成负数。',
      kind: 'integer',
      defaultValue: 22,
      bounds: { min: 0, max: 50 },
      changeBy: 'mayor',
    },
    {
      key: 'social_ins.medicalReimburseRate',
      label: '社保报销门诊诊费百分之几',
      description:
        '参保人（店里在册雇工或缴过个人社保的人）在镇卫生院看诊后，社保账按诊费这个比例补给本人；0 为不报销。',
      kind: 'integer',
      defaultValue: 50,
      bounds: { min: 0, max: 100 },
      changeBy: 'mayor',
    },
    {
      key: 'social_ins.workInjuryPayRate',
      label: '社保工伤按损失估值赔百分之几',
      description:
        '参保人工伤后，社保账按工伤记录的医疗误工估值赔付的比例（%）；没参保的人不从社保领。',
      kind: 'integer',
      defaultValue: 100,
      bounds: { min: 0, max: 100 },
      changeBy: 'mayor',
    },
    {
      key: 'social_ins.disabilityMinIncapacityDays',
      label: '工伤失能补助的起算天数',
      description:
        '工伤按伤势表不能满负荷干活的天数达到这个数，另算丧失劳动能力，发一次性补助（默认 45 天对应重伤、特重伤）。',
      kind: 'integer',
      defaultValue: 45,
      bounds: { min: 1, max: 365 },
      changeBy: 'mayor',
    },
    {
      key: 'social_ins.disabilityGrant',
      label: '丧失劳动能力一次性补助（元）',
      description: '达到起算天数的参保人工伤，另发的一次性补助，发一次不重复发。',
      kind: 'cents',
      defaultValue: 30_000,
      bounds: { min: 0, max: 10_000_000 },
      changeBy: 'mayor',
    },
    {
      key: 'social_ins.pensionMonthly',
      label: '养老金每 30 天发多少（元）',
      description:
        '已退休且养老金不在外镇领的本镇居民，每 30 天从社保账领多少元；0 为不发。以上各项社保待遇都先从社保账付，不够由镇库在自有现金内补，还不够记成社保欠付、以后补发，不凭空出钱。',
      kind: 'cents',
      defaultValue: 15_000,
      bounds: { min: 0, max: 10_000_000 },
      changeBy: 'mayor',
    },
  ],
});
