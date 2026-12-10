/**
 * `society-report-v1`: the monthly observer report (RFC W2b §4 D4).
 *
 * A report is read-side only. It is computed from `observation-facts-v4` for one month and has
 * exactly seven sections in a frozen order; a section whose feature is off says so honestly. It
 * never enters a resident context, a tool, a notice or any rule, and it is not an optimisation
 * target for calibration or acceptance.
 *
 * Types, version constants and structural validators only.
 */

export const SOCIETY_REPORT_VERSION = 'society-report-v1' as const;
export type SocietyReportVersion = typeof SOCIETY_REPORT_VERSION;

/** The seven MER-style section ids, in publication order. */
export const SOCIETY_REPORT_SECTION_IDS = [
  'sources-and-uses',
  'production-and-destruction',
  'knowledge',
  'organization',
  'niches',
  'attention',
  'institutions',
] as const;
export type SocietyReportSectionId = (typeof SOCIETY_REPORT_SECTION_IDS)[number];

export type SocietyReportSection = {
  readonly id: SocietyReportSectionId;
  /** False when the facts the section needs are off in this town; the report says so. */
  readonly available: boolean;
  readonly note?: string;
};

export type SocietyReport = {
  readonly version: typeof SOCIETY_REPORT_VERSION;
  readonly period: string;
  readonly generatedAt: number;
  readonly sections: readonly SocietyReportSection[];
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !isArrayOf(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** Throws `invalid-society-report:<detail>`. */
export function assertSocietyReport(report: SocietyReport): void {
  if (!isRecord(report)) throw new Error('invalid-society-report:shape');
  if (report.version !== SOCIETY_REPORT_VERSION) throw new Error('invalid-society-report:version');
  if (!isName(report.period)) throw new Error('invalid-society-report:period');
  if (
    typeof report.generatedAt !== 'number' ||
    !Number.isSafeInteger(report.generatedAt) ||
    report.generatedAt < 0
  )
    throw new Error('invalid-society-report:generated-at');
  if (!isArrayOf(report.sections) || report.sections.length !== SOCIETY_REPORT_SECTION_IDS.length)
    throw new Error('invalid-society-report:sections');
  for (const [index, section] of report.sections.entries()) {
    if (!isRecord(section)) throw new Error(`invalid-society-report:section:${index}`);
    if (section.id !== SOCIETY_REPORT_SECTION_IDS[index])
      throw new Error(`invalid-society-report:section-order:${index}`);
    if (typeof section.available !== 'boolean')
      throw new Error(`invalid-society-report:available:${index}`);
    if (section.note !== undefined && typeof section.note !== 'string')
      throw new Error(`invalid-society-report:note:${index}`);
  }
}

/** Runtime defence keeps a typed array typed: `Array.isArray` alone widens to `any[]`. */
function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}
