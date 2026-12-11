/**
 * W4 block Ⅱ's golden-town v5 beats (RFC W4 §9).
 *
 * 月度计征 → 扣缴 → 欠税 → 破产税顺位；滚动收入使公债上限变化；转诊 → 住院 → 出院，无转诊住院被拒；
 * 升学；分支调拨在途不可卖；区公所越域被拒.
 *
 * Owned by block Ⅱ: every key the block owns has at least one success beat and one named refusal.
 * `w4MetroReplay.test.ts` runs each beat on the 30-person fixture through the block's own
 * operations and cadences and checks the outcome (and, for a refusal, the reason by name).
 */
import type { W4ScenarioBeat } from './w4BeatTypes';

export const W4_METRO_BEATS: readonly W4ScenarioBeat[] = [
  {
    beat: 'tax-assessed-month-start',
    feature: 'tax-collection-v1',
    kind: 'success',
    summary: 'At the month start every registered non-residential holding is assessed.',
    trace: { cadence: 'tax-assessment-month-start', assessments: 4 },
  },
  {
    beat: 'tax-paid-by-owner',
    feature: 'tax-collection-v1',
    kind: 'success',
    summary: 'The noodle chain’s owner pays one assessment from the enterprise’s cash.',
    trace: { operation: 'tax.pay' },
  },
  {
    beat: 'tax-pay-not-the-taxpayer',
    feature: 'tax-collection-v1',
    kind: 'refusal',
    summary: 'A resident cannot pay another taxpayer’s assessment.',
    refusal: 'tax:not-the-taxpayer',
    trace: { operation: 'tax.pay' },
  },
  {
    beat: 'tax-withheld-and-arrears',
    feature: 'tax-collection-v1',
    kind: 'success',
    summary:
      'At the due date withholding takes the cash; the grocer’s shortfall is an arrears fact.',
    trace: { cadence: 'tax-due-day-end', arrearsCents: 12_000 },
  },
  {
    beat: 'tax-claim-port-tax-tier',
    feature: 'tax-collection-v1',
    kind: 'success',
    summary: 'The TaxClaimPort answers the arrears as a tax-tier claim for insolvency v2.',
    trace: { port: 'taxClaims' },
  },
  {
    beat: 'fiscal-roll-moves-debt-ceiling',
    feature: 'tax-collection-v1',
    kind: 'success',
    summary:
      'The month-end roll replaces the static opening revenue the public-debt ceiling reads.',
    trace: { cadence: 'fiscal-revenue-month-end' },
  },
  {
    beat: 'service-referred',
    feature: 'tiered-public-services-v1',
    kind: 'success',
    summary: 'A nurse on shift at the clinic refers a present patient to the hospital.',
    trace: { operation: 'service.refer' },
  },
  {
    beat: 'service-admit-without-referral',
    feature: 'tiered-public-services-v1',
    kind: 'refusal',
    summary: 'A hospital admission without a referral (and no emergency) is refused.',
    refusal: 'service:no-referral',
    trace: { operation: 'service.admit' },
  },
  {
    beat: 'service-admitted-and-discharged',
    feature: 'tiered-public-services-v1',
    kind: 'success',
    summary:
      'The referred patient is admitted (seat, doctor on shift, real medicine) and discharged.',
    trace: { operation: 'service.admit' },
  },
  {
    beat: 'service-emergency-admission',
    feature: 'tiered-public-services-v1',
    kind: 'success',
    summary: 'Health under the threshold admits without a referral (an objective emergency).',
    trace: { operation: 'service.admit' },
  },
  {
    beat: 'school-enrol-without-completion',
    feature: 'tiered-public-services-v1',
    kind: 'refusal',
    summary: 'Enrolling at the vocational college without the middle-school completion is refused.',
    refusal: 'service:no-prior-completion',
    trace: { operation: 'school.enroll' },
  },
  {
    beat: 'school-completed-and-promoted',
    feature: 'tiered-public-services-v1',
    kind: 'success',
    summary: 'A primary pupil completes at the term boundary and enrols at the middle school.',
    trace: { cadence: 'school-term-boundary', operation: 'school.enroll' },
  },
  {
    beat: 'branch-transfer-dispatched',
    feature: 'multi-branch-enterprise-v1',
    kind: 'success',
    summary: 'The head sends stock to the west branch over the road; it arrives at its route time.',
    trace: { operation: 'branch.transfer' },
  },
  {
    beat: 'branch-in-transit-not-sellable',
    feature: 'multi-branch-enterprise-v1',
    kind: 'refusal',
    summary: 'Goods on the road are neither at the source nor at the destination.',
    refusal: 'branch:insufficient-stock',
    trace: { operation: 'branch.transfer' },
  },
  {
    beat: 'branch-manager-scope',
    feature: 'multi-branch-enterprise-v1',
    kind: 'refusal',
    summary: 'A branch manager cannot send another branch’s stock.',
    refusal: 'branch:not-a-branch-manager',
    trace: { operation: 'branch.transfer' },
  },
  {
    beat: 'branch-premises-not-controlled',
    feature: 'multi-branch-enterprise-v1',
    kind: 'refusal',
    summary: 'A branch needs premises the enterprise controls by a committed fact.',
    refusal: 'branch:premises-not-controlled',
    trace: { operation: 'branch.open' },
  },
  {
    beat: 'district-budget-and-act',
    feature: 'district-administration-v1',
    kind: 'success',
    summary:
      'The CBD office receives its monthly appropriation and pays a bus stop inside the CBD.',
    trace: { cadence: 'district-budget-month-start', operation: 'district.act' },
  },
  {
    beat: 'district-act-out-of-scope',
    feature: 'district-administration-v1',
    kind: 'refusal',
    summary: 'A district office cannot act on a place in another district.',
    refusal: 'district:out-of-scope',
    trace: { operation: 'district.act' },
  },
  {
    beat: 'district-no-tax-power',
    feature: 'district-administration-v1',
    kind: 'refusal',
    summary: 'A district office holds no power to tax.',
    refusal: 'district:no-tax-power',
    trace: { operation: 'district.act' },
  },
];
