import type { PublicAction } from './model';

/**
 * public-offices-v4: an office act that changes a standing setting, or pays out a large share of
 * the treasury, is published in advance and takes effect only at its notice deadline, re-decided
 * on the world of that instant. Elections likewise publish the winner before they take the seat.
 * This module decides only the notice lengths and which acts they cover; it does not run effects.
 */
export const PUBLIC_OFFICES_NOTICE_VERSION = 'public-offices-v4' as const;
export type OfficeNotice = {
  /** A setting change is announced this long before it can take effect. Baseline 2h. */
  readonly settingNoticeMs: number;
  /** A payment at or above `largePaymentShare` of the treasury waits this long. Baseline 6h. */
  readonly largePaymentNoticeMs: number;
  /** The share of the treasury at or above which a payment is large, in (0, 1]. Baseline 0.02. */
  readonly largePaymentShare: number;
  /** The elected winner is published this long before taking the seat; 0 seats at once. */
  readonly seatingNoticeMs: number;
};
const MAX_NOTICE_MS = 7 * 86_400_000;
const duration = (n: unknown): n is number =>
  Number.isSafeInteger(n) && (n as number) >= 0 && (n as number) <= MAX_NOTICE_MS;
/** Throws `invalid-office-notice`: exact keys, each duration a safe integer 0..7 days, the share in (0, 1]. */
export function assertOfficeNotice(notice: OfficeNotice): void {
  if (
    !notice ||
    typeof notice !== 'object' ||
    Array.isArray(notice) ||
    Object.keys(notice).length !== 4 ||
    !duration(notice.settingNoticeMs) ||
    !duration(notice.largePaymentNoticeMs) ||
    typeof notice.largePaymentShare !== 'number' ||
    !Number.isFinite(notice.largePaymentShare) ||
    notice.largePaymentShare <= 0 ||
    notice.largePaymentShare > 1 ||
    !duration(notice.seatingNoticeMs)
  )
    throw Error('invalid-office-notice');
}
/** The setting levers whose office acts are published before they take effect. */
export const OFFICE_NOTICE_SETTING_KINDS = [
  'set-bank',
  'set-budget',
  'set-courts',
  'set-employment',
  'set-housing',
  'set-immigration',
  'set-logistics',
  'set-relief',
  'set-services',
  'set-subsidy',
  'set-tax',
  'set-transit',
  'set-sector-tax',
  'set-land-tenure',
  'set-commons-rules',
  'set-town-rule',
  'set-state-owned',
] as const;
/**
 * How long this act must be announced first; undefined means it takes effect at once (rulings,
 * resource control, a small payment). A payment is large when it reaches `largePaymentShare` of
 * the treasury it would draw on.
 */
export function officeNoticeMs(
  notice: OfficeNotice,
  action: PublicAction,
  treasury: number,
): number | undefined {
  if ((OFFICE_NOTICE_SETTING_KINDS as readonly string[]).includes(action.kind))
    return notice.settingNoticeMs;
  if (action.kind === 'pay' && action.amount >= notice.largePaymentShare * Math.max(0, treasury))
    return notice.largePaymentNoticeMs;
  return undefined;
}
