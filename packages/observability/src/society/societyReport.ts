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
  /** The hand-computable figures behind the section (additive W2b field). */
  readonly figures?: Readonly<Record<string, number>>;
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
    if (section.figures !== undefined) {
      if (typeof section.figures !== 'object' || section.figures === null)
        throw new Error(`invalid-society-report:figures:${index}`);
      for (const [key, value] of Object.entries(section.figures))
        if (!/^[a-z][a-z0-9-]*$/.test(key) || typeof value !== 'number' || !Number.isFinite(value))
          throw new Error(`invalid-society-report:figure:${index}:${key}`);
    }
  }
}

/** Runtime defence keeps a typed array typed: `Array.isArray` alone widens to `any[]`. */
function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}

/* -------------------------------------------------------------------------------------------------
 * The monthly builder (Track M1). It is a pure fold over `observation-facts-v4`; it never reads the
 * town, the clock or the write side, and the result is not part of any resident context or rule.
 * ----------------------------------------------------------------------------------------------- */

import type { ObservationFactV4 } from './observationFactsV4';

export type SocietyReportInput = {
  readonly period: string;
  readonly generatedAt: number;
  readonly window: { readonly from: number; readonly to: number };
  readonly facts: readonly ObservationFactV4[];
  /** The feature keys this town has explicitly enabled; an absent key is reported as off. */
  readonly enabledFeatures: readonly string[];
};

type FactRecord = Readonly<Record<string, unknown>>;

const asRecord = (fact: ObservationFactV4): FactRecord => fact;

const numberField = (fact: ObservationFactV4, key: string): number => {
  const value = asRecord(fact)[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
};

const stringField = (fact: ObservationFactV4, key: string): string | undefined => {
  const value = asRecord(fact)[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
};

const count = (facts: readonly ObservationFactV4[], kind: string): number =>
  facts.filter((fact) => fact.kind === kind).length;

const sum = (facts: readonly ObservationFactV4[], kind: string, key = 'amount'): number =>
  facts
    .filter((fact) => fact.kind === kind)
    .reduce((total, fact) => total + numberField(fact, key), 0);

function sectionFor(
  id: SocietyReportSectionId,
  input: SocietyReportInput,
  enabled: ReadonlySet<string>,
  facts: readonly ObservationFactV4[],
): SocietyReportSection {
  switch (id) {
    case 'sources-and-uses': {
      let inflow = 0;
      let outflow = 0;
      let flows = 0;
      for (const fact of facts) {
        if (fact.kind !== 'boundary-flow') continue;
        flows += 1;
        const amount = numberField(fact, 'amount');
        if (stringField(fact, 'direction') === 'in') inflow += amount;
        else outflow += amount;
      }
      return {
        id,
        available: true,
        figures: { inflow, outflow, net: inflow - outflow, flows },
      };
    }
    case 'production-and-destruction': {
      const available = enabled.has('loss-facts-v1');
      if (!available)
        return { id, available: false, note: 'feature-off:loss-facts-v1', figures: {} };
      return {
        id,
        available: true,
        figures: {
          'output-quantity': sum(facts, 'process-output', 'quantity'),
          'loss-count': count(facts, 'loss'),
          'loss-value': sum(facts, 'loss'),
          'waste-quantity': sum(facts, 'waste', 'quantity'),
          'spoilage-quantity': sum(facts, 'spoilage', 'quantity'),
        },
      };
    }
    case 'knowledge': {
      const available =
        enabled.has('invention-registry-v1') ||
        enabled.has('knowledge-transfer-v1') ||
        enabled.has('product-registry-v1') ||
        enabled.has('transformation-laws-v1');
      if (!available)
        return {
          id,
          available: false,
          note: 'feature-off:invention-registry-v1,knowledge-transfer-v1,product-registry-v1,transformation-laws-v1',
          figures: {},
        };
      const artifacts = new Set<string>();
      for (const fact of facts)
        if (fact.kind === 'invention') {
          const artifactId = stringField(fact, 'artifactId');
          if (artifactId !== undefined) artifacts.add(artifactId);
        }
      return {
        id,
        available: true,
        figures: {
          registrations: count(facts, 'invention'),
          artifacts: artifacts.size,
          transfers: count(facts, 'knowledge-transfer'),
          trials: count(facts, 'research-trial'),
        },
      };
    }
    case 'organization':
      return {
        id,
        available: true,
        figures: {
          'enterprise-events': count(facts, 'enterprise-lifecycle'),
          partnerships: count(facts, 'partnership'),
          charters: count(facts, 'charter'),
          guarantees: count(facts, 'guarantee'),
          'service-events': count(facts, 'service-order'),
        },
      };
    case 'niches': {
      const residents = new Set<string>();
      const places = new Set<string>();
      for (const fact of facts) {
        const residentId = stringField(fact, 'residentId');
        if (residentId !== undefined) residents.add(residentId);
        const placeId = stringField(fact, 'placeId') ?? stringField(fact, 'locationId');
        if (placeId !== undefined) places.add(placeId);
      }
      return {
        id,
        available: true,
        figures: {
          'employment-events': count(facts, 'employment-change'),
          'skill-tier-events': count(facts, 'skill-tier'),
          'distinct-residents': residents.size,
          'distinct-places': places.size,
        },
      };
    }
    case 'attention': {
      const rejected = facts.filter(
        (fact) => fact.kind === 'contact' && stringField(fact, 'change') === 'rejected',
      ).length;
      const optional = ['contact-book-v1', 'place-notices-v1', 'encounter-recall-v1'].filter(
        (key) => !enabled.has(key),
      );
      return {
        id,
        available: true,
        ...(optional.length === 0 ? {} : { note: `feature-off:${optional.join(',')}` }),
        figures: {
          'in-person': count(facts, 'in-person-speech'),
          messages: count(facts, 'direct-message'),
          interrupts: count(facts, 'interrupt'),
          'contact-rejected': rejected,
          proposals: count(facts, 'proposal'),
          votes: count(facts, 'vote'),
        },
      };
    }
    case 'institutions': {
      const optional = ['attestations-v1', 'scoped-visibility-v1'].filter(
        (key) => !enabled.has(key),
      );
      return {
        id,
        available: true,
        ...(optional.length === 0 ? {} : { note: `feature-off:${optional.join(',')}` }),
        figures: {
          charters: count(facts, 'charter'),
          attestations: count(facts, 'attestation'),
          'metered-access': count(facts, 'metered-access'),
          publications: count(facts, 'statistics-publication'),
        },
      };
    }
  }
}

/**
 * Builds the seven-section monthly report. Facts outside the month are ignored; sections whose
 * mechanism is off say so instead of publishing a zero that would read as a real measurement.
 */
export function buildSocietyReport(input: SocietyReportInput): SocietyReport {
  if (input.window.to < input.window.from) throw new Error('invalid-society-report:window');
  const enabled = new Set(input.enabledFeatures);
  const facts = input.facts.filter(
    (fact) => fact.simulationTime >= input.window.from && fact.simulationTime <= input.window.to,
  );
  const report: SocietyReport = {
    version: SOCIETY_REPORT_VERSION,
    period: input.period,
    generatedAt: input.generatedAt,
    sections: SOCIETY_REPORT_SECTION_IDS.map((id) => sectionFor(id, input, enabled, facts)),
  };
  assertSocietyReport(report);
  return report;
}
