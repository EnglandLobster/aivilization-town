import { describe, expect, test } from 'vitest';
import type { DevelopmentPermitTerms, LandUseClass } from './contracts';
import { decidePermitApplication, decidePermitDecision, permitCovers } from './decisions';
import { decideLandGrant, landAuctionAsk, type GrantableParcel } from '../landGrant/index';
import {
  decideEnforcedTransfer,
  decideLienRegistration,
  decidePropertyRegistration,
  decidePropertyTransfer,
  emptyPropertyRegistry,
  newPropertyRecord,
  parcelRightHolder,
  withPropertyLien,
  withRegisteredProperty,
  withTransferredProperty,
} from '../propertyRegistry/index';

const TERMS: DevelopmentPermitTerms = {
  version: 'development-permit-v1',
  defaultUse: 'mixed-use',
  industrialDistrictId: 'district-east',
  maximumFloorAreaRatio: 2,
  maximumHeightM: 20,
  changeOfUseFee: 0,
};
const PARCEL = {
  parcelId: 'parcel-1',
  areaSqm: 100,
  districtId: 'district-centre',
  holderId: 'r-1',
};
const APPLICATION = {
  permitId: 'permit-1',
  applicantId: 'r-1',
  workKind: 'new-build' as const,
  use: 'commercial' as LandUseClass,
  floorAreaSqm: 150,
  heightM: 9,
};

describe('development permits read only objective facts', () => {
  test('an application within the published ceilings is accepted; each ceiling refuses by name', () => {
    const ok = decidePermitApplication({
      terms: TERMS,
      parcel: PARCEL,
      application: APPLICATION,
      existing: {},
    });
    expect(ok).toMatchObject({ accepted: true, permit: { status: 'applied' } });
    const refuse = (patch: Partial<typeof APPLICATION>, parcel = PARCEL) =>
      decidePermitApplication({
        terms: TERMS,
        parcel,
        application: { ...APPLICATION, ...patch },
        existing: {},
      });
    expect(refuse({ floorAreaSqm: 201 })).toMatchObject({
      reason: 'permit:floor-area-above-ratio',
    });
    expect(refuse({ heightM: 21 })).toMatchObject({ reason: 'permit:height-above-cap' });
    expect(refuse({ use: 'industrial' })).toMatchObject({
      reason: 'permit:industrial-outside-industrial-district',
    });
    expect(refuse({ use: 'industrial' }, { ...PARCEL, districtId: 'district-east' }).accepted).toBe(
      true,
    );
    expect(refuse({ applicantId: 'r-2' })).toMatchObject({ reason: 'permit:applicant-not-holder' });
    expect(refuse({}, { ...PARCEL, holderId: undefined as never })).toMatchObject({
      reason: 'permit:parcel-not-held',
    });
  });

  test('only a competent office decides; a grant re-runs the rules; a refusal needs a reason', () => {
    const applied = decidePermitApplication({
      terms: TERMS,
      parcel: PARCEL,
      application: APPLICATION,
      existing: {},
    });
    if (!applied.accepted) throw new Error(applied.reason);
    const decide = (patch: Partial<Parameters<typeof decidePermitDecision>[0]>) =>
      decidePermitDecision({
        terms: TERMS,
        permit: applied.permit,
        parcel: PARCEL,
        authorityId: 'mayor-1',
        competent: true,
        decision: 'grant',
        at: 5,
        ...patch,
      });
    expect(decide({})).toMatchObject({
      accepted: true,
      permit: { status: 'granted', decidedAt: 5 },
    });
    expect(decide({ competent: false })).toMatchObject({
      reason: 'permit:authority-not-competent',
    });
    expect(decide({ decision: 'refuse' })).toMatchObject({ reason: 'permit:refusal-needs-reason' });
    expect(decide({ decision: 'refuse', reason: '影响通行' })).toMatchObject({
      permit: { status: 'refused', reason: '影响通行' },
    });
    // The holder sold the parcel meanwhile: the office cannot grant what the rules now forbid.
    expect(decide({ parcel: { ...PARCEL, holderId: 'r-2' } })).toMatchObject({
      reason: 'permit:applicant-not-holder',
    });
    const granted = decide({});
    if (!granted.accepted) throw new Error(granted.reason);
    expect(
      permitCovers(granted.permit, {
        parcelId: 'parcel-1',
        applicantId: 'r-1',
        floorAreaSqm: 150,
        at: 9,
        validityMs: 10,
      }),
    ).toBe(true);
    expect(
      permitCovers(granted.permit, {
        parcelId: 'parcel-1',
        applicantId: 'r-1',
        floorAreaSqm: 151,
        at: 9,
      }),
    ).toBe(false);
    expect(
      permitCovers(granted.permit, {
        parcelId: 'parcel-1',
        applicantId: 'r-1',
        floorAreaSqm: 10,
        at: 16,
        validityMs: 10,
      }),
    ).toBe(false);
  });
});

describe('public land grants: three closed methods', () => {
  const auction: GrantableParcel = {
    parcelId: 'parcel-a',
    areaSqm: 100,
    districtId: 'district-east',
    use: 'industrial',
    method: 'judicial-auction',
    floorPrice: 50,
    startingPrice: 100,
    listedAt: 0,
  };
  const settings = { stepBps: 1_000, listingWindowMs: 10 };
  const grant = (
    parcel: GrantableParcel | undefined,
    offer: number,
    at = 0,
    negotiatedConsent?: boolean,
  ) =>
    decideLandGrant({
      grantId: 'g-1',
      parcel,
      methods: ['judicial-auction', 'listed-floor-price', 'negotiated-lease'],
      alreadyGranted: false,
      granteeId: 'r-1',
      offer,
      auction: settings,
      ...(negotiatedConsent === undefined ? {} : { negotiatedConsent }),
      at,
    });

  test('the auction ask falls one step per listing window and stops at the floor', () => {
    expect(landAuctionAsk(auction, settings, 9)).toBe(100);
    expect(landAuctionAsk(auction, settings, 10)).toBe(90);
    expect(landAuctionAsk(auction, settings, 25)).toBe(81);
    expect(landAuctionAsk(auction, settings, 1_000)).toBe(50);
    expect(grant(auction, 95, 10)).toMatchObject({
      accepted: true,
      grant: { price: 90, toLandFund: true },
    });
    expect(grant(auction, 80, 10)).toMatchObject({ reason: 'land-grant:below-ask:90' });
  });

  test('listed floor and negotiated lease', () => {
    const listed = { ...auction, method: 'listed-floor-price' as const };
    expect(grant(listed, 60)).toMatchObject({ grant: { price: 60, method: 'listed-floor-price' } });
    expect(grant(listed, 49)).toMatchObject({ reason: 'land-grant:below-floor' });
    const negotiated = { ...auction, method: 'negotiated-lease' as const };
    expect(grant(negotiated, 60)).toMatchObject({ reason: 'land-grant:negotiation-not-agreed' });
    expect(grant(negotiated, 60, 0, true)).toMatchObject({ grant: { method: 'negotiated-lease' } });
    expect(grant(negotiated, 40, 0, true)).toMatchObject({ reason: 'land-grant:below-floor' });
    expect(
      decideLandGrant({
        grantId: 'g-2',
        parcel: listed,
        methods: ['listed-floor-price'],
        alreadyGranted: true,
        granteeId: 'r-1',
        offer: 60,
        auction: settings,
        at: 0,
      }),
    ).toMatchObject({ reason: 'land-grant:already-granted' });
    expect(grant(undefined, 60)).toMatchObject({ reason: 'land-grant:unknown-parcel' });
  });
});

describe('the property registry: one holder, liens block transfers', () => {
  const record = newPropertyRecord({
    parcelId: 'parcel-1',
    rightKind: 'use-right',
    holderId: 'r-1',
    at: 0,
  });
  const registry = withRegisteredProperty(emptyPropertyRegistry(), record, {
    price: 100,
    at: 0,
    factId: 'g-1',
  });
  const transfer = {
    version: 'property-transfer-v1',
    transferId: 't-1',
    propertyId: record.propertyId,
    sellerId: 'r-1',
    buyerId: 'r-2',
    price: 120,
    custodyId: 'custody:t-1',
    at: 5,
  } as const;

  test('a second holder of the same slot is refused; a sale moves the holder', () => {
    expect(parcelRightHolder(registry, 'parcel-1', 'use-right')).toBe('r-1');
    expect(
      decidePropertyRegistration({ state: registry, record: { ...record, holderId: 'r-2' } }),
    ).toMatchObject({
      reason: 'property:already-registered',
    });
    const sold = decidePropertyTransfer({ state: registry, transfer });
    expect(sold).toMatchObject({ accepted: true, value: { holderId: 'r-2' } });
    if (!sold.accepted) return;
    const after = withTransferredProperty(registry, sold.value, {
      price: 120,
      at: 5,
      factId: 't-1',
    });
    expect(parcelRightHolder(after, 'parcel-1', 'use-right')).toBe('r-2');
    expect(after.lastPrice[record.propertyId]?.price).toBe(120);
    expect(decidePropertyTransfer({ state: after, transfer })).toMatchObject({
      reason: 'property:seller-not-holder',
    });
  });

  test('a lien blocks a sale; an enforced sale releases only the enforcing lien', () => {
    const lien = { lienId: 'lien-1', kind: 'mortgage' as const, holderId: 'bank-1', amount: 80 };
    expect(
      decideLienRegistration({ state: registry, propertyId: record.propertyId, lien }).accepted,
    ).toBe(true);
    const pledged = withPropertyLien(registry, record.propertyId, lien);
    expect(decidePropertyTransfer({ state: pledged, transfer })).toMatchObject({
      reason: 'property:lien-blocks-transfer',
    });
    expect(
      decideEnforcedTransfer({
        state: pledged,
        propertyId: record.propertyId,
        enforcingLienId: 'lien-1',
        buyerId: 'r-3',
        at: 9,
      }),
    ).toMatchObject({ accepted: true, value: { holderId: 'r-3', liens: [] } });
    const twice = withPropertyLien(pledged, record.propertyId, { ...lien, lienId: 'lien-2' });
    expect(
      decideEnforcedTransfer({
        state: twice,
        propertyId: record.propertyId,
        enforcingLienId: 'lien-1',
        buyerId: 'r-3',
        at: 9,
      }),
    ).toMatchObject({ reason: 'property:other-lien-outstanding' });
    expect(
      decideLienRegistration({
        state: registry,
        propertyId: record.propertyId,
        lien: { ...lien, holderId: 'r-1' },
      }),
    ).toMatchObject({ reason: 'property:lien-to-self' });
  });
});
