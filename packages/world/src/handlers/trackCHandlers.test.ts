import { describe, expect, test } from 'vitest';
import { calculateCirculatingMoneyDelta } from '@aivilization/economy';
import {
  applyProcessV2Event,
  decideProcessV2,
  type ProcessV2Policy,
  type ProcessV2State,
} from '@aivilization/materials';
import { createLandTenureLedger, type LandParcel, type LeaseTerms } from '@aivilization/premises';
import {
  applySkillTierEvent,
  createSkillTierLedger,
  effectiveHeldTier,
  type SkillTierLedger,
  type SkillTierPolicy,
  type SkillTierQualificationFact,
} from '@aivilization/society';
import {
  createBilateralLoanLedger,
  createPledgeLedger,
  type BilateralLoanLedger,
  type BilateralLoanPolicy,
  type BilateralLoanTerms,
  type PledgeLedger,
} from '@aivilization/credit';
import {
  applyCommittedSkillTierEvents,
  handleAgentEarnQualificationCommand,
  handleAgentIssueBilateralLoanCommand,
  handleAgentRegisterPledgeCommand,
  handleAgentReleasePledgeCommand,
  handleAgentRevokeQualificationCommand,
  handleBilateralLoanDueCommand,
  handleBilateralLoanRepayCommand,
  handleLeaseTransferCommand,
  handlePledgeDefaultCommand,
  handleProcessPracticeCommand,
  lienPortForPledgeLedger,
  qualificationPortForLedger,
} from '../index';

const DAY = 86_400_000;

const skillPolicy: SkillTierPolicy = {
  version: 'skill-tiers-v1',
  industryTags: ['tag-a'],
  practiceHoursToTier: [10, 30],
};

const founding = (
  residentId: string,
  tier: 'general' | 'skilled' | 'professional',
): SkillTierQualificationFact => ({
  version: 'skill-tiers-v1',
  residentId,
  industryTag: 'tag-a',
  tier,
  origin: 'founding',
  earnedAt: 0,
});

const skillLedger = (): SkillTierLedger =>
  createSkillTierLedger(skillPolicy, [founding('trainer', 'professional')]);

const command = (payload: unknown, issuedAt = 1) => ({ id: 'cmd-1', issuedAt, payload });

describe('skill-tiers world handler', () => {
  test('practice, training, exam and education all commit qualification facts', () => {
    let ledger = skillLedger();
    const practiced = handleAgentEarnQualificationCommand({
      command: command({ kind: 'practice', residentId: 'r1', industryTag: 'tag-a', hours: 10 }),
      ledger,
    });
    expect(practiced.accepted).toBe(true);
    if (!practiced.accepted) return;
    expect(effectiveHeldTier(practiced.next, 'r1', 'tag-a')).toBe('skilled');
    ledger = practiced.next;

    const trained = handleAgentEarnQualificationCommand({
      command: command(
        {
          kind: 'training',
          trainerId: 'trainer',
          traineeId: 'r2',
          industryTag: 'tag-a',
          tier: 'professional',
          sessionId: 'training-1',
        },
        2,
      ),
      ledger,
    });
    expect(trained.accepted).toBe(true);
    if (!trained.accepted) return;
    expect(effectiveHeldTier(trained.next, 'r2', 'tag-a')).toBe('professional');
    ledger = trained.next;

    const examined = handleAgentEarnQualificationCommand({
      command: command(
        {
          kind: 'exam',
          residentId: 'r3',
          industryTag: 'tag-a',
          tier: 'skilled',
          examId: 'exam-1',
          passed: true,
          score: 90,
        },
        3,
      ),
      ledger,
    });
    expect(examined.accepted).toBe(true);
    if (!examined.accepted) return;
    ledger = examined.next;

    const schooled = handleAgentEarnQualificationCommand({
      command: command(
        {
          kind: 'education',
          residentId: 'r4',
          industryTag: 'tag-a',
          tier: 'skilled',
          credentialId: 'cred-1',
          institutionId: 'school-1',
        },
        4,
      ),
      ledger,
    });
    expect(schooled.accepted).toBe(true);
    if (!schooled.accepted) return;
    expect(effectiveHeldTier(schooled.next, 'r4', 'tag-a')).toBe('skilled');
  });

  test('the qualification port answers the process session with the held tier', () => {
    const ledger = skillLedger();
    const port = qualificationPortForLedger(ledger);
    expect(port.tierFor('trainer', 'tag-a')).toBe('professional');
    expect(port.tierFor('unknown', 'tag-a')).toBeUndefined();
    expect(port.tierFor('trainer', 'other')).toBeUndefined();
  });

  test('work time from a completed session accumulates practice hours', () => {
    const ledger = skillLedger();
    const result = handleProcessPracticeCommand({
      ledger,
      actorId: 'r1',
      industryTag: 'tag-a',
      workMs: 10 * 3_600_000,
      at: 1,
    });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(effectiveHeldTier(result.next, 'r1', 'tag-a')).toBe('skilled');
    expect(
      handleProcessPracticeCommand({
        ledger,
        actorId: 'r1',
        industryTag: 'tag-a',
        workMs: 0,
        at: 1,
      }),
    ).toEqual({ accepted: false, reason: 'skill-tier:invalid-work-time' });
  });

  test('a revocation lowers the tier and later facts can re-earn it', () => {
    const ledger = skillLedger();
    const revoked = handleAgentRevokeQualificationCommand({
      command: command({
        kind: 'revoke',
        residentId: 'trainer',
        industryTag: 'tag-a',
        tier: 'professional',
        reason: 'misconduct',
      }),
      ledger,
    });
    expect(revoked.accepted).toBe(true);
    if (!revoked.accepted) return;
    expect(effectiveHeldTier(revoked.next, 'trainer', 'tag-a')).toBeUndefined();
    const reearned = handleAgentEarnQualificationCommand({
      command: command(
        {
          kind: 'exam',
          residentId: 'trainer',
          industryTag: 'tag-a',
          tier: 'skilled',
          examId: 'exam-2',
          passed: true,
        },
        2,
      ),
      ledger: revoked.next,
    });
    expect(reearned.accepted).toBe(true);
  });

  test('refuses every malformed earning and revocation payload', () => {
    const ledger = skillLedger();
    const bad = (payload: unknown) =>
      handleAgentEarnQualificationCommand({ command: command(payload), ledger }).accepted;
    expect(bad(null)).toBe(false);
    expect(bad({ kind: 'other' })).toBe(false);
    expect(bad({ kind: 'practice', residentId: '', industryTag: 'tag-a', hours: 1 })).toBe(false);
    expect(bad({ kind: 'practice', residentId: 'r', industryTag: 'tag-a', hours: 'x' })).toBe(
      false,
    );
    expect(
      bad({ kind: 'training', trainerId: 'trainer', traineeId: 'r', industryTag: 'tag-a' }),
    ).toBe(false);
    expect(
      bad({
        kind: 'training',
        trainerId: 'trainer',
        traineeId: 'r',
        industryTag: 'tag-a',
        tier: 'skilled',
        sessionId: '',
      }),
    ).toBe(false);
    expect(
      bad({
        kind: 'exam',
        residentId: 'r',
        industryTag: 'tag-a',
        examId: 'e',
        tier: 'skilled',
        passed: 'yes',
      }),
    ).toBe(false);
    expect(
      bad({
        kind: 'exam',
        residentId: 'r',
        industryTag: 'tag-a',
        examId: 'e',
        tier: 'skilled',
        passed: true,
        score: 'high',
      }),
    ).toBe(false);
    expect(
      bad({
        kind: 'education',
        residentId: 'r',
        industryTag: 'tag-a',
        credentialId: 'c',
        tier: 'skilled',
        institutionId: '',
      }),
    ).toBe(false);
    expect(handleAgentRevokeQualificationCommand({ command: command(null), ledger }).accepted).toBe(
      false,
    );
    expect(
      handleAgentRevokeQualificationCommand({
        command: command({ residentId: '', industryTag: 'tag-a', tier: 'general', reason: 'x' }),
        ledger,
      }).accepted,
    ).toBe(false);
    expect(
      handleAgentRevokeQualificationCommand({
        command: command({ residentId: 'r', industryTag: 'tag-a', tier: 'nope', reason: 'x' }),
        ledger,
      }).accepted,
    ).toBe(false);
  });

  test('folding committed events reproduces the decision state', () => {
    const ledger = skillLedger();
    const decision = handleAgentEarnQualificationCommand({
      command: command({ kind: 'practice', residentId: 'r1', industryTag: 'tag-a', hours: 10 }),
      ledger,
    });
    expect(decision.accepted).toBe(true);
    if (!decision.accepted) return;
    const folded = applyCommittedSkillTierEvents(ledger, decision.events);
    expect(folded).toEqual(decision.next);
    expect(applySkillTierEvent(ledger, decision.events[0]!).qualifications.length).toBe(
      ledger.qualifications.length,
    );
  });
});

const pledgePayload = (overrides: Record<string, unknown> = {}) => ({
  pledgeId: 'p1',
  assetId: 'asset-1',
  assetKind: 'durable-batch',
  debtorId: 'r1',
  lenderId: 'bank',
  value: 100,
  ...overrides,
});

const registered = (): PledgeLedger => {
  const decision = handleAgentRegisterPledgeCommand({
    command: command(pledgePayload()),
    ledger: createPledgeLedger(),
    assetOwnerId: 'r1',
    minPledgeValue: 10,
  });
  if (!decision.accepted) throw new Error(decision.reason);
  return decision.next;
};

describe('secured-credit world handler: pledges', () => {
  test('registers a lien with the owner check and releases it', () => {
    const ledger = registered();
    expect(ledger.pledges.p1?.status).toBe('active');
    const released = handleAgentReleasePledgeCommand({ ledger, pledgeId: 'p1', at: 2 });
    expect(released.accepted).toBe(true);
    if (!released.accepted) return;
    expect(released.next.pledges.p1?.status).toBe('released');
    expect(
      handleAgentReleasePledgeCommand({ ledger, pledgeId: 'p1', at: 2, reason: 'repaid' }).accepted,
    ).toBe(true);
  });

  test('refuses malformed, non-owner and below-floor registrations', () => {
    const ledger = createPledgeLedger();
    const run = (payload: unknown, owner: string | undefined = 'r1') =>
      handleAgentRegisterPledgeCommand({
        command: command(payload),
        ledger,
        ...(owner === undefined ? {} : { assetOwnerId: owner }),
        minPledgeValue: 50,
      });
    expect(run(null).accepted).toBe(false);
    expect(run({ ...pledgePayload(), pledgeId: '' }).accepted).toBe(false);
    expect(run({ ...pledgePayload(), assetKind: 'house' }).accepted).toBe(false);
    expect(run({ ...pledgePayload(), value: 0 }).accepted).toBe(false);
    expect(run({ ...pledgePayload(), version: 'v0' }).accepted).toBe(false);
    expect(run({ ...pledgePayload(), status: 'released' }).accepted).toBe(false);
    expect(run(pledgePayload(), 'other').accepted).toBe(false);
    expect(run(pledgePayload({ value: 10 })).accepted).toBe(false);
  });

  test('a default clause outside the due path names exactly the contract pledges', () => {
    const pledges = registered();
    const contract = {
      version: 'secured-credit-v1' as const,
      contractId: 'loan-1',
      lenderId: 'bank',
      borrowerId: 'r1',
      principal: 100,
      currency: 'CNY',
      interestRateBps: 0,
      dueAt: DAY,
      pledgeIds: ['p1'],
      defaultAfterMissed: 1,
    };
    const loans: BilateralLoanLedger = {
      loans: {
        'loan-1': {
          terms: {
            version: 'secured-credit-v1',
            contract,
            due: { version: 'due-schedule-v1', cadence: 'one-off', firstDueAt: DAY, graceMs: 0 },
            consent: {
              version: 'exact-revision-consent-v1',
              agreementId: 'loan-1',
              revision: 1,
              partyIds: ['bank', 'r1'],
              consentedAt: [0, 0],
            },
          },
          status: 'active',
          principalOutstanding: 100,
          accruedInterest: 0,
          interestPaid: 0,
          principalPaid: 0,
          missedMovements: 0,
          lastSettledAt: 0,
          issuedAt: 0,
        },
      },
      breaches: [],
      payments: [],
    };
    const defaulted = handlePledgeDefaultCommand({ pledges, loans, contractId: 'loan-1', at: DAY });
    expect(defaulted.accepted).toBe(true);
    if (!defaulted.accepted) return;
    expect(defaulted.events).toHaveLength(1);
    expect(
      handlePledgeDefaultCommand({
        pledges,
        loans,
        contractId: 'missing',
        at: DAY,
      }),
    ).toEqual({ accepted: false, reason: 'pledge:unknown-contract:missing' });
  });
});

const loanPolicy: BilateralLoanPolicy = {
  version: 'secured-credit-v1',
  maxLtvBps: 10_000,
  minPledgeValue: 50,
  yearMs: DAY,
};

const loanTerms: BilateralLoanTerms = {
  version: 'secured-credit-v1',
  contract: {
    version: 'secured-credit-v1',
    contractId: 'loan-1',
    lenderId: 'bank',
    borrowerId: 'r1',
    principal: 100,
    currency: 'CNY',
    interestRateBps: 1_000,
    dueAt: 5 * DAY,
    pledgeIds: ['p1'],
    defaultAfterMissed: 2,
  },
  due: { version: 'due-schedule-v1', cadence: 'daily', firstDueAt: DAY, graceMs: 0 },
  consent: {
    version: 'exact-revision-consent-v1',
    agreementId: 'loan-1',
    revision: 1,
    partyIds: ['bank', 'r1'],
    consentedAt: [0, 0],
  },
};

const issuePayload = (overrides: Record<string, unknown> = {}) => ({
  contract: { ...loanTerms.contract, ...overrides },
  due: loanTerms.due,
  consent: loanTerms.consent,
});

const issuedLoan = () => {
  const decision = handleAgentIssueBilateralLoanCommand({
    command: command(issuePayload(), 0),
    ledger: createBilateralLoanLedger(),
    pledges: registered(),
    policy: loanPolicy,
    lenderBalance: 1_000,
    lenderSector: 'enterprise',
    borrowerSector: 'agent',
  });
  if (!decision.accepted) throw new Error(decision.reason);
  return decision;
};

describe('secured-credit world handler: bilateral loans', () => {
  test('issuing moves existing money and keeps the circulating total unchanged', () => {
    const decision = issuedLoan();
    expect(decision.transaction).toBeDefined();
    if (decision.transaction === undefined) return;
    expect(calculateCirculatingMoneyDelta(decision.transaction)).toBe(0);
    expect(decision.transaction.entries).toEqual([
      { account: { accountId: 'enterprise:bank', sector: 'enterprise' }, amount: -100 },
      { account: { accountId: 'agent:r1', sector: 'agent' }, amount: 100 },
    ]);
    expect(decision.next.loans['loan-1']?.status).toBe('active');
  });

  test('refuses a lender without the existing balance and a malformed contract', () => {
    const insufficient = handleAgentIssueBilateralLoanCommand({
      command: command(issuePayload(), 0),
      ledger: createBilateralLoanLedger(),
      pledges: registered(),
      policy: loanPolicy,
      lenderBalance: 99,
    });
    expect(insufficient).toEqual({
      accepted: false,
      reason: 'bilateral-loan:insufficient-lender-balance',
    });
    const malformed = (payload: unknown) =>
      handleAgentIssueBilateralLoanCommand({
        command: command(payload, 0),
        ledger: createBilateralLoanLedger(),
        pledges: registered(),
        policy: loanPolicy,
        lenderBalance: 1_000,
      }).accepted;
    expect(malformed(null)).toBe(false);
    expect(malformed({ ...issuePayload(), contract: null })).toBe(false);
    expect(malformed(issuePayload({ contractId: '' }))).toBe(false);
    expect(malformed(issuePayload({ principal: 0 }))).toBe(false);
    expect(malformed(issuePayload({ interestRateBps: -1 }))).toBe(false);
    expect(malformed(issuePayload({ dueAt: -1 }))).toBe(false);
    expect(malformed(issuePayload({ pledgeIds: ['p1', 'p1'] }))).toBe(false);
    expect(malformed(issuePayload({ defaultAfterMissed: 0 }))).toBe(false);
    expect(malformed({ ...issuePayload(), due: null })).toBe(false);
    expect(malformed({ ...issuePayload(), consent: null })).toBe(false);
  });

  test('a due payment books one balanced repayment and a full payoff releases the lien', () => {
    const issued = issuedLoan();
    const first = handleBilateralLoanDueCommand({
      ledger: issued.next,
      pledges: issued.nextPledges,
      contractId: 'loan-1',
      at: DAY,
      payerBalance: 10,
      policy: loanPolicy,
      transactionId: 'due-1',
      borrowerSector: 'agent',
      lenderSector: 'enterprise',
    });
    expect(first.accepted).toBe(true);
    if (!first.accepted || first.transaction === undefined) return;
    expect(calculateCirculatingMoneyDelta(first.transaction)).toBe(0);
    expect(first.transaction.entries[0]).toEqual({
      account: { accountId: 'agent:r1', sector: 'agent' },
      amount: -10,
    });
    expect(first.transaction.entries[1]).toEqual({
      account: { accountId: 'enterprise:bank', sector: 'enterprise' },
      amount: 10,
    });

    const full = handleBilateralLoanRepayCommand({
      ledger: first.next,
      pledges: first.nextPledges,
      contractId: 'loan-1',
      at: 2 * DAY,
      amount: 1_000,
      payerBalance: 1_000,
      policy: loanPolicy,
      transactionId: 'repay-1',
    });
    expect(full.accepted).toBe(true);
    if (!full.accepted || full.transaction === undefined) return;
    expect(calculateCirculatingMoneyDelta(full.transaction)).toBe(0);
    expect(full.nextPledges.pledges.p1?.status).toBe('released');
    expect(full.next.loans['loan-1']?.status).toBe('repaid');
  });

  test('default records the breach, transfers the asset and books no money movement', () => {
    const issued = issuedLoan();
    const missed = handleBilateralLoanDueCommand({
      ledger: issued.next,
      pledges: issued.nextPledges,
      contractId: 'loan-1',
      at: DAY,
      payerBalance: 0,
      policy: loanPolicy,
      transactionId: 'due-1',
    });
    expect(missed.accepted).toBe(true);
    if (!missed.accepted) return;
    expect(missed.transaction).toBeUndefined();
    expect(missed.events[0]?.type).toBe('BilateralLoanBreached');

    const defaulted = handleBilateralLoanDueCommand({
      ledger: missed.next,
      pledges: missed.nextPledges,
      contractId: 'loan-1',
      at: 2 * DAY,
      payerBalance: 0,
      policy: loanPolicy,
      transactionId: 'due-2',
    });
    expect(defaulted.accepted).toBe(true);
    if (!defaulted.accepted) return;
    expect(defaulted.transaction).toBeUndefined();
    expect(defaulted.events.map((event) => event.type)).toEqual([
      'BilateralLoanBreached',
      'BilateralLoanDefaulted',
    ]);
    expect(defaulted.pledgeEvents).toHaveLength(1);
    expect(defaulted.nextPledges.pledges.p1?.status).toBe('defaulted');
    expect(defaulted.next.loans['loan-1']?.status).toBe('defaulted');
  });

  test('refuses an unknown contract, a non-due instant and excess repayment', () => {
    const issued = issuedLoan();
    expect(
      handleBilateralLoanDueCommand({
        ledger: issued.next,
        pledges: issued.nextPledges,
        contractId: 'missing',
        at: DAY,
        payerBalance: 10,
        policy: loanPolicy,
        transactionId: 'x',
      }),
    ).toEqual({ accepted: false, reason: 'bilateral-loan:unknown:missing' });
    expect(
      handleBilateralLoanDueCommand({
        ledger: issued.next,
        pledges: issued.nextPledges,
        contractId: 'loan-1',
        at: 1,
        payerBalance: 10,
        policy: loanPolicy,
        transactionId: 'x',
      }),
    ).toEqual({ accepted: false, reason: 'bilateral-loan:not-due' });
    expect(
      handleBilateralLoanRepayCommand({
        ledger: issued.next,
        pledges: issued.nextPledges,
        contractId: 'loan-1',
        at: 0,
        amount: 10,
        payerBalance: 9,
        policy: loanPolicy,
        transactionId: 'x',
      }),
    ).toEqual({ accepted: false, reason: 'bilateral-loan:insufficient-payer-balance' });
  });
});

describe('the real lien port stops an asset transfer in its owning context', () => {
  const parcel: LandParcel = {
    version: 'land-tenure-v1',
    parcelId: 'parcel-1',
    owner: 'public',
    areaSqm: 100,
    use: 'workshop',
  };
  const lease: LeaseTerms = {
    version: 'land-tenure-v1',
    leaseId: 'lease-1',
    parcelId: 'parcel-1',
    lessorId: 'public',
    lesseeId: 'r1',
    use: 'workshop',
    from: 0,
    to: 100 * DAY,
    rentPerPeriod: 1,
    due: { version: 'due-schedule-v1', cadence: 'daily', firstDueAt: DAY, graceMs: 0 },
    transferable: true,
    subleaseAllowed: true,
  };

  test('a pledged lease cannot be transferred until the lien is released', () => {
    const ledger = createLandTenureLedger([parcel], [lease]);
    const pledge = handleAgentRegisterPledgeCommand({
      command: command({
        pledgeId: 'p-lease',
        assetId: 'lease-1',
        assetKind: 'lease',
        debtorId: 'r1',
        lenderId: 'bank',
        value: 10,
      }),
      ledger: createPledgeLedger(),
    });
    expect(pledge.accepted).toBe(true);
    if (!pledge.accepted) return;
    expect(
      handleLeaseTransferCommand({
        ledger,
        leaseId: 'lease-1',
        fromId: 'r1',
        toId: 'r2',
        at: 10,
        lien: lienPortForPledgeLedger(pledge.next),
      }),
    ).toEqual({ accepted: false, reason: 'lease:pledged' });
    const released = handleAgentReleasePledgeCommand({
      ledger: pledge.next,
      pledgeId: 'p-lease',
      at: 11,
    });
    expect(released.accepted).toBe(true);
    if (!released.accepted) return;
    expect(
      handleLeaseTransferCommand({
        ledger,
        leaseId: 'lease-1',
        fromId: 'r1',
        toId: 'r2',
        at: 12,
        lien: lienPortForPledgeLedger(released.next),
      }).accepted,
    ).toBe(true);
  });

  test('a pledged durable batch cannot be worn below its pledged value', () => {
    const policy: ProcessV2Policy = {
      version: 'production-process-v2',
      recipes: {
        version: 'production-process-v2',
        recipes: [
          {
            version: 'production-process-v2',
            id: 'work',
            inputs: {},
            outputs: {},
            byproducts: {},
            skillRequirements: [{ tier: 'general', workMs: 1_000 }],
            siteCapacity: { semantics: 'time-slot', slots: 1, msPerSlot: 1_000 },
            tools: [{ commodity: 'tool-x', wearPerSession: 10 }],
            industryTag: 'tag-a',
          },
        ],
      },
      maxOpenSessions: 8,
      spoilageCheckpointMs: DAY,
    };
    let state: ProcessV2State = applyProcessV2Event(undefined, {
      type: 'MaterialProcessV2Enabled',
      policy,
    });
    state = applyProcessV2Event(state, {
      type: 'DurableBatchAdded',
      batch: {
        batchId: 'b1',
        commodity: 'tool-x',
        quantity: 1,
        durability: 100,
        durabilityMax: 100,
        acquiredAt: 0,
        ownerId: 'r1',
        stationId: 's1',
      },
    });
    const pledge = handleAgentRegisterPledgeCommand({
      command: command({
        pledgeId: 'p-batch',
        assetId: 'b1',
        assetKind: 'durable-batch',
        debtorId: 'r1',
        lenderId: 'bank',
        value: 95,
      }),
      ledger: createPledgeLedger(),
    });
    expect(pledge.accepted).toBe(true);
    if (!pledge.accepted) return;
    const lien = lienPortForPledgeLedger(pledge.next);
    const start = decideProcessV2(
      state,
      {
        type: 'start-process',
        sessionId: 'session-1',
        processId: 'work',
        actorId: 'r1',
        stationId: 's1',
        siteSlot: 0,
        toolBatchIds: ['b1'],
      },
      10,
      {
        inventoryOf: () => ({}),
        present: () => true,
        skillTier: () => 'general',
        toolInPlace: () => true,
        mayConsume: (assetId, remaining) => lien.mayMove(assetId, remaining).allowed,
      },
    );
    expect(start).toEqual({ accepted: false, reason: 'process-tool-pledged:b1' });
    const released = handleAgentReleasePledgeCommand({
      ledger: pledge.next,
      pledgeId: 'p-batch',
      at: 11,
    });
    expect(released.accepted).toBe(true);
    if (!released.accepted) return;
    const freeLien = lienPortForPledgeLedger(released.next);
    const accepted = decideProcessV2(
      state,
      {
        type: 'start-process',
        sessionId: 'session-1',
        processId: 'work',
        actorId: 'r1',
        stationId: 's1',
        siteSlot: 0,
        toolBatchIds: ['b1'],
      },
      10,
      {
        inventoryOf: () => ({}),
        present: () => true,
        skillTier: () => 'general',
        toolInPlace: () => true,
        mayConsume: (assetId, remaining) => freeLien.mayMove(assetId, remaining).allowed,
      },
    );
    expect(accepted.accepted).toBe(true);
  });

  test('the qualification port lets a higher tier cover lower work and refuses a lower tier', () => {
    const policy: ProcessV2Policy = {
      version: 'production-process-v2',
      recipes: {
        version: 'production-process-v2',
        recipes: [
          {
            version: 'production-process-v2',
            id: 'skilled-only',
            inputs: {},
            outputs: {},
            byproducts: {},
            skillRequirements: [{ tier: 'skilled', workMs: 500 }],
            siteCapacity: { semantics: 'time-slot', slots: 1, msPerSlot: 1_000 },
            tools: [],
            industryTag: 'tag-a',
          },
          {
            version: 'production-process-v2',
            id: 'general-work',
            inputs: {},
            outputs: {},
            byproducts: {},
            skillRequirements: [{ tier: 'general', workMs: 1_000 }],
            siteCapacity: { semantics: 'time-slot', slots: 1, msPerSlot: 1_000 },
            tools: [],
            industryTag: 'tag-a',
          },
        ],
      },
      maxOpenSessions: 8,
      spoilageCheckpointMs: DAY,
    };
    const state: ProcessV2State = applyProcessV2Event(undefined, {
      type: 'MaterialProcessV2Enabled',
      policy,
    });
    let ledger = createSkillTierLedger(skillPolicy, [founding('professional', 'professional')]);
    const general = handleAgentEarnQualificationCommand({
      command: command({ kind: 'practice', residentId: 'general', industryTag: 'tag-a', hours: 1 }),
      ledger,
    });
    expect(general.accepted).toBe(true);
    if (!general.accepted) return;
    ledger = general.next;
    const port = qualificationPortForLedger(ledger);
    const start = (actorId: string, processId: string) =>
      decideProcessV2(
        state,
        {
          type: 'start-process',
          sessionId: `${actorId}:${processId}`,
          processId,
          actorId,
          stationId: 's1',
          siteSlot: 0,
        },
        10,
        {
          inventoryOf: () => ({}),
          present: () => true,
          skillTier: (id, tag) => port.tierFor(id, tag),
          toolInPlace: () => true,
        },
      );
    expect(start('general', 'skilled-only')).toEqual({
      accepted: false,
      reason: 'process-skill-insufficient',
    });
    const covered = start('professional', 'general-work');
    expect(covered.accepted).toBe(true);
    if (!covered.accepted) return;
    const started = covered.events.find((event) => event.type === 'ProcessSessionStarted');
    expect(started?.type).toBe('ProcessSessionStarted');
    if (started?.type === 'ProcessSessionStarted') expect(started.session.workMs).toBe(1_000);
  });

  test('a pledged perishable batch cannot be consumed below its pledged value', () => {
    const policy: ProcessV2Policy = {
      version: 'production-process-v2',
      recipes: {
        version: 'production-process-v2',
        recipes: [
          {
            version: 'production-process-v2',
            id: 'cook',
            inputs: { 'input-x': 1 },
            outputs: {},
            byproducts: {},
            skillRequirements: [{ tier: 'general', workMs: 1_000 }],
            siteCapacity: { semantics: 'time-slot', slots: 1, msPerSlot: 1_000 },
            tools: [],
            industryTag: 'tag-a',
          },
        ],
      },
      maxOpenSessions: 8,
      spoilageCheckpointMs: DAY,
    };
    let state: ProcessV2State = applyProcessV2Event(undefined, {
      type: 'MaterialProcessV2Enabled',
      policy,
    });
    state = applyProcessV2Event(state, {
      type: 'PerishableBatchAdded',
      batch: {
        batchId: 'pb1',
        commodity: 'input-x',
        quantity: 2,
        producedAt: 0,
        ownerId: 'r1',
      },
    });
    const pledge = handleAgentRegisterPledgeCommand({
      command: command({
        pledgeId: 'p-perishable',
        assetId: 'pb1',
        assetKind: 'inventory-batch',
        debtorId: 'r1',
        lenderId: 'bank',
        value: 1.5,
      }),
      ledger: createPledgeLedger(),
    });
    expect(pledge.accepted).toBe(true);
    if (!pledge.accepted) return;
    const lien = lienPortForPledgeLedger(pledge.next);
    const start = decideProcessV2(
      state,
      {
        type: 'start-process',
        sessionId: 'session-2',
        processId: 'cook',
        actorId: 'r1',
        stationId: 's1',
        siteSlot: 0,
      },
      10,
      {
        inventoryOf: () => ({ 'input-x': 2 }),
        present: () => true,
        skillTier: () => 'general',
        toolInPlace: () => true,
        mayConsume: (assetId, remaining) => lien.mayMove(assetId, remaining).allowed,
      },
    );
    expect(start).toEqual({ accepted: false, reason: 'process-input-pledged:pb1' });
  });
});
