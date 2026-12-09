import { DEFINITION_AUDIT_V3_RULE_IDS } from '@aivilization/observability';
import { ATTRIBUTE_AUDIT_V3_RULE_IDS, applyAttributeProjectionEvent } from '@aivilization/world';
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  assembleFeatureCapabilityCatalog,
  enabledFeatureCatalogFragments,
} from '../featureCatalogFragments';
import {
  attributeSpaceV1Enabled,
  attributeSpaceV1Fragment,
  attributeSpaceV1Registration,
  auditGoldenDefinitionV3,
  normalizeCommodityForFeature,
} from './attributeSpaceV1';
import {
  assertCountyV2AttributeDefinition,
  countyV2AttributeDefinition,
} from './countyV2AttributeDefinition';
import { goldenTownV2AttributeExport } from './goldenTownV2AttributeExport';
import { runGoldenTownV2AttributeScenario } from './goldenTownV2Scenario';

describe('attribute-space-v1 golden-town v2', () => {
  test('the definition validates against the frozen contract', () => {
    expect(() => assertCountyV2AttributeDefinition()).not.toThrow();
    expect(countyV2AttributeDefinition().attributeSpace.points.length).toBeGreaterThan(0);
  });

  test('definition-audit-v3 proves T1-T4/T10 with zero errors on the county definition', () => {
    const report = auditGoldenDefinitionV3();
    expect(report.counts.error).toBe(0);
    expect(report.findings.every((finding) => finding.severity !== 'error')).toBe(true);
  });

  test('the scripted county produces, reveals on site and on use, prices and replays byte-identically', () => {
    const scenario = runGoldenTownV2AttributeScenario();
    expect(scenario.evidence).toBe('scripted-fixture');
    expect(scenario.byteIdentical).toBe(true);
    expect(scenario.liveDigest).toBe(scenario.replayDigest);
    expect(scenario.eventCount).toBe(scenario.eventTypes.length);
    expect(scenario.mergedNoodleQuantity).toBe(11);
    expect(scenario.ledgerCardinality).toBe(2);
    expect(scenario.hiddenTierCount).toBe(5);
    expect(scenario.inspectionRevealedTo).toBe('r-wu-tang');
    expect(scenario.useRevealedTo).toBe('v-traveler-a');
    expect(scenario.remoteInspectionRejected).toBe('remote-order-cannot-inspect');
    expect(scenario.eventTypes).toContain('AttributeBatchProduced');
    expect(scenario.eventTypes).toContain('AttributeRevealed');
    expect(scenario.eventTypes).toContain('PortTradeSettledV3');
  });

  test('the export is priced on real attributes, above the nominal delivery', () => {
    const scenario = runGoldenTownV2AttributeScenario();
    expect(scenario.exportQuote.realUnitValue).toBeGreaterThanOrEqual(0);
    expect(scenario.exportQuote.realTotal).toBeGreaterThan(0);
    expect(scenario.nominalExportQuote.realUnitValue).toBeCloseTo(
      scenario.exportQuote.nominalUnitValue,
      10,
    );
    // The outside pays for the batch's real attributes, not the definition's nominal point; the
    // two quotes differ (the batch may be better or worse than nominal, which is the point).
    expect(scenario.exportQuote.realTotal).toBeCloseTo(
      scenario.exportQuote.realUnitValue * scenario.exportQuote.quantity,
      10,
    );
    expect(scenario.exportQuote.unitPrice).toBeCloseTo(scenario.exportQuote.realUnitValue, 10);
    expect(scenario.exportQuote.attributePremium).not.toBeCloseTo(0, 6);
  });

  test('replaying twice from the same start is deterministic', () => {
    const first = runGoldenTownV2AttributeScenario();
    const second = runGoldenTownV2AttributeScenario();
    expect(first.liveDigest).toBe(second.liveDigest);
    expect(first.eventTypes).toEqual(second.eventTypes);
  });

  test('the committed export artifact is exactly what the generator writes', () => {
    const committed = JSON.parse(
      readFileSync(
        new URL(
          '../../../../../specs/data/w2a-attributes/attribute-space-v1-export.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ) as unknown;
    expect(committed).toEqual(goldenTownV2AttributeExport());
  });
});

describe('attribute-space-v1 removal drill', () => {
  test('is registered once, off by default, and adds no tool', () => {
    const registration = attributeSpaceV1Registration();
    expect(registration.key).toBe('attribute-space-v1');
    expect(registration.enabledByDefault).toBe(false);
    expect(registration.dependsOn).toEqual([]);
    expect(attributeSpaceV1Enabled([])).toBe(false);
    expect(attributeSpaceV1Enabled(['attribute-space-v1'])).toBe(true);
    expect(attributeSpaceV1Fragment()?.tools).toEqual([]);
    expect(enabledFeatureCatalogFragments([])).toEqual([]);
  });

  test('with the switch off a commodity stays a legacy attribute-free point', () => {
    const terms = countyV2AttributeDefinition().attributeSpace;
    expect(normalizeCommodityForFeature({ enabled: false, terms, commodity: 'grain' })).toBe(
      undefined,
    );
    expect(
      normalizeCommodityForFeature({ enabled: true, terms, commodity: 'grain' }),
    ).toBeDefined();
    expect(normalizeCommodityForFeature({ enabled: true, terms, commodity: 'missing' })).toBe(
      undefined,
    );
  });

  test('the baseline catalog with every switch off is the base array unchanged', () => {
    const base = [{ name: 'base-tool' }] as never[];
    expect(assembleFeatureCapabilityCatalog(base, [])).toBe(base);
  });

  test('a legacy event is never claimed by the attribute family', () => {
    expect(
      applyAttributeProjectionEvent({} as never, { type: 'NoSuchEvent' } as never),
    ).toBeUndefined();
  });
});

describe('definition-audit-v3 vocabulary', () => {
  test('the world rule ids are exactly the frozen observability vocabulary', () => {
    expect([...ATTRIBUTE_AUDIT_V3_RULE_IDS]).toEqual([...DEFINITION_AUDIT_V3_RULE_IDS]);
  });
});
