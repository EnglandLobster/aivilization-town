import { describe, expect, test } from 'vitest';
import { asAgentId, asEventId, asSimulationId } from '@aivilization/sim-core';
import type { AdjudicationDecision, AdjudicationTerms } from '@aivilization/authority';
import type { RegeneratingStockLaw } from '@aivilization/economy';
import { openNaturalStockLedger, EMPTY_METERED_ACCESS_LEDGER } from '@aivilization/premises';
import type { NaturalStockTerms, MeteredAccessTerms } from '@aivilization/premises';
import {
  applyWorldEvent,
  createWorldProjection,
  adjudicationPortForLedger,
  attestationPortForRecords,
  memberScopePortForTable,
  applyW2bAdjudicationEvent,
  applyW2bCommonsEvent,
  handleAdjudicationDecideCommand,
  handleAdjudicationEnforceCommand,
  handleAdjudicationNotifyCommand,
  handleAdjudicationOpenCommand,
  handleMeteredAccessLicenseCommand,
  handleMeteredAccessMeasureCommand,
  handleNaturalStockSettleCommand,
  naturalStockPortForLedger,
  readW2bProjection,
  type WorldEvent,
  type WorldProjection,
} from './index';

const terms: AdjudicationTerms = {
  version: 'escrow-adjudicator-v1',
  termsId: 'terms-1',
  escrowId: 'escrow-1',
  escrowKind: 'escrow-order',
  escrowAmount: 100,
  adjudicatorId: 'adj-1',
  partyIds: ['r-a', 'r-b'],
  consentCap: 100,
  hearingWindowMs: 100,
  appealWindowMs: 200,
  fee: 10,
};

const decision: AdjudicationDecision = {
  version: 'escrow-adjudicator-v1',
  adjudicationId: 'case-1',
  termsId: 'terms-1',
  status: 'decided',
  allocation: [
    { partyId: 'r-a', amount: 60 },
    { partyId: 'r-b', amount: 40 },
  ],
  fee: 10,
  decidedAt: 100,
};

const law: RegeneratingStockLaw = {
  version: 'regenerating-stock-v1',
  lawId: 'law-1',
  carryingCapacity: 100,
  criticalStock: 20,
  segments: [
    { fromStock: 20, dailyRecovery: 8 },
    { fromStock: 60, dailyRecovery: 4 },
  ],
  maxDailyEffortYield: 3,
};

const naturalStockTerms: NaturalStockTerms = {
  version: 'regenerating-stock-v1',
  bindings: [
    {
      version: 'regenerating-stock-v1',
      parcelId: 'pond-1',
      commodity: 'commodity-a',
      lawId: 'law-1',
      openingStock: 90,
    },
  ],
};

const accessTerms: MeteredAccessTerms = {
  version: 'metered-access-v1',
  defaultQuota: 30,
  defaultDeposit: 50,
  measurementPeriodDays: 30,
};

function world(): WorldProjection {
  return createWorldProjection({
    moneySupply: 100,
    agents: ['r-a', 'r-b', 'adj-1', 'r-harvester'].map((id) => ({
      agentId: asAgentId(id),
      physiology: { energy: 100, satiety: 100, health: 100 },
      educationScore: 0,
      balance: id === 'adj-1' || id === 'r-harvester' ? 0 : 50,
      residentialTier: 1,
      job: null,
      inventory: {},
    })),
  });
}

const balances = (projection: WorldProjection): number =>
  Object.values(projection.agents).reduce((sum, agent) => sum + agent.balance, 0);

describe('W2b adjudication handler and applier', () => {
  test('a legacy projection has no W2b sidecar and every W2b family ignores a foreign event', () => {
    const projection = world();
    expect(readW2bProjection(projection)).toBeUndefined();
    const before = JSON.stringify(projection);
    const foreign = { type: 'NoSuchEvent' } as unknown as WorldEvent;
    expect(applyW2bAdjudicationEvent(projection, foreign)).toBeUndefined();
    expect(applyW2bCommonsEvent(projection, foreign)).toBeUndefined();
    expect(JSON.stringify(projection)).toBe(before);
    const attestationEvent = {
      id: asEventId('info-1'),
      simulationId: asSimulationId('sim'),
      type: 'AttestationIssued',
      occurredAt: 0,
      sequence: 1,
      payload: {
        attestationId: 'a-1',
        issuerId: 'r-a',
        subjectId: 'r-b',
        polarity: 'positive',
        factRefs: [],
        adjudicationIds: [],
        issuedAt: 0,
      },
    } as WorldEvent;
    expect(applyWorldEvent(projection, attestationEvent)).toEqual(projection);
  });

  test('the attestation and member-scope ports answer from committed records', () => {
    const attestations = attestationPortForRecords({
      'a-1': {
        exists: true,
        revoked: true,
        issuerId: 'r-a',
        subjectId: 'r-b',
        polarity: 'negative',
      },
    });
    expect(attestations.resolve('a-1')).toMatchObject({ exists: true, revoked: true });
    expect(attestations.resolve('missing')).toBeUndefined();
    const members = memberScopePortForTable({ 'org-1': ['r-a'] });
    expect(members.isMember({ subjectId: 'org-1', residentId: 'r-a', at: 0 })).toBe(true);
    expect(members.isMember({ subjectId: 'org-1', residentId: 'r-c', at: 0 })).toBe(false);
  });

  test('the decision pays the parties and the fee without minting; the port reads it', () => {
    let projection = world();
    let ledger: Parameters<typeof handleAdjudicationNotifyCommand>[0]['ledger'] = {};
    const opened = handleAdjudicationOpenCommand({
      command: {
        id: 'cmd-open',
        simulationId: 'sim',
        issuedAt: 0,
        actorId: 'r-a',
        nextSequence: 1,
        adjudicationId: 'case-1',
      },
      terms,
      ledger,
    });
    if (opened.status !== 'accepted') throw new Error(opened.reason);
    projection = applyWorldEvent(projection, opened.event);
    ledger = {
      'case-1': {
        termsId: 'terms-1',
        escrowId: 'escrow-1',
        escrowAmount: 100,
        adjudicatorId: 'adj-1',
        consentCap: 100,
        partyIds: ['r-a', 'r-b'],
        status: 'opened',
        openedBy: 'r-a',
        openedAt: 0,
      },
    };
    const notified = handleAdjudicationNotifyCommand({
      command: {
        id: 'cmd-notify',
        simulationId: 'sim',
        issuedAt: 0,
        actorId: 'r-a',
        nextSequence: 2,
        adjudicationId: 'case-1',
      },
      ledger,
    });
    if (notified.status !== 'accepted') throw new Error(notified.reason);
    projection = applyWorldEvent(projection, notified.event);
    ledger = { ...ledger, 'case-1': { ...ledger['case-1']!, status: 'notified', notifiedAt: 0 } };
    const decided = handleAdjudicationDecideCommand({
      command: {
        id: 'cmd-decide',
        simulationId: 'sim',
        issuedAt: 100,
        actorId: 'adj-1',
        nextSequence: 3,
        adjudicationId: 'case-1',
      },
      ledger,
      decision,
      hearingWindowMs: 100,
    });
    if (decided.status !== 'accepted') throw new Error(decided.reason);
    projection = applyWorldEvent(projection, decided.event);
    expect(adjudicationPortForLedger(ledger).isFrozen('case-1')).toBe(false);
    // The escrow was already funded out of the parties before enforcement; the payouts return it.
    const beforePayout = balances(projection);
    const enforced = handleAdjudicationEnforceCommand({
      command: {
        id: 'cmd-enforce',
        simulationId: 'sim',
        issuedAt: 300,
        actorId: 'r-a',
        nextSequence: 4,
        adjudicationId: 'case-1',
      },
      ledger: {
        ...ledger,
        'case-1': { ...ledger['case-1']!, status: 'decided', decidedAt: 100, decision },
      },
      appealWindowMs: 200,
    });
    if (enforced.status !== 'accepted') throw new Error(enforced.reason);
    projection = applyWorldEvent(projection, enforced.event);
    expect(balances(projection)).toBe(beforePayout + 100);
    expect(projection.moneySupply).toBe(200);
    expect(projection.agents['r-a']?.balance).toBe(100);
    expect(projection.agents['r-b']?.balance).toBe(90);
    expect(projection.agents['adj-1']?.balance).toBe(10);
    expect(readW2bProjection(projection)?.adjudications?.['case-1']?.enforced).toBe(true);
  });
});

describe('W2b commons handler and applier', () => {
  test('a harvest moves real stock into real inventory and a metered excess is measured only', () => {
    let projection = world();
    let ledger = openNaturalStockLedger(naturalStockTerms);
    const settled = handleNaturalStockSettleCommand({
      command: {
        id: 'cmd-settle',
        simulationId: 'sim',
        issuedAt: 10,
        actorId: asAgentId('r-harvester'),
        nextSequence: 1,
      },
      ledger,
      law,
      parcelId: 'pond-1',
      commodity: 'commodity-a',
      days: 3,
      harvestByDay: [4, 0, 4],
    });
    if (settled.status !== 'accepted') throw new Error(settled.reason);
    for (const event of settled.events) projection = applyWorldEvent(projection, event);
    ledger = {
      ...ledger,
      'pond-1/commodity-a': { ...ledger['pond-1/commodity-a']!, stock: 94 },
    };
    expect(projection.agents['r-harvester']?.inventory['commodity-a']).toBe(8);
    expect(naturalStockPortForLedger(ledger).stockAt('pond-1', 'commodity-a')).toBe(94);
    expect(readW2bProjection(projection)?.commons?.stock['pond-1/commodity-a']?.stock).toBe(94);

    const licensed = handleMeteredAccessLicenseCommand({
      command: {
        id: 'cmd-license',
        simulationId: 'sim',
        issuedAt: 11,
        actorId: asAgentId('r-a'),
        nextSequence: 2,
      },
      ledger: EMPTY_METERED_ACCESS_LEDGER,
      terms: accessTerms,
      license: {
        version: 'metered-access-v1',
        licenseId: 'license-1',
        parcelId: 'pond-1',
        holderId: 'r-a',
        quota: 30,
        fee: 5,
        deposit: 50,
        adjudicationTermsId: 'terms-deposit',
        from: 0,
        to: 100,
      },
    });
    if (licensed.status !== 'accepted') throw new Error(licensed.reason);
    const measured = handleMeteredAccessMeasureCommand({
      command: {
        id: 'cmd-measure',
        simulationId: 'sim',
        issuedAt: 12,
        actorId: asAgentId('r-a'),
        nextSequence: 3,
      },
      ledger: {
        licenses: {
          'license-1': {
            version: 'metered-access-v1',
            licenseId: 'license-1',
            parcelId: 'pond-1',
            holderId: 'r-a',
            quota: 30,
            fee: 5,
            deposit: 50,
            adjudicationTermsId: 'terms-deposit',
            from: 0,
            to: 100,
          },
        },
        measurements: {},
      },
      measurement: {
        version: 'metered-access-v1',
        licenseId: 'license-1',
        measuredQuantity: 45,
        at: 12,
      },
    });
    if (measured.status !== 'accepted') throw new Error(measured.reason);
    const event = measured.events[0];
    if (event?.type !== 'MeteredAccessMeasured') throw new Error('wrong measurement event');
    expect(event.payload.overQuota).toBe(true);
    expect(Object.keys(event.payload)).toEqual(['measurement', 'overQuota']);
  });
});
