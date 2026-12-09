import { describe, expect, test } from 'vitest';
import type { AttributeSpaceTerms, HedonicPricing } from '@aivilization/economy';
import type { CombinationLaw } from '@aivilization/materials';
import { attributeLawWithinConservation, evaluateCombinationLaw } from '@aivilization/materials';
import {
  ATTRIBUTE_AUDIT_V3_RULE_IDS,
  attributeAuditPassed,
  auditAttributeSpaceV3,
  formatAttributeAuditV3Report,
  isAttributeAuditV3RuleId,
  lawInputCommodities,
  type AttributeAuditV3Input,
} from './definitionAuditV3';

const attributeSpace: AttributeSpaceTerms = {
  version: 'attribute-space-v1',
  dimensions: [
    { id: 'mass', kind: 'extensive', min: 0, max: 10 },
    { id: 'taste', kind: 'intensive', min: 0, max: 1 },
    { id: 'quality', kind: 'intensive', min: 0, max: 1 },
  ],
  points: [
    { commodity: 'ore', coordinates: { mass: 8, taste: 0.2, quality: 0.5 } },
    { commodity: 'powder', coordinates: { mass: 6, taste: 0.6, quality: 0.5 } },
    { commodity: 'cake', coordinates: { mass: 4, taste: 0.9, quality: 0.5 } },
  ],
};

const hedonicPricing: HedonicPricing = {
  version: 'hedonic-pricing-v1',
  base: 2,
  terms: [
    { dimensionId: 'mass', weight: 1 },
    { dimensionId: 'taste', weight: 6 },
    { dimensionId: 'quality', weight: 2 },
  ],
  saturation: 10,
};

const law = (lawId: string, output: string, input: string): CombinationLaw => ({
  version: 'combination-law-v1',
  lawId,
  outputCommodity: output,
  primitives: [{ kind: 'weighted', inputIds: [input], weights: [1] }],
  extensiveAttributeIds: ['mass'],
  intensiveAttributeIds: ['taste', 'quality'],
  technique: { knobId: `${lawId}-knob`, value: 0.5, min: 0, max: 1 },
  hiddenParameterSlot: 'definition-seed-v1',
  masterySlot: 'tier-nominal-v1',
});

const input = (overrides: Partial<AttributeAuditV3Input> = {}): AttributeAuditV3Input => ({
  attributeSpace,
  hedonicPricing,
  combinationLaws: [law('grind', 'powder', 'ore'), law('bake', 'cake', 'powder')],
  inputPrices: { ore: 20, powder: 25, cake: 35 },
  consumerTypes: [
    { consumerTypeId: 'heavy', weights: { mass: 1 } },
    { consumerTypeId: 'tasty', weights: { taste: 1 } },
  ],
  independentDemandCommodities: ['powder', 'cake'],
  renewalDemand: { ore: 1, powder: 1, cake: 1 },
  ...overrides,
});

describe('definition-audit-v3', () => {
  test('accepts a chain that is not single-step profitable and has no dominant point', () => {
    const report = auditAttributeSpaceV3(input());
    expect(report.counts.error).toBe(0);
    expect(attributeAuditPassed(report)).toBe(true);
    expect(report.version).toBe('definition-audit-v3');
    expect(report.definition.laws).toBe(2);
    expect(isAttributeAuditV3RuleId('law-no-arbitrage')).toBe(true);
  });

  test('T1 rejects a profitable single step and an underpriced intermediate', () => {
    const profitable = auditAttributeSpaceV3(
      input({ inputPrices: { ore: 1, powder: 1, cake: 1 } }),
    );
    expect(profitable.findings.some((finding) => finding.ruleId === 'law-no-arbitrage')).toBe(true);
    expect(
      profitable.findings.some((finding) => finding.detail.includes('underpriced-input')),
    ).toBe(true);
  });

  test('T1 rejects a cross-step exploit even when each single step looks unprofitable', () => {
    // `powder` is priced below its own hedonic value: buy it cheap, bake, sell the cake.
    const report = auditAttributeSpaceV3(input({ inputPrices: { ore: 20, powder: 3, cake: 35 } }));
    expect(
      report.findings.some(
        (finding) =>
          finding.ruleId === 'law-no-arbitrage' &&
          finding.detail.startsWith('underpriced-input:powder'),
      ),
    ).toBe(true);
  });

  test('T1 checks every reachable setting, not just the nominal one', () => {
    // At the nominal setting the grind step is not profitable (12.2 <= 12.5); at the technique and
    // hidden-parameter endpoints the intensive coordinates rise above the same input cost.
    const report = auditAttributeSpaceV3(
      input({ inputPrices: { ore: 12.5, powder: 25, cake: 35 } }),
    );
    const profitable = report.findings.find(
      (finding) =>
        finding.ruleId === 'law-no-arbitrage' && finding.detail.startsWith('step-profitable'),
    );
    expect(profitable?.subject).toBe('grind');
    expect(profitable?.detail).toContain('setting=');
  });

  test('T3 rejects an intermediate without independent demand', () => {
    const report = auditAttributeSpaceV3(input({ independentDemandCommodities: ['cake'] }));
    expect(
      report.findings.some(
        (finding) => finding.ruleId === 'stepping-stone-demand' && finding.subject === 'powder',
      ),
    ).toBe(true);
  });

  test('T4 rejects a point that is best for every consumer type', () => {
    const report = auditAttributeSpaceV3(
      input({
        consumerTypes: [
          { consumerTypeId: 'a', weights: { mass: 1 } },
          { consumerTypeId: 'b', weights: { mass: 2 } },
        ],
      }),
    );
    expect(
      report.findings.some(
        (finding) => finding.ruleId === 'no-dominant-point' && finding.subject === 'ore',
      ),
    ).toBe(true);
  });

  test('T4 notes when fewer than two consumer types make the check vacuous', () => {
    const report = auditAttributeSpaceV3(
      input({ consumerTypes: [{ consumerTypeId: 'only', weights: { mass: 1 } }] }),
    );
    expect(report.counts.info).toBeGreaterThan(0);
  });

  test('T10 rejects a produced good whose renewal demand is zero', () => {
    const report = auditAttributeSpaceV3(input({ renewalDemand: { ore: 1, powder: 0, cake: 1 } }));
    expect(
      report.findings.some(
        (finding) => finding.ruleId === 'destruction-and-renewal' && finding.subject === 'powder',
      ),
    ).toBe(true);
  });

  test('attribute-bounds reports an out-of-bounds point without throwing', () => {
    const report = auditAttributeSpaceV3(
      input({
        attributeSpace: {
          ...attributeSpace,
          points: [
            { commodity: 'ore', coordinates: { mass: 99, taste: 0.2, quality: 0.5 } },
            ...attributeSpace.points.slice(1),
          ],
        },
      }),
    );
    expect(report.findings.some((finding) => finding.ruleId === 'attribute-bounds')).toBe(true);
  });

  test('T2 witness independently detects an extensive over-input evaluation', () => {
    const grind = law('grind', 'powder', 'ore');
    const evaluation = evaluateCombinationLaw({
      law: grind,
      dimensions: attributeSpace.dimensions,
      inputs: [
        { commodity: 'ore', quantity: 1, coordinates: { mass: 8, taste: 0.2, quality: 0.5 } },
      ],
      quantity: 1,
    });
    expect(attributeLawWithinConservation(grind, attributeSpace.dimensions, evaluation).ok).toBe(
      true,
    );
    const forged = { ...evaluation, quantity: 100 };
    const witness = attributeLawWithinConservation(grind, attributeSpace.dimensions, forged);
    expect(witness.ok).toBe(false);
    expect(witness.detail).toContain('extensive-over-input');
  });

  test('the report is deterministic and formats every finding', () => {
    const first = auditAttributeSpaceV3(input());
    const second = auditAttributeSpaceV3(input());
    expect(first.digest).toBe(second.digest);
    expect(formatAttributeAuditV3Report(first)).toContain('definition-audit-v3');
    expect(lawInputCommodities(law('grind', 'powder', 'ore'))).toEqual(['ore']);
    expect(ATTRIBUTE_AUDIT_V3_RULE_IDS).toHaveLength(8);
  });
});
