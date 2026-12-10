/**
 * Block Ⅰ clause skeleton for `county-town-2024-v3` (W3 Wave 0).
 *
 * These are the values a v3 opening carries; each later block edits only its own file. Wave 0
 * publishes no snapshot, so this file is data plus type checks, not a run.
 */
import { deepFreeze } from '../../deepFreeze';
import type { W3Terms } from '@aivilization/world';

const DAY = 86_400_000;

export const COUNTY_V3_CUSTODY = deepFreeze({
  version: 'court-custody-v1',
  auctionStepBps: 1_000,
  minimumListingWindowMs: 7 * DAY,
} satisfies NonNullable<W3Terms['custody']>);

export const COUNTY_V3_INSOLVENCY = deepFreeze({
  version: 'insolvency-procedure-v1',
  claimFilingDays: 30,
  votingDays: 14,
  smallEstateThreshold: 50_000,
  wagePriorityCap: 20_000,
  countMajority: true,
  amountMajorityBps: 6_667,
  allowCramdown: false,
  administratorFeeCapBps: 1_000,
} satisfies NonNullable<W3Terms['insolvency']>);

export const COUNTY_V3_CLAIMS = deepFreeze({
  version: 'transferable-claims-v1',
  registerAssignments: true,
} satisfies NonNullable<W3Terms['claims']>);

export const COUNTY_V3_COVENANTS = deepFreeze({
  version: 'restrictive-covenants-v1',
  maximumTermMs: 365 * DAY,
  minimumMonthlyCompensation: 100,
  requireScopeForKinds: ['non-compete'],
} satisfies NonNullable<W3Terms['covenants']>);

export const COUNTY_V3_CONSTITUTION = deepFreeze({
  version: 'constitution-grammar-v1',
  minimumNoticeDays: 7,
  amendmentSupermajorityBps: 6_667,
  openingComponentIds: ['office-mayor', 'office-judge', 'office-clerk', 'office-constable'],
} satisfies NonNullable<W3Terms['constitution']>);

export const COUNTY_V3_PUBLIC_DEBT = deepFreeze({
  version: 'public-debt-v1',
  maxMultipleOfTrailingRevenue: 1.5,
  absoluteCap: 1_000_000,
  annualDebtServiceBps: 1_500,
  receivershipAfterDays: 90,
  essentialServices: ['debt-service', 'courts', 'public-safety', 'health', 'water', 'waste'],
  receivershipRule: {
    revenueToDebtFirst: true,
    taxRatesFrozen: true,
    discretionaryPlansPaused: true,
  },
} satisfies NonNullable<W3Terms['publicDebt']>);

export const COUNTY_V3_HIGHER_LAW = deepFreeze({
  version: 'higher-law-v1',
  rules: [
    { ruleId: 'HL1', floor: 'no money printing; borrowing only under the ceiling' },
    {
      ruleId: 'HL2',
      floor: 'no punishment without adjudication; no retroactivity; no confiscation',
    },
    { ruleId: 'HL3', floor: 'public law names only objective qualifications' },
    { ruleId: 'HL4', floor: 'courts cannot be excluded; private awards are never final' },
    { ruleId: 'HL5', floor: 'tax rates and debt ceilings stay inside their bounds' },
    { ruleId: 'HL6', floor: 'due-process time floors' },
    { ruleId: 'HL7', floor: 'new components are combinations of existing mechanism roles' },
  ],
  checksAt: ['promulgation', 'execution'],
} satisfies NonNullable<W3Terms['higherLaw']>);

export const COUNTY_V3_ENTERPRISE_LEDGER = deepFreeze({
  version: 'enterprise-ledger-v1',
} satisfies NonNullable<W3Terms['enterpriseLedger']>);
