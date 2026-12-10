import { describe, expect, test } from 'vitest';
import { applyW3CityEvent } from './w3CityApplier';
import { applyW3InstitutionEvent } from './w3InstitutionApplier';
import { applyW3PropertyEvent } from './w3PropertyApplier';
import { assertW3Terms, isW3Name, w3NamedGoods, type W3Terms } from './w3Terms';
import { createW3PortDoubles } from './w3Ports';
import { applyRegisteredWorldEvent, registeredWorldEventAppliers } from './worldAppliers';
import type { WorldProjection } from './projection';
import type { WorldEvent } from './events';

const terms = (): W3Terms => ({
  custody: { version: 'court-custody-v1', auctionStepBps: 1_000, minimumListingWindowMs: 1 },
  claims: { version: 'transferable-claims-v1', registerAssignments: true },
  constructionLedger: { version: 'built-stock-process-v1', maximumWasteBps: 500 },
});

describe('W3 definition part', () => {
  test('accepts an empty part and the frozen clauses', () => {
    expect(() => assertW3Terms({})).not.toThrow();
    expect(() => assertW3Terms(terms())).not.toThrow();
    expect(w3NamedGoods(terms())).toEqual([]);
    expect(isW3Name('district-old-town-center')).toBe(true);
    expect(isW3Name(' ')).toBe(false);
  });

  test('rejects an unknown key and a broken clause', () => {
    expect(() => assertW3Terms({ ...terms(), extra: true } as never)).toThrow('unknown');
    expect(() =>
      assertW3Terms({
        custody: { version: 'court-custody-v1', auctionStepBps: 0, minimumListingWindowMs: 1 },
      }),
    ).toThrow('auction-step');
  });
});

describe('W3 ports and applier registry', () => {
  test('the ten doubles answer only from their construction data', () => {
    const ports = createW3PortDoubles({
      custodyBalances: { 'custody-1': 500 },
      auctions: {
        'auction-1': { auctionId: 'auction-1', status: 'listed', askPrice: 100, listedAt: 1 },
      },
      insolvencyRecords: {
        'case-1': {
          caseId: 'case-1',
          debtorId: 'e-1',
          debtorKind: 'enterprise',
          status: 'accepted',
          filedAt: 1,
        },
      },
      suspendedCases: ['case-1'],
      claimHolders: { 'claim-1': 'holder-1' },
      constitutionComponentIds: ['office-mayor'],
      allowedComponentKinds: ['office'],
      landFundAccountId: 'land-fund',
      landFundBalance: 2_000,
      placeDistricts: { 'noodle-shop': 'district-old-town-center' },
      distances: { 'a/b': 1_200 },
    });
    expect(ports.custody.exists('custody-1')).toBe(true);
    expect(ports.custody.balanceOf({ custodyId: 'custody-1' })).toBe(500);
    expect(ports.custody.inMoneySupply('missing')).toBe(false);
    expect(ports.auction.readingFor('auction-1')?.askPrice).toBe(100);
    expect(ports.insolvency.statusOf('case-1')).toBe('accepted');
    expect(ports.insolvency.isIndividualRecoverySuspended('case-1')).toBe(true);
    expect(ports.rightsHolder.holderOf('claim-1')).toBe('holder-1');
    expect(ports.constitution.currentComponentIds()).toEqual(['office-mayor']);
    expect(ports.constitution.isComponentKindAllowed({ componentKind: 'office' })).toBe(true);
    expect(ports.higherLaw.firstViolation({ change: { kind: 'x' }, stage: 'execution' })).toBe(
      undefined,
    );
    expect(ports.landFund.balanceOf()).toBe(2_000);
    expect(ports.landFund.isDedicated()).toBe(true);
    expect(ports.property.isTransferable('missing')).toBe(false);
    expect(ports.districts.districtOfPlace({ placeId: 'noodle-shop' })).toBe(
      'district-old-town-center',
    );
    expect(ports.districts.distanceM({ fromLocationId: 'a', toLocationId: 'b' })).toBe(1_200);
    expect(
      ports.composite.check({
        specification: {
          version: 'composite-invention-v1',
          specificationId: 'spec-1',
          parents: [
            { artifactId: 'a-1', productFamily: 'food' },
            { artifactId: 'a-2', productFamily: 'clay' },
          ],
          outputCommodity: 'dish',
          lawId: 'law-1',
          processId: 'process-1',
        },
      }),
    ).toEqual({ executable: true });
  });

  test('the three W3 families are registered, empty and non-replacing', () => {
    const registered = registeredWorldEventAppliers();
    for (const applier of [applyW3InstitutionEvent, applyW3PropertyEvent, applyW3CityEvent])
      expect(registered).toContain(applier);
    const projection = {} as WorldProjection;
    for (const applier of [applyW3InstitutionEvent, applyW3PropertyEvent, applyW3CityEvent])
      expect(applier(projection, { type: 'NoSuchEvent' } as unknown as WorldEvent)).toBeUndefined();
    expect(
      applyRegisteredWorldEvent(projection, { type: 'NoSuchEvent' } as unknown as WorldEvent),
    ).toBeUndefined();
  });
});
