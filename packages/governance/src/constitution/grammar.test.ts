import { describe, expect, test } from 'vitest';
import {
  applyConstitutionMeasure,
  applyMeasureBallot,
  constitutionHoldersOf,
  decideAmendmentProposal,
  decideDebtResolutionProposal,
  decideMeasureBallot,
  decideMeasureOutcome,
  firstHigherLawViolation,
  openingConstitution,
  setFiscalSuspension,
  type ConstitutionState,
} from './grammar';
import type {
  ConstitutionAmendment,
  ConstitutionComponent,
  ConstitutionTerms,
  HigherLawTerms,
} from './contracts';

const DAY = 86_400_000;
const terms: ConstitutionTerms = {
  version: 'constitution-grammar-v1',
  minimumNoticeDays: 7,
  amendmentSupermajorityBps: 6_667,
  openingComponentIds: ['office-mayor', 'office-judge'],
  openingComponents: [
    {
      componentId: 'office-mayor',
      kind: 'office',
      publicActs: ['set-budget', 'issue-debt', 'spend-budget'],
      selection: 'election',
    },
    {
      componentId: 'office-judge',
      kind: 'office',
      publicActs: ['rule-case'],
      selection: 'appointment',
    },
    {
      componentId: 'procedure-amendment',
      kind: 'procedure',
      publicNoticeDays: 7,
      amendmentSupermajorityBps: 6_667,
      proposalThreshold: 3,
    },
  ],
};
const law: HigherLawTerms = {
  version: 'higher-law-v1',
  rules: (['HL1', 'HL2', 'HL3', 'HL4', 'HL5', 'HL6', 'HL7'] as const).map((ruleId) => ({
    ruleId,
    floor: ruleId,
  })),
  checksAt: ['promulgation', 'execution'],
  bounds: { maximumTaxRateBps: 4_500, minimumNoticeDays: 7, maximumDelegationTermMs: 365 * DAY },
};
const electorate = new Set(['p', 'v1', 'v2', 'v3', 'v4']);

const amendment = (
  components: ConstitutionComponent[],
  extra: Partial<ConstitutionAmendment> = {},
): ConstitutionAmendment => ({
  version: 'constitution-grammar-v1',
  amendmentId: 'a-1',
  proposerId: 'p',
  components,
  publicNoticeDays: 7,
  supermajorityBps: 6_667,
  proposedAt: 0,
  ...extra,
});

const amend = (
  opening: ConstitutionState,
  components: ConstitutionComponent[],
  extra: Partial<ConstitutionAmendment> = {},
  repeals: string[] = [],
  retroactiveFrom?: number,
) =>
  decideAmendmentProposal(opening, {
    amendment: amendment(components, extra),
    repeals,
    ...(retroactiveFrom === undefined ? {} : { retroactiveFrom }),
    terms,
    higherLaw: law,
    electorate,
  });

describe('higher law HL1–HL7', () => {
  const opening = openingConstitution(terms);
  const cases: [
    string,
    ConstitutionComponent[],
    Partial<ConstitutionAmendment>,
    string[],
    number | undefined,
  ][] = [
    [
      'HL1:money-printing',
      [
        {
          componentId: 'x',
          kind: 'public-plan',
          conditionSource: 'mint-new-money',
          provisionKind: 'transfer',
        },
      ],
      {},
      [],
      undefined,
    ],
    [
      'HL1:self-dealing',
      [
        {
          componentId: 'x',
          kind: 'delegation',
          delegateTo: 'p',
          maximumTermMs: DAY,
          recallable: true,
        },
      ],
      {},
      [],
      undefined,
    ],
    [
      'HL2:retroactive',
      [{ componentId: 'x', kind: 'institution', budget: 1, establishment: 1 }],
      { proposedAt: 10 * DAY },
      [],
      5 * DAY,
    ],
    [
      'HL2:deprivation-by-origin',
      [
        {
          componentId: 'x',
          kind: 'public-plan',
          conditionSource: 'origin',
          provisionKind: 'service',
        },
      ],
      {},
      [],
      undefined,
    ],
    [
      'HL3:subjective-qualification',
      [
        {
          componentId: 'x',
          kind: 'public-plan',
          conditionSource: 'membership',
          provisionKind: 'service',
        },
      ],
      {},
      [],
      undefined,
    ],
    [
      'HL4:courts-excluded',
      [{ componentId: 'x', kind: 'institution', budget: 1, establishment: 1 }],
      {},
      ['office-judge'],
      undefined,
    ],
    [
      'HL5:tax-rate-above-bound',
      [
        {
          componentId: 'x',
          kind: 'tax-base',
          taxBase: 'wages',
          rateTable: [{ from: 0, rateBps: 5_000 }],
        },
      ],
      {},
      [],
      undefined,
    ],
    [
      'HL6:delegation-term-above-bound',
      [
        {
          componentId: 'x',
          kind: 'delegation',
          delegateTo: 'q',
          maximumTermMs: 400 * DAY,
          recallable: true,
        },
      ],
      {},
      [],
      undefined,
    ],
    [
      'HL7:not-a-mechanism-role',
      [{ componentId: 'x', kind: 'office', publicActs: ['crown-a-king'] }],
      {},
      [],
      undefined,
    ],
  ];
  test.each(cases)(
    '%s is refused at promulgation with a fact',
    (expected, components, extra, repeals, retro) => {
      const decided = amend(opening, components, extra, repeals, retro);
      expect(decided.accepted).toBe(false);
      expect(
        decided.accepted === false && 'refusal' in decided
          ? `${decided.refusal.ruleId}:${decided.refusal.reason}`
          : decided,
      ).toBe(expected);
    },
  );

  test('a kind outside the seven is malformed, not a higher-law fact', () => {
    expect(amend(opening, [{ componentId: 'x', kind: 'army' as never }])).toEqual({
      accepted: false,
      reason: 'component-not-in-closed-set',
    });
    expect(
      amend(opening, [{ componentId: 'x', kind: 'institution', budget: 1, establishment: 1 }], {
        publicNoticeDays: 3,
      }),
    ).toEqual({ accepted: false, reason: 'notice-below-floor' });
  });

  test('execution checks spending and debt again', () => {
    expect(
      firstHigherLawViolation(
        law,
        { kind: 'spend', amount: 10, treasuryBalance: 5, payeeId: 'q', actorId: 'p' },
        { current: {} },
      ),
    ).toEqual({ ruleId: 'HL1', reason: 'spending-beyond-treasury' });
    expect(
      firstHigherLawViolation(
        law,
        { kind: 'debt', withinCeiling: false, fullyReserved: true },
        { current: {} },
      ),
    ).toEqual({ ruleId: 'HL5', reason: 'debt-above-ceiling' });
    expect(
      firstHigherLawViolation(
        law,
        { kind: 'debt', withinCeiling: true, fullyReserved: true },
        { current: {} },
      ),
    ).toBeUndefined();
  });
});

describe('the constitution’s own procedure', () => {
  test('a carried amendment appoints holders from its decision instant; a rejected one changes nothing', () => {
    let state = openingConstitution(terms);
    const proposed = amend(state, [
      {
        componentId: 'office-judge',
        kind: 'office',
        publicActs: ['rule-case'],
        selection: 'appointment',
        holderId: 'jj',
        termMs: 100 * DAY,
      },
    ]);
    if (!proposed.accepted) throw new Error(proposed.reason);
    state = applyConstitutionMeasure(state, proposed.value);
    expect(
      decideMeasureBallot(state, {
        measureId: 'a-1',
        voterId: 'stranger',
        approve: true,
        at: DAY,
        electorate,
      }),
    ).toEqual({ accepted: false, reason: 'voter-not-in-electorate' });
    expect(
      decideMeasureBallot(state, {
        measureId: 'a-1',
        voterId: 'v1',
        approve: true,
        at: 8 * DAY,
        electorate,
      }),
    ).toEqual({ accepted: false, reason: 'notice-ended' });
    for (const [voter, approve] of [
      ['v1', true],
      ['v2', true],
      ['v3', false],
    ] as const)
      state = applyMeasureBallot(state, 'a-1', voter, approve);
    expect(decideMeasureOutcome(state, { measureId: 'a-1', at: 6 * DAY, higherLaw: law })).toEqual({
      accepted: false,
      reason: 'notice-not-elapsed',
    });
    // 2 of 3 is below 6,667 bps of ballots cast: rejected.
    expect(
      decideMeasureOutcome(state, { measureId: 'a-1', at: 7 * DAY, higherLaw: law }),
    ).toMatchObject({ accepted: true, value: { phase: 'rejected' } });
    state = applyMeasureBallot(state, 'a-1', 'v3', true);
    const outcome = decideMeasureOutcome(state, { measureId: 'a-1', at: 7 * DAY, higherLaw: law });
    if (!outcome.accepted) throw new Error(outcome.reason);
    state = applyConstitutionMeasure(state, outcome.value);
    expect(constitutionHoldersOf(state, 'rule-case', 8 * DAY)).toEqual(['jj']);
    expect(constitutionHoldersOf(state, 'rule-case', 108 * DAY)).toEqual([]);
    expect(state.effectiveAt['office-judge']).toBe(7 * DAY);
  });

  test('debt resolutions come from a debt office; a receivership suspends the fiscal offices', () => {
    let state = applyConstitutionMeasure(openingConstitution(terms), {
      measureId: 'seat',
      kind: 'amendment',
      proposerId: 'p',
      proposedAt: 0,
      publicNoticeDays: 7,
      supermajorityBps: 6_667,
      minimumBallots: 1,
      amendment: amendment([
        {
          componentId: 'office-mayor',
          kind: 'office',
          publicActs: ['set-budget', 'issue-debt', 'spend-budget'],
          selection: 'appointment',
          holderId: 'mm',
        },
      ]),
      repeals: [],
      ballots: {},
      phase: 'effective',
      decidedAt: 0,
    });
    const resolution = { principal: 100, couponBps: 500, termDays: 365, purpose: ['roads'] };
    expect(
      decideDebtResolutionProposal(state, {
        measureId: 'r',
        proposerId: 'v1',
        resolution,
        at: DAY,
        terms,
      }),
    ).toEqual({ accepted: false, reason: 'proposer-holds-no-debt-office' });
    expect(
      decideDebtResolutionProposal(state, {
        measureId: 'r',
        proposerId: 'mm',
        resolution,
        at: DAY,
        terms,
      }),
    ).toMatchObject({
      accepted: true,
      value: { kind: 'debt-resolution', supermajorityBps: 5_001 },
    });
    state = setFiscalSuspension(state, true);
    expect(constitutionHoldersOf(state, 'spend-budget', DAY)).toEqual([]);
    expect(constitutionHoldersOf(setFiscalSuspension(state, false), 'spend-budget', DAY)).toEqual([
      'mm',
    ]);
  });
});
