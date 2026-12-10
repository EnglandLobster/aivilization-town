/**
 * Every frozen W2a event type is translated by the observation ACL (integration wiring, batch 3).
 *
 * Track O authored the v3 translator before H/C/U/V appended their event types; this test drives
 * one scripted payload per `W2A_EVENT_TYPES` entry through `translateW2aEvent` and fails if any
 * type is dropped, so a full W2a journal has `untranslatedCount === 0`.
 */
import { describe, expect, test } from 'vitest';
import { W2A_EVENT_TYPES } from '@aivilization/world';
import { translateW2aEvent } from './v3';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** One minimal payload per type Track H/C/U/V appended, merged in the batch-3 integration. */
const ADDED: Readonly<Record<string, Record<string, unknown>>> = {
  PartnershipContributionTransferred: { enterpriseId: 'e-1', partnershipId: 'p-1', at: HOUR },
  PartnershipProfitDistributed: {
    enterpriseId: 'e-1',
    partnershipId: 'p-1',
    at: HOUR,
    total: 120,
    shares: [{ memberId: 'r-1', amount: 120 }],
  },
  ApprenticeshipAgreed: {
    apprenticeshipId: 'a-1',
    terms: { apprenticeId: 'r-1', industryTag: 'catering' },
    at: HOUR,
  },
  SkillTierPracticeV2Recorded: {
    residentId: 'r-1',
    industryTag: 'catering',
    hours: 8,
    accumulatedHours: 8,
    at: HOUR,
  },
  SkillTierCertificateV2Granted: {
    qualification: {
      residentId: 'r-1',
      industryTag: 'catering',
      tier: 'general',
      origin: 'practice',
      earnedAt: HOUR,
    },
    evidence: { residentId: 'r-1', tier: 'general', practiceHours: 1_200 },
  },
  VocationalTrainingCompleted: {
    sessionId: 'vt-1',
    classroomId: 'county-school',
    traineeId: 'r-1',
    industryTag: 'catering',
    tier: 'skilled',
    hours: 4,
    fee: 20,
    at: HOUR,
  },
  HouseholdDurableAcquired: {
    durableId: 'd-1',
    ownerId: 'r-1',
    at: HOUR,
    commodity: '棉衣',
    initialDurability: 100,
  },
  HouseholdDurableWorn: {
    durableId: 'd-1',
    ownerId: 'r-1',
    at: HOUR,
    wear: 5,
    remainingDurability: 95,
  },
  HouseholdDurableRepaired: {
    durableId: 'd-1',
    ownerId: 'r-1',
    at: HOUR,
    repaired: 2,
    remainingDurability: 97,
  },
  HouseholdDurableReplacementNeeded: {
    durableId: 'd-1',
    ownerId: 'r-1',
    at: HOUR,
    threshold: 20,
  },
  VisitorSpent: { visitorId: 'v-1', at: HOUR, amount: 30, sellerId: 'e-1', period: 'day-1' },
  TransferSchedulePosted: {
    scheduleId: 'pension-county-v2',
    kind: 'pension',
    beneficiaryId: 'r-1',
    period: 'pension-day-1',
    amount: 128,
    at: HOUR,
  },
  NetworkPeriodSettled: {
    carrier: 'electricity',
    periodStart: 0,
    periodEnd: DAY,
    produced: 100,
    purchased: 20,
    used: 110,
    loss: 10,
    outsideCost: 40,
  },
  NetworkOutsidePurchased: {
    carrier: 'water',
    at: HOUR,
    quantity: 10,
    amount: 25,
    counterpartyId: 'outside',
    period: 'day-1',
  },
  NetworkAssetChanged: { assetId: 'grid-1', at: HOUR, change: 'maintained', condition: 900 },
  MeterReadingRecorded: {
    meterId: 'm-1',
    connectionId: 'c-1',
    at: HOUR,
    reading: 42,
    readById: 'r-1',
    laborMs: 600_000,
  },
  WasteGenerated: {
    locationId: 'noodle-shop',
    at: HOUR,
    change: 'generated',
    commodity: 'slop',
    quantity: 2,
    source: 'consumption',
  },
  WasteProcessed: {
    locationId: 'noodle-shop',
    at: HOUR,
    change: 'processed',
    commodity: 'slop',
    quantity: 1,
  },
  EnvironmentFieldSourceRecorded: {
    locationId: 'noodle-shop',
    at: HOUR,
    kind: 'waste-pile',
    magnitude: 8,
    source: 'waste-pile',
  },
  EnvironmentExposureRecorded: {
    residentId: 'r-1',
    locationId: 'noodle-shop',
    at: HOUR,
    kind: 'pollution',
    dwellMs: 1_800_000,
    reading: 8,
    effect: 1,
    healthDelta: -1,
    sleepQualityDelta: 0,
  },
  SectorSubsidyRefused: {
    industryTag: 'catering',
    period: 'day-1',
    budgetAccountId: 'budget-agriculture',
    recipientId: 'e-1',
    requestedAmount: 50,
    available: 0,
    reason: 'budget-empty',
    at: HOUR,
  },
};

describe('W2a observation translation coverage', () => {
  test('every frozen W2a event type is translated, never counted as untranslated', () => {
    const missing: string[] = [];
    for (const type of W2A_EVENT_TYPES) {
      const payload = ADDED[type];
      if (payload === undefined) continue;
      const result = translateW2aEvent({ type, payload, at: HOUR, eventIndex: 1 });
      if (!result.recognized) missing.push(`not-recognized:${type}`);
      if (result.untranslated === true) missing.push(`untranslated:${type}`);
      if (result.facts.length === 0) missing.push(`no-fact:${type}`);
    }
    // Every type H/C/U/V appended has a payload here; the test fails if one is forgotten.
    expect(missing).toEqual([]);
    expect(Object.keys(ADDED).sort()).toEqual(
      [...W2A_EVENT_TYPES].filter((type) => ADDED[type] !== undefined).sort(),
    );
  });
});
