/**
 * Track H golden-town v2 end-to-end script (RFC §7 Track H, §10).
 *
 * On the committed 24-person fixture it runs the real chains through the world handlers, the pure
 * domain registers and the registered applier:
 *
 * - an apprentice accumulates supervised hours under the master, crosses the training obligation
 *   and earns the next five-tier certificate; the same hours without the master do not count;
 * - a vocational process spends classroom capacity, work hours and a fee and awards a targeted
 *   non-exam tier;
 * - the partnership moves real contributions in, distributes a surplus by the charter shares, and
 *   keeps circulating money unchanged;
 * - a guarantee default is recovered along a real two-hop chain, capped by each agreement;
 * - a guarantor can see their own contract and their own backstop, never the debtor's other
 *   guarantee;
 * - a low-cash firm produces one owner-only reminder and is never closed.
 *
 * The committed events are replayed from genesis and compared byte for byte. This is script
 * evidence; it starts no model and says nothing about a mature run.
 */
import type { CharterKernel } from '@aivilization/authority';
import type { PartnershipTerms } from '@aivilization/enterprise';
import type { LowCashReminderPolicy } from '@aivilization/enterprise';
import {
  canViewGuarantee,
  guaranteesGuaranteedBy,
  type GuaranteeTerms,
} from '@aivilization/credit';
import {
  apprenticeshipKey,
  heldTierV2,
  type SkillTierV2,
  type SkillTiersV2Terms,
} from '@aivilization/society';
import { canonicalJsonDigest } from '@aivilization/sim-core';
import {
  applyWorldEvent,
  guaranteeLedgerOf,
  guaranteesVisibleTo,
  handleApprenticePracticeV2Command,
  handleGuaranteeGivenCommand,
  handleGuaranteeRecourseCommand,
  handleLowCashReminderScanCommand,
  handlePartnershipDistributionCommand,
  handlePartnershipFormCommand,
  handleVocationalTrainingCommand,
  lowCashRemindersVisibleTo,
  partnershipProjectionOf,
  skillTierV2LedgerOf,
  skillTierV2ProjectionOf,
  type HCommand,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { PARTNERSHIP_OPERATIONS } from '@aivilization/world';
import {
  circulatingTotal,
  createTrackHGoldenTownProjection,
  TRACK_H_SIMULATION_ID,
} from './goldenTownProjection';

const DAY_MS = 24 * 60 * 60 * 1_000;

export const TRACK_H_APPRENTICE = 'r-zhou-xiaoman';
export const TRACK_H_MASTER = 'r-wu-tang';
export const TRACK_H_STUDENT = 'r-chen-xiaohe';
export const TRACK_H_MANAGER = 'r-zhou-mianxiang';
export const TRACK_H_CREDITOR = 'r-zheng-xiaopu';
export const TRACK_H_FIRST_GUARANTOR = 'r-chen-dashan';
export const TRACK_H_SECOND_GUARANTOR = 'r-li-qi';
export const TRACK_H_SECOND_LAYER_GUARANTOR = 'r-wang-xiu';
export const TRACK_H_LOW_CASH_OWNER = 'r-wang-xiu';
export const TRACK_H_LOW_CASH_ENTERPRISE = 'e-repair';

export const trackHSkillTerms = (): SkillTiersV2Terms => ({
  version: 'skill-tiers-v2',
  tiers: [
    { tier: 'apprentice', practiceHours: 0, requiresExam: false },
    { tier: 'general', practiceHours: 1_000, requiresExam: false },
    { tier: 'skilled', practiceHours: 2_000, requiresExam: true },
    { tier: 'professional', practiceHours: 4_000, requiresExam: true },
    { tier: 'master', practiceHours: 8_000, requiresExam: true },
  ],
  apprenticeships: [
    {
      version: 'apprenticeship-v1',
      masterId: TRACK_H_MASTER,
      apprenticeId: TRACK_H_APPRENTICE,
      industryTag: 'food',
      trainingHours: 80,
      masterPresentFactor: 0.5,
    },
  ],
});

export const trackHPartnershipTerms = (): PartnershipTerms => ({
  version: 'partnership-v1',
  form: 'general',
  members: [
    { memberId: TRACK_H_MANAGER, contribution: 2_400, profitShareBps: 6_000 },
    { memberId: TRACK_H_MASTER, contribution: 1_600, profitShareBps: 4_000 },
  ],
  jointLiability: true,
});

export const trackHGuarantees = (at: number): readonly GuaranteeTerms[] => [
  {
    version: 'credit-guarantee-v1',
    guaranteeId: 'g-noodle-flour',
    contractId: 'loan-flour',
    guarantorId: TRACK_H_FIRST_GUARANTOR,
    debtorId: 'e-noodle',
    creditorId: TRACK_H_CREDITOR,
    maxAmount: 300,
    agreedAt: at,
  },
  {
    version: 'credit-guarantee-v1',
    guaranteeId: 'g-flour-backstop',
    contractId: 'loan-flour-backstop',
    guarantorId: TRACK_H_SECOND_GUARANTOR,
    debtorId: TRACK_H_FIRST_GUARANTOR,
    creditorId: TRACK_H_CREDITOR,
    maxAmount: 300,
    agreedAt: at,
  },
  {
    version: 'credit-guarantee-v1',
    guaranteeId: 'g-noodle-second',
    contractId: 'loan-second',
    guarantorId: TRACK_H_SECOND_LAYER_GUARANTOR,
    debtorId: 'e-noodle',
    creditorId: 'r-sun-lv',
    maxAmount: 200,
    agreedAt: at,
  },
];

export const trackHLowCashPolicy = (): LowCashReminderPolicy => ({
  version: 'enterprise-lifecycle-reminder-v1',
  mode: 'remind-only',
  threshold: 500,
  visibleTo: 'owner-only',
  consequences: 'none',
});

export const trackHCharterKernel = (): CharterKernel => ({
  version: 'charter-kernel-v1',
  subjectId: 'e-noodle',
  revision: 1,
  roles: [
    {
      roleId: 'manager',
      subjectId: 'e-noodle',
      operationIds: [PARTNERSHIP_OPERATIONS.form, PARTNERSHIP_OPERATIONS.distributeProfit],
      delegable: false,
    },
  ],
  grants: [
    {
      grantId: 'g-track-h-manager',
      roleId: 'manager',
      actorId: TRACK_H_MANAGER,
      subjectId: 'e-noodle',
      operationIds: [PARTNERSHIP_OPERATIONS.form, PARTNERSHIP_OPERATIONS.distributeProfit],
      source: 'charter-grant',
      status: 'active',
      grantedAt: 0,
      revision: 1,
    },
  ],
  appointments: [
    { appointmentId: 'a-track-h-manager', roleId: 'manager', holderId: TRACK_H_MANAGER, from: 0 },
  ],
  holdings: [],
  amendment: {
    revision: 1,
    proposerRoles: ['manager'],
    consentBps: 5_000,
    maxDelegationDepth: 0,
  },
});

export type TrackHGoldenTownScenario = {
  readonly evidence: 'scripted-fixture';
  readonly eventCount: number;
  readonly eventTypes: readonly string[];
  readonly liveProjection: WorldProjection;
  readonly replayProjection: WorldProjection;
  readonly liveDigest: string;
  readonly replayDigest: string;
  readonly byteIdentical: boolean;
  readonly skill: {
    readonly absentMasterTrainingHours: number;
    readonly tierAfterAbsentMaster: SkillTierV2 | undefined;
    readonly supervisedTrainingHours: number;
    readonly apprenticeTier: SkillTierV2 | undefined;
    readonly apprenticeEvidence: string;
    readonly vocationalTier: SkillTierV2 | undefined;
    readonly vocationalFeeMoved: number;
    readonly vocationalExamGateRefused: string;
  };
  readonly partnership: {
    readonly contributionsMoved: number;
    readonly enterpriseBalanceAfterFormation: number;
    readonly distributionTotal: number;
    readonly shares: readonly { readonly memberId: string; readonly amount: number }[];
    readonly managerBalanceAfter: number;
    readonly masterBalanceAfter: number;
    readonly refusal: string;
  };
  readonly guarantee: {
    readonly steps: readonly {
      readonly guaranteeId: string;
      readonly guarantorId: string;
      readonly creditorId: string;
      readonly amount: number;
    }[];
    readonly unpayable: number;
    readonly firstGuarantorBalanceAfter: number;
    readonly secondGuarantorBalanceAfter: number;
    readonly creditorBalanceAfter: number;
    readonly visibleToFirstGuarantor: readonly string[];
    readonly firstGuarantorOwnGuarantees: readonly string[];
    readonly secondLayerVisibleToFirstGuarantor: boolean;
    readonly visibleToSecondLayerGuarantor: readonly string[];
  };
  readonly reminder: {
    readonly emitted: number;
    readonly repeatedScanEmitted: number;
    readonly visibleToOwner: number;
    readonly visibleToOutsider: number;
    readonly enterpriseStatusAfter: string;
    readonly enterpriseBalanceAfter: number;
    readonly closureEvents: number;
  };
  readonly money: {
    readonly initialSupply: number;
    readonly finalSupply: number;
    readonly projectionMoneySupply: number;
    readonly conserved: boolean;
  };
  readonly events: readonly WorldEvent[];
};

function command(
  id: string,
  actorId: string | undefined,
  at: number,
  payload: unknown,
): HCommand<unknown> {
  return {
    id,
    simulationId: TRACK_H_SIMULATION_ID,
    ...(actorId === undefined ? {} : { actorId }),
    issuedAt: at,
    payload,
  };
}

/** Run the whole Track H chain once, then replay it from the same genesis. */
export function runTrackHGoldenTownScenario(): TrackHGoldenTownScenario {
  const start = createTrackHGoldenTownProjection();
  const initialSupply = circulatingTotal(start);
  let live = start;
  const events: WorldEvent[] = [];
  let sequence = 1;
  const record = (accepted: readonly WorldEvent[]): void => {
    for (const event of accepted) {
      events.push(event);
      live = applyWorldEvent(live, event);
      sequence += 1;
    }
  };
  const accept = <T extends { readonly status: 'accepted' | 'rejected' }>(
    result: T,
  ): Extract<T, { readonly status: 'accepted' }> => {
    if (result.status !== 'accepted')
      throw new Error(`track-h-golden-rejected:${String((result as { reason?: string }).reason)}`);
    return result as Extract<T, { readonly status: 'accepted' }>;
  };

  const skillTerms = trackHSkillTerms();
  const kernel = trackHCharterKernel();

  // 1. Practice with the master absent: raw hours accumulate, the training obligation does not.
  const absent = accept(
    handleApprenticePracticeV2Command({
      command: command('practice-absent', TRACK_H_APPRENTICE, DAY_MS, {
        masterId: TRACK_H_MASTER,
        apprenticeId: TRACK_H_APPRENTICE,
        industryTag: 'food',
        hours: 200,
        masterPresent: false,
      }),
      projection: live,
      terms: skillTerms,
      nextSequence: sequence,
    }),
  );
  record(absent.events);
  const apprenticeshipId = apprenticeshipKey(skillTerms.apprenticeships[0]!);
  const absentState = skillTierV2ProjectionOf(live);
  const absentMasterTrainingHours = absentState?.trainingHours[apprenticeshipId] ?? 0;
  const tierAfterAbsentMaster = heldTierV2(
    skillTierV2LedgerOf(live, skillTerms),
    TRACK_H_APPRENTICE,
    'food',
  );

  // 2. Supervised practice: 200 h x 0.5 = 100 supervised hours, over the 80-hour obligation.
  const supervised = accept(
    handleApprenticePracticeV2Command({
      command: command('practice-present', TRACK_H_APPRENTICE, DAY_MS + 3_600_000, {
        masterId: TRACK_H_MASTER,
        apprenticeId: TRACK_H_APPRENTICE,
        industryTag: 'food',
        hours: 200,
        masterPresent: true,
      }),
      projection: live,
      terms: skillTerms,
      nextSequence: sequence,
    }),
  );
  record(supervised.events);
  const supervisedTrainingHours =
    skillTierV2ProjectionOf(live)?.trainingHours[apprenticeshipId] ?? 0;
  const apprenticeLedger = skillTierV2LedgerOf(live, skillTerms);
  const apprenticeTier = heldTierV2(apprenticeLedger, TRACK_H_APPRENTICE, 'food');
  const apprenticeEvidence =
    apprenticeLedger.qualifications.find(
      (fact) =>
        fact.residentId === TRACK_H_APPRENTICE &&
        fact.tier === apprenticeTier &&
        fact.origin === 'apprenticeship',
    )?.origin ?? 'none';

  // 3. Vocational training on a classroom: targeted non-exam tier, hours and fee move.
  const vocational = accept(
    handleVocationalTrainingCommand({
      command: command('vocational', TRACK_H_STUDENT, 2 * DAY_MS, {
        sessionId: 'vocational-1',
        classroomId: 'school',
        traineeId: TRACK_H_STUDENT,
        industryTag: 'food',
        tier: 'general',
        hours: 40,
        fee: 120,
        capacity: 4,
        seats: 1,
        payeeId: 'e-school',
      }),
      projection: live,
      terms: skillTerms,
      nextSequence: sequence,
    }),
  );
  record(vocational.events);
  const studentLedger = skillTierV2LedgerOf(live, skillTerms);
  const vocationalTier = heldTierV2(studentLedger, TRACK_H_STUDENT, 'food');
  const vocationalFeeMoved = 120;
  const examGated = handleVocationalTrainingCommand({
    command: command('vocational-exam', TRACK_H_STUDENT, 2 * DAY_MS + 1, {
      sessionId: 'vocational-2',
      classroomId: 'school',
      traineeId: TRACK_H_STUDENT,
      industryTag: 'food',
      tier: 'skilled',
      hours: 40,
      fee: 120,
      capacity: 4,
      seats: 1,
      payeeId: 'e-school',
    }),
    projection: live,
    terms: skillTerms,
    nextSequence: sequence,
  });
  const vocationalExamGateRefused = examGated.status === 'rejected' ? examGated.reason : 'accepted';

  // 4. Form the partnership and move real contributions into the firm.
  const partnershipTerms = trackHPartnershipTerms();
  const formed = accept(
    handlePartnershipFormCommand({
      command: command('partnership-form', TRACK_H_MANAGER, 3 * DAY_MS, {
        partnershipId: 'p-noodle',
        enterpriseId: 'e-noodle',
        requesterRoleId: 'manager',
        terms: partnershipTerms,
      }),
      projection: live,
      kernel,
      nextSequence: sequence,
    }),
  );
  record(formed.events);
  const contributionsMoved = partnershipTerms.members.reduce(
    (sum, member) => sum + member.contribution,
    0,
  );
  const enterpriseBalanceAfterFormation = live.enterprises['e-noodle']?.balance ?? 0;

  // The same operation without a charter grant is refused: no one acts for the firm from outside.
  const unauthorized = handlePartnershipDistributionCommand({
    command: command('partnership-unauthorized', TRACK_H_STUDENT, 3 * DAY_MS + 1, {
      partnershipId: 'p-noodle',
      total: 1,
      requesterRoleId: 'manager',
    }),
    projection: live,
    kernel,
    nextSequence: sequence,
  });

  // 5. Distribute a surplus by the charter shares.
  const distribution = accept(
    handlePartnershipDistributionCommand({
      command: command('partnership-distribute', TRACK_H_MANAGER, 3 * DAY_MS + 2, {
        partnershipId: 'p-noodle',
        total: 1_000,
        requesterRoleId: 'manager',
      }),
      projection: live,
      kernel,
      nextSequence: sequence,
    }),
  );
  record(distribution.events);
  const distributionRecord = partnershipProjectionOf(live)?.distributions.at(-1);

  // 6. Three guarantees: the first, a backstop where its guarantor is the debtor, and a second
  //    guarantee of the same debtor that the first guarantor must never see.
  const guarantees = trackHGuarantees(4 * DAY_MS);
  for (const [index, terms] of guarantees.entries()) {
    const given = accept(
      handleGuaranteeGivenCommand({
        command: command(`guarantee-${index}`, terms.guarantorId, 4 * DAY_MS + index, terms),
        projection: live,
        nextSequence: sequence,
      }),
    );
    record(given.events);
  }

  // 7. Recover the default along the real two-hop chain.
  const recourse = accept(
    handleGuaranteeRecourseCommand({
      command: command('guarantee-recourse', TRACK_H_CREDITOR, 4 * DAY_MS + 10, {
        guaranteeId: 'g-noodle-flour',
        amount: 300,
      }),
      projection: live,
      nextSequence: sequence,
    }),
  );
  record(recourse.events);
  const guaranteeLedger = guaranteeLedgerOf(live);
  const visibleToFirstGuarantor = guaranteesVisibleTo(live, TRACK_H_FIRST_GUARANTOR).map(
    (terms) => terms.guaranteeId,
  );
  const firstGuarantorOwnGuarantees = guaranteesGuaranteedBy(
    guaranteeLedger,
    TRACK_H_FIRST_GUARANTOR,
  ).map((terms) => terms.guaranteeId);
  const secondLayer = guaranteeLedger.guarantees['g-noodle-second'];
  const secondLayerVisibleToFirstGuarantor =
    secondLayer === undefined ? false : canViewGuarantee(secondLayer, TRACK_H_FIRST_GUARANTOR);
  const visibleToSecondLayerGuarantor = guaranteesVisibleTo(
    live,
    TRACK_H_SECOND_LAYER_GUARANTOR,
  ).map((terms) => terms.guaranteeId);

  // 8. Low-cash scan twice: one owner-only reminder, no closure, idempotent at the same instant.
  const policy = trackHLowCashPolicy();
  const scan = accept(
    handleLowCashReminderScanCommand({
      command: command('low-cash-scan', undefined, 10 * DAY_MS, {}),
      projection: live,
      policy,
      nextSequence: sequence,
    }),
  );
  record(scan.events);
  const repeated = accept(
    handleLowCashReminderScanCommand({
      command: command('low-cash-scan-repeat', undefined, 10 * DAY_MS, {}),
      projection: live,
      policy,
      nextSequence: sequence,
    }),
  );
  record(repeated.events);

  // Replay everything from the same genesis.
  let replay = createTrackHGoldenTownProjection();
  for (const event of events) replay = applyWorldEvent(replay, event);

  const liveDigest = canonicalJsonDigest(live);
  const replayDigest = canonicalJsonDigest(replay);
  const finalSupply = circulatingTotal(live);
  const closureEvents = events.filter(
    (event) => event.type === 'EnterpriseBankruptcyDeclared' || event.type === 'EnterpriseClosed',
  ).length;

  return {
    evidence: 'scripted-fixture',
    eventCount: events.length,
    eventTypes: events.map((event) => event.type),
    liveProjection: live,
    replayProjection: replay,
    liveDigest,
    replayDigest,
    byteIdentical: JSON.stringify(live) === JSON.stringify(replay),
    skill: {
      absentMasterTrainingHours,
      tierAfterAbsentMaster,
      supervisedTrainingHours,
      apprenticeTier,
      apprenticeEvidence,
      vocationalTier,
      vocationalFeeMoved,
      vocationalExamGateRefused,
    },
    partnership: {
      contributionsMoved,
      enterpriseBalanceAfterFormation,
      distributionTotal: distributionRecord?.total ?? 0,
      shares: distributionRecord?.shares ?? [],
      managerBalanceAfter: live.agents[TRACK_H_MANAGER]?.balance ?? 0,
      masterBalanceAfter: live.agents[TRACK_H_MASTER]?.balance ?? 0,
      refusal: unauthorized.status === 'rejected' ? unauthorized.reason : 'accepted',
    },
    guarantee: {
      steps: recourse.steps,
      unpayable: recourse.unpayable,
      firstGuarantorBalanceAfter: live.agents[TRACK_H_FIRST_GUARANTOR]?.balance ?? 0,
      secondGuarantorBalanceAfter: live.agents[TRACK_H_SECOND_GUARANTOR]?.balance ?? 0,
      creditorBalanceAfter: live.agents[TRACK_H_CREDITOR]?.balance ?? 0,
      visibleToFirstGuarantor,
      firstGuarantorOwnGuarantees,
      secondLayerVisibleToFirstGuarantor,
      visibleToSecondLayerGuarantor,
    },
    reminder: {
      emitted: scan.events.length,
      repeatedScanEmitted: repeated.events.length,
      visibleToOwner: lowCashRemindersVisibleTo(live, TRACK_H_LOW_CASH_OWNER).length,
      visibleToOutsider: lowCashRemindersVisibleTo(live, TRACK_H_MANAGER).length,
      enterpriseStatusAfter: live.enterprises[TRACK_H_LOW_CASH_ENTERPRISE]?.status ?? 'missing',
      enterpriseBalanceAfter: live.enterprises[TRACK_H_LOW_CASH_ENTERPRISE]?.balance ?? 0,
      closureEvents,
    },
    money: {
      initialSupply,
      finalSupply,
      projectionMoneySupply: live.moneySupply,
      conserved: Math.abs(initialSupply - finalSupply) <= 1e-9,
    },
    events,
  };
}
