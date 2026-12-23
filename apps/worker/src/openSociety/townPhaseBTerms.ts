import type { LiveElectorateRule, OfficeNotice } from '@aivilization/governance';

/**
 * Phase B baselines for founding inputs the town definition may also carry. These are repository
 * choices, not measurements; a definition's own terms win when it has them. Keeping them here (not
 * in `@aivilization/content`) leaves every v0 content table and digest byte-for-byte unchanged.
 *
 * Evidence level: `脚本` (scripted tests), like every phase B deliverable.
 */
export const TOWN_PHASE_B_TERMS = {
  /** public-offices-v4: two hours to a setting, six to a large payment, two to a new holder. */
  officeNotice: {
    settingNoticeMs: 2 * 3_600_000,
    largePaymentNoticeMs: 6 * 3_600_000,
    largePaymentShare: 0.02,
    seatingNoticeMs: 2 * 3_600_000,
  } as OfficeNotice,
  /** public-electorate-live-v1: the founding 0.5/0.5 shares, now over residents still in town. */
  liveElectorate: {
    version: 'public-electorate-live-v1',
    turnoutShare: 0.5,
    yesShare: 0.5,
  } as LiveElectorateRule,
} as const;
