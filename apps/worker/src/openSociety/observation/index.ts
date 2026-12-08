/**
 * The one restricted read-side entry point: `@aivilization/worker/observation`.
 *
 * Write-side and resident-runtime modules may not import this subpath (`eslint.config.js`). It
 * publishes the neutral fact ACL, the live observer adapter and the `vitality-v1` analysis; the
 * main package barrel deliberately does not re-export them.
 */
export * from './facts';
export * from './live';
export {
  computeVitalityComparison,
  computeVitalityReport,
  VITALITY_INDICATOR_IDS,
  VITALITY_REPORT_VERSION,
  vitalityComparisonDigest,
  vitalityReportDigest,
  type VitalityBrainLedgerView,
  type VitalityComparisonReport,
  type VitalityComponent,
  type VitalityEmploymentPoint,
  type VitalityEmploymentSector,
  type VitalityEvidenceGrade,
  type VitalityIndicator,
  type VitalityIndicatorId,
  type VitalityInput,
  type VitalityMeasurement,
  type VitalityReport,
  type VitalityResidentDriven,
  type VitalitySource,
  type VitalityWealthPoint,
} from '@aivilization/observability';
