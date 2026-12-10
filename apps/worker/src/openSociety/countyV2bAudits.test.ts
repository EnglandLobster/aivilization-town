/**
 * `county-town-2024-v2b` founding gates (W2b closing): definition-audit-v2 and the attribute
 * space's definition-audit-v3 with zero errors, the outside-insurance gate IN1–IN3 on quotes priced
 * from the definition's own hazard and loss clauses, and the research landscape audits T5–T9 on the
 * definition's own research clauses. Evidence `脚本`: static proofs over the definition data.
 */
import { describe, expect, test } from 'vitest';
import {
  assertInsuranceGate,
  quoteDirectCover,
  quoteStopLoss,
  type InsuranceSeverityShare,
} from '@aivilization/economy';
import {
  COUNTY_V2_CONSUMER_TYPES,
  COUNTY_V2_GOOD_SPECS,
  COUNTY_V2_INDEPENDENT_DEMAND,
  COUNTY_V2_RENEWAL_DEMAND,
} from '@aivilization/content/countyTown2024V2';
import {
  COUNTY_TOWN_2024_V2B_DEFINITION,
  countyTownV2bDefinitionFor,
} from '@aivilization/content/countyTown2024V2b';
import {
  assertTownDefinition,
  auditAttributeSpaceV3,
  auditTownDefinitionV2,
} from '@aivilization/world';
import { auditResearchLandscape } from './research/researchAudit';

const DAY = 86_400_000;

describe('county-town-2024-v2b founding gates', () => {
  test('definition-audit-v2 and -v3 report zero errors for both arms and both sizes', () => {
    for (const n of [150, 300] as const)
      for (const contactBook of [true, false]) {
        const definition = countyTownV2bDefinitionFor(n, 'audit-seed', { contactBook });
        expect(() => assertTownDefinition(definition)).not.toThrow();
        const v2 = auditTownDefinitionV2({ definition });
        expect(v2.gate.declared).toBe(true);
        expect(v2.counts.error, `${n}/${contactBook}`).toBe(0);
      }
    const w2 = COUNTY_TOWN_2024_V2B_DEFINITION.w2!;
    const v3 = auditAttributeSpaceV3({
      attributeSpace: w2.attributeSpace,
      hedonicPricing: w2.hedonicPricing,
      combinationLaws: w2.combinationLaws,
      inputPrices: Object.fromEntries(
        COUNTY_V2_GOOD_SPECS.map((spec) => [spec.name, spec.referencePrice]),
      ),
      consumerTypes: [...COUNTY_V2_CONSUMER_TYPES],
      independentDemandCommodities: [...COUNTY_V2_INDEPENDENT_DEMAND],
      renewalDemand: COUNTY_V2_RENEWAL_DEMAND,
    });
    expect(v3.findings.filter((finding) => finding.severity === 'error')).toEqual([]);
  }, 120_000);

  test('IN1–IN3 pass on quotes priced from the definition’s hazard and loss clauses', () => {
    const w2b = COUNTY_TOWN_2024_V2B_DEFINITION.w2b!;
    const insurance = w2b.insurance!;
    const fire = w2b.hazard!.fire;
    const shares = w2b.loss!.severitySharePpm ?? {};
    const severity: InsuranceSeverityShare[] = fire.severity.map((band) => ({
      band: band.band,
      weightPpm: band.weightPpm,
      damageSharePpm: shares[band.band] ?? 1_000_000,
    }));
    expect(insurance.auditRules).toEqual(['IN1', 'IN2', 'IN3']);
    const direct = quoteDirectCover({
      terms: insurance,
      quoteId: 'gate-direct',
      subjectId: 'parcel-e-noodle-shop',
      coverageId: 'fire',
      termStart: 0,
      termEnd: 30 * DAY,
      replacementValue: 50_000,
      worstStateRatePpm: fire.maxRatePpm,
      severity,
    });
    const layer = quoteStopLoss({
      terms: insurance,
      quoteId: 'gate-layer',
      cedentId: 'noodle-shop',
      attachment: 1_000,
      limit: 20_000,
      exposure: [
        { subjectId: 'parcel-e-noodle-shop', coverageLimit: 20_000, replacementValue: 50_000 },
        { subjectId: 'parcel-e-mill', coverageLimit: 20_000, replacementValue: 40_000 },
      ],
      termDays: 30,
      worstStateRatePpmBySubject: {
        'parcel-e-noodle-shop': fire.maxRatePpm,
        'parcel-e-mill': fire.maxRatePpm,
      },
      severity,
    });
    expect(() =>
      assertInsuranceGate({
        direct: {
          quote: direct,
          terms: insurance,
          state: {
            reachableRatePpm: [fire.minRatePpm, fire.baseRatePpm, fire.maxRatePpm],
            termDays: 30,
            severity,
          },
        },
        stopLoss: { quote: layer, terms: insurance },
      }),
    ).not.toThrow();
  });

  test('T5–T9 pass on the definition’s research clauses', () => {
    const w2b = COUNTY_TOWN_2024_V2B_DEFINITION.w2b!;
    const roughness = w2b.researchTrials!.landscapeRoughness;
    const registry = w2b.information!['invention-registry-v1'] as {
      readonly calibrationDiscoveries: number;
    };
    expect(w2b.researchTrials!.auditRules).toEqual(['T5', 'T6', 'T7', 'T8', 'T9']);
    const results = auditResearchLandscape(
      {
        roughnessMin: roughness / 2,
        roughnessMax: roughness * 1.25,
        minimumDiscoveries: registry.calibrationDiscoveries,
        budgets: [20, 40, 80],
      },
      COUNTY_TOWN_2024_V2B_DEFINITION.id,
    );
    expect(results.map((result) => result.rule)).toEqual(['T5', 'T6', 'T7', 'T8', 'T9']);
    expect(results.filter((result) => !result.ok)).toEqual([]);
  });
});
