/**
 * The W3 record validators no scripted town commits a record for (W3.F review): hand fixtures,
 * each accepted, then swept one field at a time like the committed records (`w3ContractSweep`).
 */
import { describe, expect, test } from 'vitest';
import { COUNTY_TOWN_2024_V3_DEFINITION } from '@aivilization/content/countyTown2024V3';
import { sweepW3RecordValidators } from './w3ContractSweep';

const FIXTURES: readonly unknown[] = [
  {
    version: 'adjudicated-grant-v1',
    grantId: 'grant-admin-1',
    source: 'adjudicated',
    caseId: 'case-1',
    holderId: 'r1',
    scope: ['administer'],
    issuedAt: 10,
    endsWithCase: true,
  },
  {
    version: 'adjudicated-grant-v1',
    grantId: 'grant-owner-1',
    reason: 'insolvency-accepted',
    causedBy: 'case-1',
    suspendedAt: 10,
  },
  {
    version: 'court-custody-v1',
    custodyId: 'custody:case:1',
    balance: 120,
    inMoneySupply: true,
  },
  {
    version: 'court-custody-v1',
    outOfCirculationFactId: 'fact-1',
    returnFactId: 'fact-2',
    custodyId: 'custody:adjudication:1',
    amount: 120,
    readSideOnly: true,
  },
  {
    version: 'composite-invention-v1',
    maximumRecursiveDepth: 3,
    depthReturnFactor: 0.8,
    auditRules: ['T11', 'T12'],
  },
  {
    version: 'composite-invention-v1',
    processId: 'process-1',
    inputArtifactIds: ['a', 'b'],
    inputProductFamilies: ['f1', 'f2'],
    outputCommodity: 'thing',
    outputQuantity: 1,
    lawId: 'law-1',
  },
  COUNTY_TOWN_2024_V3_DEFINITION.w3!.publicDebt!,
];

describe('W3 record validators without a committed record', () => {
  test('hand fixtures are accepted and survive the one-field sweep', () => {
    const sweep = sweepW3RecordValidators(FIXTURES, 1);
    expect(sweep.crashes).toEqual([]);
    expect(sweep.matched).toEqual(
      expect.arrayContaining([
        'assertAdjudicatedGrant',
        'assertGrantSuspension',
        'assertCustodyMoneyReading',
        'assertCustodyReclassification',
        'assertCompositePricingTerms',
      ]),
    );
  });
});
