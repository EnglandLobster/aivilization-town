import { describe, expect, test } from 'vitest';
import {
  compositeContentHash,
  decideCompositeRegistration,
  emptyCompositeRegistry,
  withRegisteredComposite,
  type CompositeContent,
  type CompositeReview,
} from './compositeRegistry';
import {
  decidePatentFiling,
  decidePatentLicense,
  decidePatentRuling,
  decidePatentSuit,
  duePatentExpiries,
  emptyPatentLedger,
  patentAwardCeiling,
  patentRoyaltyDue,
  withPatentExpired,
  withPatentGrant,
  withPatentLicense,
} from './patentsLedger';
import {
  decideFormatTemplate,
  decideFranchiseAgreement,
  emptyFormatLedger,
  franchiseActiveAt,
  franchiseRoyalty,
  withFormatTemplate,
} from './formatsLedger';
import type { PatentLicense } from './patents';

const READING = {
  depth: 1,
  outputQuantity: 2,
  coordinates: { quality: 0.4 },
  externalInputCost: 10,
  hedonicValue: 5,
};
const pass = (): CompositeReview => ({ ok: true, reading: READING });
const CONTENT: CompositeContent = {
  parents: [
    { artifactId: 'artifact:a', productFamily: 'recipe:one' },
    { artifactId: 'artifact:b', productFamily: 'recipe:two' },
  ],
  quantities: { 'artifact:a': 1, 'artifact:b': 1 },
  outputCommodity: 'good-x',
  lawId: 'composite-mix-v1',
};

const request = (overrides: Partial<Parameters<typeof decideCompositeRegistration>[0]> = {}) => ({
  state: emptyCompositeRegistry(),
  registrantId: 'r-1',
  content: CONTENT,
  processId: 'proc-1',
  at: 10,
  holds: () => true,
  isRegistered: () => true,
  review: pass,
  ...overrides,
});

describe('composite registry', () => {
  test('a cross-family registration is content-addressed; parent order and labels do not matter', () => {
    const decision = decideCompositeRegistration(request({ label: '新品' }));
    expect(decision.status).toBe('registered');
    if (decision.status !== 'registered') return;
    const reversed = compositeContentHash({ ...CONTENT, parents: [...CONTENT.parents].reverse() });
    expect(decision.record.contentHash).toBe(reversed);
    expect(decision.record.spec.specificationId).toBe(`composite:${reversed}`);
    const state = withRegisteredComposite(emptyCompositeRegistry(), decision.record);
    expect(decideCompositeRegistration(request({ state, label: '改名' }))).toEqual({
      status: 'refused',
      reason: 'composite:duplicate-content',
    });
  });

  test('refusals: same family, unheld or unregistered parent, below two parents', () => {
    const sameFamily = {
      ...CONTENT,
      parents: CONTENT.parents.map((parent) => ({ ...parent, productFamily: 'recipe:one' })),
    };
    expect(decideCompositeRegistration(request({ content: sameFamily }))).toEqual({
      status: 'refused',
      reason: 'composite:same-family-parents',
    });
    expect(decideCompositeRegistration(request({ holds: () => false }))).toMatchObject({
      reason: 'composite:parent-not-held:artifact:a',
    });
    expect(decideCompositeRegistration(request({ isRegistered: () => false }))).toMatchObject({
      reason: 'composite:parent-not-registered:artifact:a',
    });
    expect(
      decideCompositeRegistration(
        request({ content: { ...CONTENT, parents: [CONTENT.parents[0]!] } }),
      ),
    ).toMatchObject({ reason: 'composite:parents-below-two' });
  });

  test('a failed runtime re-check is a review refusal carrying its rule, not a registration', () => {
    expect(
      decideCompositeRegistration(
        request({ review: () => ({ ok: false, ruleId: 'T11', reason: 'value>cost' }) }),
      ),
    ).toMatchObject({ status: 'review-refused', ruleId: 'T11' });
  });
});

const PATENT_TERMS = { version: 'patents-v1', maximumTermMs: 100, filingFee: 5 } as const;

describe('patents ledger', () => {
  const filed = decidePatentFiling({
    state: emptyPatentLedger(),
    terms: PATENT_TERMS,
    patentId: 'pat-1',
    artifactId: 'artifact:a',
    applicantId: 'r-1',
    registrantId: 'r-1',
    termMs: 60,
    at: 10,
  });
  if (!filed.accepted) throw new Error(filed.reason);
  const granted = withPatentGrant(emptyPatentLedger(), filed.value);
  const license: PatentLicense = {
    version: 'patents-v1',
    licenseId: 'lic-1',
    patentId: 'pat-1',
    licensorId: 'r-1',
    licenseeId: 'r-2',
    exclusive: false,
    districtIds: [],
    sublicensable: false,
    termMs: 30,
    feeKind: 'per-unit',
    fee: 2,
    grantedAt: 20,
  };

  test('a filing is published, capped and only by the registrant', () => {
    expect(filed.value.published).toBe(true);
    expect(filed.value.expiresAt).toBe(70);
    const refuse = (patch: Partial<Parameters<typeof decidePatentFiling>[0]>) =>
      decidePatentFiling({
        state: granted,
        terms: PATENT_TERMS,
        patentId: 'pat-2',
        artifactId: 'artifact:b',
        applicantId: 'r-1',
        registrantId: 'r-1',
        termMs: 60,
        at: 10,
        ...patch,
      });
    expect(refuse({ applicantId: 'r-2' })).toMatchObject({
      reason: 'patent:applicant-not-registrant',
    });
    expect(refuse({ termMs: 101 })).toMatchObject({ reason: 'patent:term-above-cap' });
    expect(refuse({ artifactId: 'artifact:a' })).toMatchObject({
      reason: 'patent:already-patented:pat-1',
    });
    expect(refuse({ registrantId: undefined })).toMatchObject({
      reason: 'patent:unknown-artifact',
    });
  });

  test('a licence never outlives the patent; royalties are per committed unit', () => {
    expect(decidePatentLicense({ state: granted, license }).accepted).toBe(true);
    expect(
      decidePatentLicense({ state: granted, license: { ...license, termMs: 60 } }),
    ).toMatchObject({
      reason: 'patent:beyond-patent-term',
    });
    expect(
      decidePatentLicense({ state: granted, license: { ...license, licensorId: 'r-3' } }),
    ).toMatchObject({
      reason: 'patent:licensor-not-holder',
    });
    const licensed = withPatentLicense(granted, license);
    expect(
      decidePatentLicense({
        state: licensed,
        license: { ...license, licenseId: 'lic-2', licenseeId: 'r-3', exclusive: true },
      }),
    ).toMatchObject({ reason: 'patent:exclusive-clash' });
    expect(patentRoyaltyDue(license, 7)).toBe(14);
    expect(patentRoyaltyDue({ ...license, feeKind: 'fixed' }, 7)).toBe(0);
  });

  test('expiry is due exactly once at its instant and moves the patent to the public domain', () => {
    expect(duePatentExpiries(granted, 0, 69)).toEqual([]);
    expect(duePatentExpiries(granted, 0, 70)).toEqual([{ patentId: 'pat-1', at: 70 }]);
    const expired = withPatentExpired(granted, 'pat-1', 70);
    expect(expired.patents['pat-1']?.status).toBe('public-domain');
    expect(duePatentExpiries(expired, 0, 200)).toEqual([]);
    expect(() => withPatentExpired(granted, 'pat-1', 69)).toThrow('patent-expired-early');
  });

  test('a suit needs committed infringing facts; a sitting judge awards at most their sales', () => {
    const suit = decidePatentSuit({
      state: granted,
      suitId: 'suit-1',
      patentId: 'pat-1',
      holderId: 'r-1',
      defendantId: 'r-9',
      sales: [
        { factId: 'run-1', amount: 30 },
        { factId: 'run-2', amount: 12.5 },
      ],
      at: 30,
    });
    if (!suit.accepted) throw new Error(suit.reason);
    expect(patentAwardCeiling(suit.value)).toBe(42.5);
    const rule = (award: number, judgeSitting = true, judgeId = 'j-1') =>
      decidePatentRuling({ suit: suit.value, judgeId, judgeSitting, award, at: 40 });
    expect(rule(40).accepted).toBe(true);
    expect(rule(43)).toMatchObject({ reason: 'patent:award-above-sales' });
    expect(rule(10, false)).toMatchObject({ reason: 'patent:not-a-sitting-judge' });
    expect(rule(10, true, 'r-1')).toMatchObject({ reason: 'patent:judge-is-a-party' });
    expect(
      decidePatentSuit({
        state: withPatentLicense(granted, { ...license, licenseeId: 'r-9' }),
        suitId: 'suit-2',
        patentId: 'pat-1',
        holderId: 'r-1',
        defendantId: 'r-9',
        sales: [{ factId: 'run-1', amount: 1 }],
        at: 30,
      }),
    ).toMatchObject({ reason: 'patent:defendant-licensed' });
  });
});

describe('formats and franchise', () => {
  const template = {
    version: 'franchise-v1',
    templateId: 'fmt-1',
    name: '模板',
    venueFormat: 'room',
    bundleIds: [],
    priceTable: [{ itemId: 'session', price: 20 }],
    registeredAt: 0,
  } as const;
  const ceilings = { maximumRoyaltyBps: 2_000, maximumTermMs: 100 };

  test('a template is any well-formed composition; an agreement stays within the ceilings', () => {
    const registered = decideFormatTemplate({
      state: emptyFormatLedger(),
      template,
      registrantId: 'r-1',
    });
    if (!registered.accepted) throw new Error(registered.reason);
    const state = withFormatTemplate(emptyFormatLedger(), registered.value);
    const agreement = {
      version: 'franchise-v1',
      agreementId: 'fr-1',
      templateId: 'fmt-1',
      franchisorId: 'r-1',
      franchiseeId: 'r-2',
      franchiseFee: 10,
      royaltyBps: 500,
      startsAt: 0,
      endsAt: 50,
    } as const;
    expect(decideFranchiseAgreement({ state, agreement, ceilings }).accepted).toBe(true);
    expect(
      decideFranchiseAgreement({ state, agreement: { ...agreement, royaltyBps: 2_500 }, ceilings }),
    ).toMatchObject({ reason: 'franchise:royalty-above-cap' });
    expect(
      decideFranchiseAgreement({ state, agreement: { ...agreement, endsAt: 200 }, ceilings }),
    ).toMatchObject({ reason: 'franchise:term-above-cap' });
    expect(
      decideFranchiseAgreement({
        state,
        agreement: { ...agreement, franchisorId: 'r-3' },
        ceilings,
      }),
    ).toMatchObject({ reason: 'franchise:franchisor-not-registrant' });
    expect(franchiseActiveAt(agreement, 49)).toBe(true);
    expect(franchiseActiveAt(agreement, 50)).toBe(false);
    expect(franchiseRoyalty(agreement, 60)).toBe(3);
    expect(decideFormatTemplate({ state, template, registrantId: 'r-1' })).toMatchObject({
      reason: 'franchise:duplicate-template',
    });
  });
});
