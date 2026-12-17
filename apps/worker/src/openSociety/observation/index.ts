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
  type VitalityBrainLedgerView,
  type VitalityEmploymentPoint,
  type VitalityEmploymentSector,
  type VitalityInput,
  type VitalityResidentDriven,
  type VitalityWealthPoint,
} from '@aivilization/observability/vitality';
export {
  VITALITY_INDICATOR_IDS,
  VITALITY_REPORT_VERSION,
  vitalityComparisonDigest,
  vitalityReportDigest,
  type ResidentLens,
  type TownPerspectives,
  type WitnessLine,
  type VitalityComponent,
  type VitalityComparisonReport,
  type VitalityEvidenceGrade,
  type VitalityIndicator,
  type VitalityIndicatorId,
  type VitalityMeasurement,
  type VitalityReport,
  type VitalitySource,
} from '@aivilization/observability';
