/**
 * `outside-insurance-v1` definition-time audit: the IN1–IN3 no-arbitrage gate (Track I1).
 *
 * The audit is run when a town is founded with the feature on. It checks the quotes the port
 * actually issues, against the worst-state expectation and the payout bounds:
 *
 * - **IN1**: the direct premium covers every reachable state's expected loss (loaded and with the
 *   fixed fee), not only the state that happened to be quoted.
 * - **IN2**: a payout never exceeds the loss and a loss never exceeds the port replacement value;
 *   cover stays inside the replacement value and the deductible inside the cover.
 * - **IN3**: the layer premium covers the exact expected layer loss, loaded and with the fee.
 *
 * A failure is a finding with its rule id, never an exception swallowed at founding. Pure: the
 * reachable rates are passed in by `world` from the `premises` law.
 */
import { assertDirectQuote, assertStopLossAudit, type InsuranceSeverityShare } from './pricing';
import type {
  DirectInsuranceQuote,
  InsuranceAuditRuleId,
  OutsideInsuranceTerms,
  StopLossQuote,
} from './outsideInsurance';

const BPS = 10_000;
const PPM = 1_000_000;

export type InsuranceAuditFinding = {
  readonly rule: InsuranceAuditRuleId;
  readonly passed: boolean;
  readonly detail: string;
};

export type DirectAuditInput = {
  /** Every rate a reachable state of the subject can imply, in ppm per day. */
  readonly reachableRatePpm: readonly number[];
  readonly termDays: number;
  readonly severity: readonly InsuranceSeverityShare[];
};

function expectedLossAt(input: {
  readonly replacementValue: number;
  readonly ratePpm: number;
  readonly termDays: number;
  readonly severity: readonly InsuranceSeverityShare[];
}): number {
  let expectedSharePpm = 0;
  for (const entry of input.severity)
    expectedSharePpm += Math.round((entry.weightPpm * entry.damageSharePpm) / PPM);
  return Math.round(
    (input.replacementValue * input.ratePpm * expectedSharePpm * input.termDays) / (PPM * PPM),
  );
}

/** IN1 and IN2 over one issued direct quote. */
export function auditDirectCover(
  quote: DirectInsuranceQuote,
  terms: OutsideInsuranceTerms,
  input: DirectAuditInput,
): readonly InsuranceAuditFinding[] {
  const findings: InsuranceAuditFinding[] = [];
  try {
    assertDirectQuote(quote, terms);
  } catch (error) {
    findings.push({
      rule: 'IN1',
      passed: false,
      detail: error instanceof Error ? error.message : String(error),
    });
  }
  let worstShortfall = 0;
  for (const ratePpm of input.reachableRatePpm) {
    const expected = expectedLossAt({
      replacementValue: quote.replacementValue,
      ratePpm,
      termDays: input.termDays,
      severity: input.severity,
    });
    const floor = Math.ceil((expected * (BPS + terms.directLoadingBps)) / BPS + terms.fixedFee);
    worstShortfall = Math.max(worstShortfall, floor - quote.premium);
  }
  findings.push({
    rule: 'IN1',
    passed: worstShortfall <= 0,
    detail:
      worstShortfall <= 0
        ? `premium ${quote.premium} covers every reachable state`
        : `premium ${quote.premium} is ${worstShortfall} below a reachable floor`,
  });
  const coverInsideValue = quote.coverageLimit <= quote.replacementValue;
  const deductibleInsideCover = quote.deductible <= quote.coverageLimit;
  findings.push({
    rule: 'IN2',
    passed: coverInsideValue && deductibleInsideCover,
    detail:
      coverInsideValue && deductibleInsideCover
        ? `cover ${quote.coverageLimit} and deductible ${quote.deductible} stay inside value ${quote.replacementValue}`
        : 'cover or deductible leaves the replacement-value bound',
  });
  return findings;
}

/** IN2 and IN3 over one issued stop-loss quote. */
export function auditStopLossCover(
  quote: StopLossQuote,
  terms: OutsideInsuranceTerms,
): readonly InsuranceAuditFinding[] {
  const findings: InsuranceAuditFinding[] = [];
  try {
    assertStopLossAudit(quote, terms);
    findings.push({
      rule: 'IN3',
      passed: true,
      detail: `premium ${quote.premium} covers expected layer loss ${quote.expectedLayerLoss}`,
    });
  } catch (error) {
    findings.push({
      rule: 'IN3',
      passed: false,
      detail: error instanceof Error ? error.message : String(error),
    });
  }
  const inside = quote.exposure.every((item) => item.coverageLimit <= item.replacementValue);
  findings.push({
    rule: 'IN2',
    passed: inside,
    detail: inside
      ? 'every exposure item covers no more than its replacement value'
      : 'an exposure item covers more than its replacement value',
  });
  return findings;
}

/**
 * The founding hard gate. A town that enables `outside-insurance-v1` must call this before it
 * opens; a failed finding names its rule and refuses the founding, never a warning.
 */
export function assertInsuranceGate(input: {
  readonly direct?: {
    readonly quote: DirectInsuranceQuote;
    readonly terms: OutsideInsuranceTerms;
    readonly state: DirectAuditInput;
  };
  readonly stopLoss?: {
    readonly quote: StopLossQuote;
    readonly terms: OutsideInsuranceTerms;
  };
}): void {
  const result = auditOutsideInsurance(input);
  if (result.passed) return;
  const failed = result.findings
    .filter((finding) => !finding.passed)
    .map((finding) => finding.rule);
  throw new Error(`insurance-gate-failed:${[...new Set(failed)].join(',')}`);
}

/** The whole gate: all findings for the quotes a definition will issue. */
export function auditOutsideInsurance(input: {
  readonly direct?: {
    readonly quote: DirectInsuranceQuote;
    readonly terms: OutsideInsuranceTerms;
    readonly state: DirectAuditInput;
  };
  readonly stopLoss?: {
    readonly quote: StopLossQuote;
    readonly terms: OutsideInsuranceTerms;
  };
}): { readonly findings: readonly InsuranceAuditFinding[]; readonly passed: boolean } {
  const findings = [
    ...(input.direct === undefined
      ? []
      : auditDirectCover(input.direct.quote, input.direct.terms, input.direct.state)),
    ...(input.stopLoss === undefined
      ? []
      : auditStopLossCover(input.stopLoss.quote, input.stopLoss.terms)),
  ];
  return { findings, passed: findings.every((finding) => finding.passed) };
}
