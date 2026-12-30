import { floorCents, roundCents, refusal, type RefusalReason } from '@aivilization/sim-core';
import {
  PUBLIC_OFFICES_GRANT,
  type PublicAction,
  type PublicDecision,
  type PublicGovernanceState,
  type PublicOfficesGrant,
  type PublicProposal,
} from './model';
import {
  assertPublicAction,
  assertPublicGrant,
  publicId,
  publicText,
  publicTime,
} from './validation';
import { sameSetting } from './settingChange';
import {
  assertOfficeNotice,
  officeNoticeMs,
  OFFICE_NOTICE_SETTING_KINDS,
  PUBLIC_OFFICES_NOTICE_VERSION,
  type OfficeNotice,
} from './officeNotice';

/**
 * public-offices-v1: a few preset public offices, each filled by election. Who stands, who votes
 * and what a holder does with the office are the residents' choice; the code only counts, pays the
 * salary it can and lets a holder issue the actions the office lists, alone and at once.
 */
export const PUBLIC_OFFICES_POLICY = {
  version: PUBLIC_OFFICES_GRANT.version,
  dayMs: 86_400_000,
  /** The first election of every seat closes this long after founding (the end of day one). */
  firstCloseAfterMs: 86_400_000,
  /** A seat left without a holder (no candidate, removal, death) elects again this much later. */
  vacancyCloseAfterMs: 86_400_000,
  maxOffices: 16,
  minTermMs: 86_400_000,
  maxTermMs: 30 * 86_400_000,
  maxSalaryPerDay: 100_000,
  maxCandidatesPerSeat: 10_000,
  maxStatementLength: 500,
  maxActTextLength: 2_000,
} as const;
/**
 * A town's money scale for its offices, from its definition: the highest daily salary a seat may
 * pay. A town whose definition gives one runs `public-offices-v2`, the same offices with that
 * bound; without one it runs `public-offices-v1` and its bound above, unchanged.
 */
export type OfficeScale = { readonly maxSalaryPerDay: number };
export const PUBLIC_OFFICES_SCALED_VERSION = 'public-offices-v2';
/**
 * public-offices-v3: the checks on an office that the code enforces, from the town's definition.
 * A holder acts alone and at once, so what one act can do is bounded: the public money an office
 * pays out within one day is at most `maxDailyPayShare` of the treasury (more takes a direct
 * vote), and a standing setting an office changes moves each number by at most a factor of
 * `maxParameterStep` either way (a zero stays a zero; more takes a direct vote). Under v3 a holder
 * also cannot pay an enterprise they control, own or work for, or a common account of a
 * collective they belong to, and a candidate with no valid ballot is never seated.
 */
export type OfficeChecks = {
  /** Of the treasury balance at the act; in (0, 1]. */
  readonly maxDailyPayShare: number;
  /** Each number of a setting stays within [old / step, old × step]; at least 1. */
  readonly maxParameterStep: number;
};
export const PUBLIC_OFFICES_CHECKED_VERSION = 'public-offices-v3';
export type PublicOfficesPolicy =
  | typeof PUBLIC_OFFICES_POLICY
  | (Omit<typeof PUBLIC_OFFICES_POLICY, 'version' | 'maxSalaryPerDay'> & {
      readonly version: typeof PUBLIC_OFFICES_SCALED_VERSION;
      readonly maxSalaryPerDay: number;
    })
  | (Omit<typeof PUBLIC_OFFICES_POLICY, 'version' | 'maxSalaryPerDay'> & {
      readonly version: typeof PUBLIC_OFFICES_CHECKED_VERSION;
      readonly maxSalaryPerDay: number;
      readonly checks: OfficeChecks;
    })
  | (Omit<typeof PUBLIC_OFFICES_POLICY, 'version' | 'maxSalaryPerDay'> & {
      readonly version: typeof PUBLIC_OFFICES_NOTICE_VERSION;
      readonly maxSalaryPerDay: number;
      readonly checks: OfficeChecks;
      readonly notice: OfficeNotice;
    });
/** Throws `invalid-office-checks`. */
export function assertOfficeChecks(checks: OfficeChecks): void {
  const share = checks?.maxDailyPayShare,
    step = checks?.maxParameterStep;
  if (
    typeof checks !== 'object' ||
    checks === null ||
    Array.isArray(checks) ||
    Object.keys(checks).length !== 2 ||
    typeof share !== 'number' ||
    !Number.isFinite(share) ||
    share <= 0 ||
    share > 1 ||
    typeof step !== 'number' ||
    !Number.isFinite(step) ||
    step < 1
  )
    throw Error('invalid-office-checks');
}
/** Throws `invalid-office-scale`. */
export function assertOfficeScale(scale: OfficeScale): void {
  const max = scale?.maxSalaryPerDay;
  if (
    typeof scale !== 'object' ||
    Array.isArray(scale) ||
    Object.keys(scale).length !== 1 ||
    typeof max !== 'number' ||
    !Number.isFinite(max) ||
    max <= 0 ||
    max > Number.MAX_SAFE_INTEGER
  )
    throw Error('invalid-office-scale');
}
/**
 * The offices policy a town runs: v1 without a scale, v2 with the scale's salary bound, v3 when
 * the town's definition gives checks (with the scale's salary bound, or v1's without one).
 */
export function publicOfficesPolicy(
  scale?: OfficeScale,
  checks?: OfficeChecks,
  notice?: OfficeNotice,
): PublicOfficesPolicy {
  if (notice !== undefined) {
    if (checks === undefined) throw Error('office-notice-requires-checks');
    assertOfficeChecks(checks);
    assertOfficeNotice(notice);
    if (scale !== undefined) assertOfficeScale(scale);
    return {
      ...PUBLIC_OFFICES_POLICY,
      version: PUBLIC_OFFICES_NOTICE_VERSION,
      maxSalaryPerDay: scale?.maxSalaryPerDay ?? PUBLIC_OFFICES_POLICY.maxSalaryPerDay,
      checks: {
        maxDailyPayShare: checks.maxDailyPayShare,
        maxParameterStep: checks.maxParameterStep,
      },
      notice: {
        settingNoticeMs: notice.settingNoticeMs,
        largePaymentNoticeMs: notice.largePaymentNoticeMs,
        largePaymentShare: notice.largePaymentShare,
        seatingNoticeMs: notice.seatingNoticeMs,
      },
    };
  }
  if (checks !== undefined) {
    assertOfficeChecks(checks);
    if (scale !== undefined) assertOfficeScale(scale);
    return {
      ...PUBLIC_OFFICES_POLICY,
      version: PUBLIC_OFFICES_CHECKED_VERSION,
      maxSalaryPerDay: scale?.maxSalaryPerDay ?? PUBLIC_OFFICES_POLICY.maxSalaryPerDay,
      checks: {
        maxDailyPayShare: checks.maxDailyPayShare,
        maxParameterStep: checks.maxParameterStep,
      },
    };
  }
  if (scale === undefined) return PUBLIC_OFFICES_POLICY;
  assertOfficeScale(scale);
  return {
    ...PUBLIC_OFFICES_POLICY,
    version: PUBLIC_OFFICES_SCALED_VERSION,
    maxSalaryPerDay: scale.maxSalaryPerDay,
  };
}
/** The checks an offices policy enforces (undefined before v3). */
export function officeChecksOf(policy: PublicOfficesPolicy): OfficeChecks | undefined {
  return policy.version === PUBLIC_OFFICES_CHECKED_VERSION ||
    policy.version === PUBLIC_OFFICES_NOTICE_VERSION
    ? { ...policy.checks }
    : undefined;
}
/** The notice rules an offices policy publishes acts under (undefined before v4). */
export function officeNoticeOf(policy: PublicOfficesPolicy): OfficeNotice | undefined {
  return policy.version === PUBLIC_OFFICES_NOTICE_VERSION ? { ...policy.notice } : undefined;
}
/**
 * The offices grant of a town of this scale; with checks, the v3 grant, which records the scale
 * (v1's salary bound without one) and the checks its offices are held to.
 */
export function publicOfficesGrant(
  scale?: OfficeScale,
  checks?: OfficeChecks,
  notice?: OfficeNotice,
): PublicOfficesGrant {
  if (notice !== undefined) {
    if (checks === undefined) throw Error('office-notice-requires-checks');
    const policy = publicOfficesPolicy(scale, checks, notice);
    return {
      ...PUBLIC_OFFICES_GRANT,
      version: PUBLIC_OFFICES_NOTICE_VERSION,
      scale: { maxSalaryPerDay: policy.maxSalaryPerDay },
      checks: {
        maxDailyPayShare: checks.maxDailyPayShare,
        maxParameterStep: checks.maxParameterStep,
      },
      notice: {
        settingNoticeMs: notice.settingNoticeMs,
        largePaymentNoticeMs: notice.largePaymentNoticeMs,
        largePaymentShare: notice.largePaymentShare,
        seatingNoticeMs: notice.seatingNoticeMs,
      },
    };
  }
  if (checks !== undefined) {
    const policy = publicOfficesPolicy(scale, checks);
    return {
      ...PUBLIC_OFFICES_GRANT,
      version: PUBLIC_OFFICES_CHECKED_VERSION,
      scale: { maxSalaryPerDay: policy.maxSalaryPerDay },
      checks: {
        maxDailyPayShare: checks.maxDailyPayShare,
        maxParameterStep: checks.maxParameterStep,
      },
    };
  }
  if (scale === undefined) return PUBLIC_OFFICES_GRANT;
  assertOfficeScale(scale);
  return {
    ...PUBLIC_OFFICES_GRANT,
    version: PUBLIC_OFFICES_SCALED_VERSION,
    scale: { maxSalaryPerDay: scale.maxSalaryPerDay },
  };
}
/** What an office may do: a public action by itself, or judge the town's cases. */
export type OfficeLever = PublicAction['kind'] | 'rule-case';
/** What an office may list: never the procedure itself, invalidation or removal (direct procedure only). */
export const OFFICE_ACTION_KINDS = [
  'set-tax',
  'set-budget',
  'set-subsidy',
  'set-housing',
  'set-employment',
  'pay',
  'set-bank',
  'set-relief',
  'set-logistics',
  'set-sector-tax',
  'set-town-rule',
  'set-state-owned',
  /** The judge's: whoever holds it rules the town's cases (agreements-v1). It is no public action. */
  'rule-case',
] as const satisfies readonly OfficeLever[];
export type PublicOffice = {
  readonly id: string;
  readonly title: string;
  readonly actions: readonly OfficeLever[];
  readonly termMs: number;
  /** Paid from the treasury to the holder, pro rata, at each settlement; what it cannot pay lapses. */
  readonly salaryPerDay: number;
};
export type PublicOfficeCandidate = {
  readonly residentId: string;
  /** Attributed text with no effect. */
  readonly statement: string;
  readonly at: number;
  /** Town-wide candidacy order: the earlier candidacy wins a tie. */
  readonly order: number;
};
export type PublicOfficeBallot = {
  readonly voterId: string;
  readonly candidateId: string;
  readonly at: number;
  /** Who of their household cast it, where that was somebody else. */
  readonly castBy?: string;
};
export type PublicOfficeHolder = {
  readonly residentId: string;
  readonly since: number;
  readonly until: number;
};
/** public-offices-v4: a winner published before taking the seat; the incumbent stays until `seatsAt`. */
export type PublicOfficeElect = {
  readonly residentId: string;
  readonly electedAt: number;
  readonly seatsAt: number;
};
export type PublicOfficeSeat = {
  readonly officeId: string;
  readonly revision: number;
  readonly holder?: PublicOfficeHolder;
  /** public-offices-v4: the winner waiting to take the seat at `seatsAt`. */
  readonly elect?: PublicOfficeElect;
  /** The open election for the next holder closes here. */
  readonly electionClosesAt: number;
  readonly candidates: Readonly<Record<string, PublicOfficeCandidate>>;
  readonly candidateCount: number;
  /** One ballot per voter, changeable until the close; a ballot for a withdrawn candidate is void. */
  readonly ballots: Readonly<Record<string, PublicOfficeBallot>>;
  readonly salaryAccruedThrough: number;
  readonly salaryPaid: number;
  readonly salaryLapsed: number;
  /** The latest close, for anyone who wants the count. */
  readonly lastElection?: PublicOfficeElection;
};
/** An office act as recorded: public, attributed and in force until residents invalidate it. */
export type PublicOfficeAct = {
  readonly id: string;
  readonly officeId: string;
  readonly holderId: string;
  readonly at: number;
  readonly action: PublicAction;
  readonly text?: string;
  readonly effectIds: readonly string[];
  /**
   * For a standing setting: the setting the act replaced, as the action that restores it
   * (expectedRevision is the revision the act produced). Absent for one-off acts (pay, control).
   */
  readonly replaced?: PublicAction;
  readonly revision: number;
  /** public-offices-v4: `pending-notice` awaits its deadline; `lapsed` failed when it came. */
  readonly status: 'in-force' | 'invalidated' | 'pending-notice' | 'lapsed';
  readonly invalidatedByProposal?: string;
  /** public-offices-v4: when a pending notice takes effect or lapses. */
  readonly effectiveAt?: number;
  /** public-offices-v4: when the act in fact took effect (absent for pending and lapsed). */
  readonly tookEffectAt?: number;
  /** public-offices-v4: why a pending notice lapsed at its deadline. */
  readonly lapsedReason?: string;
};
export type PublicOfficesState = {
  readonly policy: PublicOfficesPolicy;
  readonly offices: readonly PublicOffice[];
  readonly seats: Readonly<Record<string, PublicOfficeSeat>>;
  readonly acts: Readonly<Record<string, PublicOfficeAct>>;
  readonly actCount: number;
  readonly candidacyCount: number;
  readonly foundedAt: number;
  /** The next daily salary settlement. */
  readonly nextSalaryAt: number;
};
export type PublicOfficeEvent =
  | {
      readonly type: 'PublicOfficeCandidacyChanged';
      readonly officeId: string;
      readonly actorId: string;
      readonly at: number;
      readonly previousSeatRevision: number;
      /** null: withdrawn. */
      readonly candidacy: PublicOfficeCandidate | null;
    }
  | {
      readonly type: 'PublicOfficeBallotCast';
      readonly officeId: string;
      readonly actorId: string;
      readonly at: number;
      readonly previousSeatRevision: number;
      readonly candidateId: string;
      readonly castBy?: string;
    }
  | {
      readonly type: 'PublicOfficeActed';
      readonly actorId: string;
      readonly at: number;
      readonly act: PublicOfficeAct;
    }
  | {
      readonly type: 'PublicOfficeActInvalidated';
      readonly actId: string;
      readonly previousRevision: number;
      readonly byProposalId: string;
    }
  | {
      /** public-offices-v4: a pending notice reached its deadline and took effect or lapsed. */
      readonly type: 'PublicOfficeNoticeEnded';
      readonly actId: string;
      readonly previousRevision: number;
      readonly at: number;
      readonly outcome: 'in-force' | 'lapsed';
      readonly reason?: string;
      /** In force: the setting the act replaced, as `PublicOfficeAct.replaced`. */
      readonly replaced?: PublicAction;
    }
  | {
      /** Its turn came, and the day's money had been spent on something else: it waits for the next. */
      readonly type: 'PublicOfficePaymentPutOff';
      readonly actId: string;
      readonly previousRevision: number;
      readonly at: number;
      readonly until: number;
    }
  | {
      readonly type: 'PublicOfficerRemoved';
      readonly officeId: string;
      readonly holderId: string;
      readonly byProposalId: string;
      readonly at: number;
      readonly previousSeatRevision: number;
      readonly electionClosesAt: number;
    };
export type PublicOfficeElection = {
  readonly officeId: string;
  readonly at: number;
  /** Valid ballots per standing candidate, in rank order (votes, then earlier candidacy). */
  readonly tally: readonly { readonly candidateId: string; readonly votes: number }[];
  readonly validBallots: number;
  readonly winnerId: string | null;
  /** Ranked first here but seated elsewhere, or holding another seat, and so passed over. */
  readonly passedOver: readonly string[];
  readonly electionClosesAt: number;
};
/** One settlement at a time boundary: salaries, seats a death emptied, then the elections due. */
export type PublicOfficesSettlement = {
  readonly policyVersion: PublicOfficesPolicy['version'];
  readonly at: number;
  readonly salaries: readonly {
    readonly officeId: string;
    readonly residentId: string;
    readonly from: number;
    readonly due: number;
    readonly paid: number;
    readonly lapsed: number;
  }[];
  readonly vacated: readonly {
    readonly officeId: string;
    readonly holderId: string;
    readonly cause: 'died';
    readonly electionClosesAt: number;
  }[];
  readonly elections: readonly PublicOfficeElection[];
  /** public-offices-v4: winners taking the seat at this boundary (absent before v4). */
  readonly seated?: readonly {
    readonly officeId: string;
    readonly residentId: string;
    readonly since: number;
    readonly until: number;
  }[];
  readonly nextSalaryAt: number;
};
export type PublicOfficeCommand =
  | { readonly type: 'stand'; readonly officeId: string; readonly statement: string }
  | { readonly type: 'withdraw-candidacy'; readonly officeId: string }
  | {
      readonly type: 'elect';
      readonly officeId: string;
      readonly candidateId: string;
      readonly castBy?: string;
    };

const fail = (reason: string): never => {
  throw Error(reason);
};
const no = (reason: RefusalReason) => ({ accepted: false as const, reason });
const cents = (n: number) => roundCents(n);

/** A plain boolean, so a readonly array keeps its element type. */
const isList = (v: unknown): boolean => Array.isArray(v);
/** A roster within the bounds of the offices policy in force (`PUBLIC_OFFICES_POLICY` for v1). */
export function assertPublicOffices(
  offices: readonly PublicOffice[],
  policy: Pick<PublicOfficesPolicy, 'maxOffices' | 'minTermMs' | 'maxTermMs' | 'maxSalaryPerDay'>,
): void {
  const ok =
    isList(offices) &&
    offices.length >= 1 &&
    offices.length <= policy.maxOffices &&
    new Set(offices.map((o) => o.id)).size === offices.length &&
    offices.every(
      (o) =>
        !!o &&
        Object.keys(o).length === 5 &&
        publicId(o.id) &&
        publicText(o.title, 80) &&
        isList(o.actions) &&
        o.actions.length > 0 &&
        new Set(o.actions).size === o.actions.length &&
        o.actions.every((k: string) => (OFFICE_ACTION_KINDS as readonly string[]).includes(k)) &&
        Number.isSafeInteger(o.termMs) &&
        o.termMs >= policy.minTermMs &&
        o.termMs <= policy.maxTermMs &&
        typeof o.salaryPerDay === 'number' &&
        Number.isFinite(o.salaryPerDay) &&
        o.salaryPerDay >= 0 &&
        o.salaryPerDay <= policy.maxSalaryPerDay,
    );
  if (!ok) throw Error('invalid-public-offices');
}

/** Which of the mechanisms an office lever governs a town has. */
export type OfficeLevers = {
  readonly payments: boolean;
  readonly relief: boolean;
  readonly logistics: boolean;
  readonly townRules?: boolean;
  /** agreements-v1 (gen2): the town's cases, which an elected judge rules (`rule-case`). */
  readonly cases?: boolean;
};
/** The mechanism a lever governs; levers not listed govern what every public authority has. */
const LEVER_MECHANISM: Partial<Record<(typeof OFFICE_ACTION_KINDS)[number], keyof OfficeLevers>> = {
  pay: 'payments',
  'set-relief': 'relief',
  'set-logistics': 'logistics',
  'rule-case': 'cases',
  'set-town-rule': 'townRules',
};
/** The levers a public authority's grant makes available. */
export function officeLeversOf(s: PublicGovernanceState): OfficeLevers {
  return {
    payments: !!s.grant.payments,
    relief: !!s.grant.relief,
    logistics: !!s.grant.logistics,
    townRules: s.grant.actions.includes('set-town-rule'),
  };
}
/**
 * The offices a town founds from its roster (the town definition's): each office lists every
 * action it may hold; founding keeps those whose mechanism the town has, in the roster's order,
 * and leaves out an office left with none (a judge in a town without a court).
 */
export function foundingPublicOffices(
  roster: readonly PublicOffice[],
  levers: OfficeLevers,
  /** The town's office scale (its definition's); absent: public-offices-v1. */
  scale?: OfficeScale,
): PublicOffice[] {
  assertPublicOffices(roster, publicOfficesPolicy(scale));
  const offices = roster.flatMap((office) => {
    const actions = office.actions.filter((kind) => {
      const mechanism = LEVER_MECHANISM[kind as (typeof OFFICE_ACTION_KINDS)[number]];
      return mechanism === undefined || levers[mechanism] === true;
    });
    return actions.length === 0 ? [] : [{ ...office, actions }];
  });
  if (offices.length === 0) throw Error('public-offices-none-for-this-town');
  return offices;
}

/**
 * Trusted extension at town creation. The offices are seed content; residents cannot add, remove
 * or redefine them. Every seat starts vacant with its first election closing a day after `at`.
 */
export function enablePublicOfficesAuthority(
  s: PublicGovernanceState,
  input: {
    readonly offices: readonly PublicOffice[];
    readonly at: number;
    /** The town's office scale (its definition's); absent: public-offices-v1. */
    readonly scale?: OfficeScale;
    /** The town's office checks (its definition's); present: public-offices-v3. */
    readonly checks?: OfficeChecks;
    /** The town's notice rules; present: public-offices-v4 (requires checks). */
    readonly notice?: OfficeNotice;
    /** agreements-v1 (gen2): a judge's seat rules the town's cases. */
    readonly cases?: boolean;
  },
): PublicGovernanceState {
  if (s.grant.offices || s.offices) throw Error('public-offices-already-enabled');
  const policy = publicOfficesPolicy(input.scale, input.checks, input.notice);
  assertPublicOffices(input.offices, policy);
  if (!publicTime(input.at)) throw Error('invalid-public-offices');
  const held = new Set(input.offices.flatMap((o) => o.actions));
  if (held.has('pay') && !s.grant.payments) throw Error('public-offices-require-public-payments');
  if (held.has('set-relief') && !s.grant.relief)
    throw Error('public-offices-relief-lever-requires-public-relief');
  if (held.has('set-logistics') && !s.grant.logistics)
    throw Error('public-offices-logistics-lever-requires-logistics');
  if (held.has('rule-case') && input.cases !== true)
    throw Error('public-offices-judge-requires-cases');
  const added: PublicAction['kind'][] = [
    'remove-officer',
    'set-bank',
    ...(held.has('set-town-rule') && !s.grant.actions.includes('set-town-rule')
      ? (['set-town-rule'] as const)
      : []),
    ...(held.has('set-state-owned') && !s.grant.actions.includes('set-state-owned')
      ? (['set-state-owned'] as const)
      : []),
  ];
  const grant = {
    ...s.grant,
    actions: [...s.grant.actions, ...added],
    offices: publicOfficesGrant(input.scale, input.checks, input.notice),
  };
  assertPublicGrant(grant);
  const closes = input.at + policy.firstCloseAfterMs;
  return {
    ...s,
    grant,
    offices: {
      policy: { ...policy },
      offices: structuredClone(input.offices),
      seats: Object.fromEntries(
        input.offices.map((o) => [
          o.id,
          {
            officeId: o.id,
            revision: 1,
            electionClosesAt: closes,
            candidates: {},
            candidateCount: 0,
            ballots: {},
            salaryAccruedThrough: input.at,
            salaryPaid: 0,
            salaryLapsed: 0,
          } satisfies PublicOfficeSeat,
        ]),
      ),
      acts: {},
      actCount: 0,
      candidacyCount: 0,
      foundedAt: input.at,
      nextSalaryAt: input.at + policy.dayMs,
    },
  };
}

export function publicOffice(s: PublicOfficesState, id: string): PublicOffice | undefined {
  return s.offices.find((o) => o.id === id);
}

/** Stand, withdraw or cast a ballot. Any living resident may; `alive` is the world's fact. */
export function decidePublicOfficeCommand(
  s: PublicGovernanceState,
  actorId: string,
  at: number,
  c: PublicOfficeCommand,
  alive: (id: string) => boolean,
): PublicDecision {
  const o = s.offices;
  if (!o) return no('public-offices-not-enabled');
  if (!publicTime(at) || !publicId(actorId) || !alive(actorId))
    return no('public-office-living-resident-required');
  const seat = Object.hasOwn(o.seats, c.officeId) ? o.seats[c.officeId] : undefined;
  if (!seat || !publicOffice(o, c.officeId)) return no('public-office-not-found');
  if (at >= seat.electionClosesAt) return no(refusal('public-office-election-closing'));
  const base = { officeId: c.officeId, actorId, at, previousSeatRevision: seat.revision };
  if (c.type === 'stand') {
    if (seat.candidates[actorId]) return no(refusal('public-office-already-standing'));
    if (!publicText(c.statement, o.policy.maxStatementLength))
      return no('public-office-statement-required');
    if (seat.candidateCount >= o.policy.maxCandidatesPerSeat)
      return no(refusal('public-office-candidate-limit'));
    return {
      accepted: true,
      events: [
        {
          type: 'PublicOfficeCandidacyChanged',
          ...base,
          candidacy: {
            residentId: actorId,
            statement: c.statement,
            at,
            order: o.candidacyCount + 1,
          },
        },
      ],
    };
  }
  if (c.type === 'withdraw-candidacy') {
    if (!seat.candidates[actorId]) return no(refusal('public-office-not-standing'));
    return {
      accepted: true,
      events: [{ type: 'PublicOfficeCandidacyChanged', ...base, candidacy: null }],
    };
  }
  if (!publicId(c.candidateId) || !Object.hasOwn(seat.candidates, c.candidateId))
    return no(refusal('public-office-candidate-not-standing'));
  if (seat.ballots[actorId]?.candidateId === c.candidateId)
    return no(refusal('public-office-ballot-unchanged'));
  return {
    accepted: true,
    events: [
      {
        type: 'PublicOfficeBallotCast',
        ...base,
        candidateId: c.candidateId,
        ...(c.castBy === undefined ? {} : { castBy: c.castBy }),
      },
    ],
  };
}

/**
 * public-offices-v3: what the world knows about the holder and the town when an office pays, read
 * only. The enterprises tie a holder to money they would benefit from; the
 * treasury is the base of the daily pay cap.
 */
export type PublicOfficeActContext = {
  /** Enterprises the holder controls, owns any share of, or is a member of. */
  readonly holderEnterprises: readonly string[];
  /** The treasury balance now. */
  readonly treasury: number;
  /** What else of the same day's money was spent, on public works, and when. */
  readonly otherSpends: readonly OfficeSpend[];
};
export type OfficeSpend = { readonly at: number; readonly amountCents: number };
const contextValid = (c: PublicOfficeActContext | undefined): c is PublicOfficeActContext =>
  c !== undefined &&
  isList(c.holderEnterprises) &&
  c.holderEnterprises.every((id) => typeof id === 'string') &&
  typeof c.treasury === 'number' &&
  Number.isFinite(c.treasury) &&
  isList(c.otherSpends);
/**
 * Would this payment credit the holder, directly or through money they benefit from: their own
 * account always; under v3 also an enterprise they control, own or belong to.
 */
export function officePaymentBenefitsHolder(
  holderId: string,
  recipient: Extract<PublicAction, { kind: 'pay' }>['recipient'],
  context?: Pick<PublicOfficeActContext, 'holderEnterprises'>,
): boolean {
  if (recipient.kind === 'resident') return recipient.id === holderId;
  if (recipient.kind === 'enterprise') return !!context?.holderEnterprises.includes(recipient.id);
  return false;
}
/**
 * What this office actually paid out in the 24h before `at`. An immediate payment counts at its
 * issue time, a published one at `tookEffectAt`; a payment later invalidated still counts (the
 * money moved); pending and lapsed acts, which never paid, do not. Records without `effectIds`
 * predate the paid marker and are treated as paid when they are `in-force`.
 */
export function officeSpendsWithinDay(
  s: PublicOfficesState,
  officeId: string,
  at: number,
  others: readonly OfficeSpend[],
): readonly OfficeSpend[] {
  const paid = Object.values(s.acts).flatMap((act): readonly OfficeSpend[] =>
    act.officeId === officeId &&
    act.action.kind === 'pay' &&
    (act.status === 'in-force' ||
      (act.status === 'invalidated' &&
        (act.effectIds.length > 0 || act.tookEffectAt !== undefined)))
      ? [{ at: act.tookEffectAt ?? act.at, amountCents: act.action.amount }]
      : [],
  );
  return [...paid, ...others].filter((one) => one.at > at - s.policy.dayMs);
}
export const spentCents = (spends: readonly OfficeSpend[]): number =>
  cents(spends.reduce((sum, one) => sum + one.amountCents, 0));

/**
 * When a payment fits into what an office may pay in a day: at once, or as soon as enough of what was
 * paid before is a day old. `promised`: what was announced before it and is to be paid first.
 * Undefined: it is more than a whole day's money.
 */
export function officePaymentTurn(input: {
  readonly offices: PublicOfficesState;
  readonly officeId: string;
  readonly amount: number;
  readonly at: number;
  readonly context: Pick<PublicOfficeActContext, 'treasury' | 'otherSpends'>;
  readonly promised?: readonly OfficeSpend[];
}): { readonly mostCents: number; readonly at?: number } {
  const { offices, officeId, amount, at, context, promised = [] } = input;
  const { dayMs } = offices.policy;
  const mostCents = officeDayMoney(offices, context.treasury);
  if (amount > mostCents) return { mostCents };
  const spends = [
    ...officeSpendsWithinDay(offices, officeId, at, context.otherSpends),
    ...promised,
  ];
  const turn = [at, ...spends.map((one) => one.at + dayMs).filter((when) => when > at)]
    .sort((a, b) => a - b)
    .find(
      (when) => spentCents(spends.filter((one) => one.at > when - dayMs)) + amount <= mostCents,
    );
  return turn === undefined ? { mostCents } : { mostCents, at: turn };
}
/** What an office may pay in a day, of a treasury that has so much. */
export const officeDayMoney = (offices: PublicOfficesState, treasury: number): number =>
  floorCents((officeChecksOf(offices.policy)?.maxDailyPayShare ?? 1) * Math.max(0, treasury));

/** The payments an office has announced and not made yet. */
const promisedPayments = (o: PublicOfficesState, officeId: string): readonly OfficeSpend[] =>
  Object.values(o.acts).flatMap((act) =>
    act.officeId === officeId &&
    act.status === 'pending-notice' &&
    act.action.kind === 'pay' &&
    act.effectiveAt !== undefined
      ? [{ at: act.effectiveAt, amountCents: act.action.amount }]
      : [],
  );
/**
 * public-offices-v3: every number of a standing setting an office changes stays within a factor
 * of `step` of the number it replaces, either way; a zero stays a zero. Numbers are paired by
 * their place in the terms (list entries by their `id` or `service` when they have one, else by
 * position); a number with no counterpart is new and unchecked. Returns the first path that moves
 * too far, or undefined.
 */
export function officeParameterStepViolation(
  previous: PublicAction,
  next: PublicAction,
  step: number,
): string | undefined {
  if (!('terms' in previous) || !('terms' in next)) return undefined;
  // A step this wide is no step at all: an appointed office decides its settings itself.
  if (step >= 1_000) return undefined;
  const within = (a: number, b: number) =>
    a === b ||
    (a !== 0 && b !== 0 && Math.sign(a) === Math.sign(b) && b / a <= step && a / b <= step);
  const keyOf = (v: unknown, i: number): string => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const r = v as Record<string, unknown>;
      if (typeof r.id === 'string') return `id=${r.id}`;
      if (typeof r.service === 'string') return `service=${r.service}`;
    }
    return String(i);
  };
  const walk = (a: unknown, b: unknown, path: string): string | undefined => {
    if (typeof a === 'number' && typeof b === 'number') return within(a, b) ? undefined : path;
    // A bound given up (or put on a bound-less number) is the largest step there is: the top tax
    // bracket's `upToAmount` going from null to a number is how a new bracket gets in unchecked.
    if ((typeof a === 'number' && b === null) || (a === null && typeof b === 'number')) return path;
    if (Array.isArray(a) && Array.isArray(b)) {
      const old = new Map(a.map((v: unknown, i) => [keyOf(v, i), v]));
      for (const [i, v] of (b as unknown[]).entries()) {
        const k = keyOf(v, i);
        if (!old.has(k)) {
          // A new entry of a list kept by position (tax brackets) is held to the last old entry;
          // one that names itself (a service, an id) is new and unchecked.
          if (k === String(i) && a.length > 0) {
            const bad = walk(a[a.length - 1], v, `${path}[${k}]`);
            if (bad) return bad;
          }
          continue;
        }
        const bad = walk(old.get(k), v, `${path}[${k}]`);
        if (bad) return bad;
      }
      return undefined;
    }
    if (a && b && typeof a === 'object' && typeof b === 'object') {
      const ra = a as Record<string, unknown>,
        rb = b as Record<string, unknown>;
      for (const k of Object.keys(rb).sort()) {
        if (!Object.hasOwn(ra, k)) continue;
        const bad = walk(ra[k], rb[k], `${path}.${k}`);
        if (bad) return bad;
      }
    }
    return undefined;
  };
  return walk(previous.terms, next.terms, 'terms');
}

/**
 * The standing setting of this kind as it stood a day ago: what the earliest act of the kind in
 * the day before `at` replaced (an act is an act whether or not it was later invalidated). Acts
 * within a day are all measured from it, so several acts in a day cannot each take a full step and
 * multiply to `step^k`. Undefined when no act of the kind was made in that day.
 */
export function officeDayBaseline(
  s: PublicOfficesState,
  kind: PublicAction['kind'],
  at: number,
): PublicAction | undefined {
  let baseline: PublicAction | undefined;
  for (let n = s.actCount; n >= 1; n--) {
    const act = s.acts[`office-act-${n}`];
    if (!act) continue;
    if (act.at <= at - s.policy.dayMs) break;
    if (act.action.kind === kind && act.replaced !== undefined) baseline = act.replaced;
  }
  return baseline;
}

/**
 * Who may issue this action now under this office; no effects yet. Under public-offices-v3 a
 * payment needs the read-only `context` (refused without it) and is checked against it.
 */
export function preparePublicOfficeAct(
  s: PublicGovernanceState,
  actorId: string,
  at: number,
  officeId: string,
  action: PublicAction,
  context?: PublicOfficeActContext,
):
  | {
      readonly accepted: true;
      readonly id: string;
      readonly authorization: PublicProposal;
      /** Announced first, or paid in its turn: how long until it takes effect. Absent: at once. */
      readonly waitMs?: number;
    }
  | { readonly accepted: false; readonly reason: RefusalReason } {
  const o = s.offices;
  if (!o) return no('public-offices-not-enabled');
  const office = publicOffice(o, officeId);
  const seat = office ? o.seats[officeId] : undefined;
  if (!office || !seat) return no('public-office-not-found');
  if (seat.holder?.residentId !== actorId) return no(refusal('public-office-holder-required'));
  if (!publicTime(at) || at < seat.holder.since || at >= seat.holder.until)
    return no(refusal('public-office-term-ended'));
  if (!action || typeof action !== 'object' || !office.actions.includes(action.kind))
    return no(refusal('public-office-action-not-held'));
  try {
    assertPublicAction(action, s.grant);
  } catch {
    return no(refusal('public-action-outside-grant-or-invalid'));
  }
  if (
    action.kind === 'pay' &&
    action.recipient.kind === 'resident' &&
    action.recipient.id === actorId
  )
    return no(refusal('public-office-self-payment'));
  const checks = officeChecksOf(o.policy);
  let waitMs: number | undefined;
  if (checks && action.kind === 'pay') {
    if (!contextValid(context)) return no('public-office-pay-context-required');
    if (officePaymentBenefitsHolder(actorId, action.recipient, context))
      return no(refusal('public-office-self-payment'));
    const turn = officePaymentTurn({
      offices: o,
      officeId,
      amount: action.amount,
      at,
      context,
      promised: promisedPayments(o, officeId),
    });
    if (turn.at === undefined || (turn.at > at && officeNoticeOf(o.policy) === undefined))
      return no(refusal('public-office-daily-pay-limit', { mostCents: turn.mostCents }));
    if (turn.at > at) waitMs = turn.at - at;
  }
  const notice = officeNoticeOf(o.policy);
  const noticeMs = notice && officeNoticeMs(notice, action, context?.treasury ?? 0);
  if (noticeMs !== undefined) waitMs = Math.max(waitMs ?? 0, noticeMs);
  // public-offices-v4: one published change per setting at a time.
  if (
    officeNoticeOf(o.policy) &&
    (OFFICE_NOTICE_SETTING_KINDS as readonly string[]).includes(action.kind)
  ) {
    const pending = Object.values(o.acts).find(
      (a) => a.status === 'pending-notice' && sameSetting(a.action, action),
    );
    if (pending) return no(refusal('office-change-pending', { actId: pending.id }));
  }
  const id = `office-act-${o.actCount + 1}`;
  if (Object.hasOwn(s.proposals, id)) return no('public-office-act-id-taken');
  return {
    accepted: true,
    id,
    authorization: officeActAuthorization(s, { id, holderId: actorId, at, action }),
    ...(waitMs === undefined ? {} : { waitMs }),
  };
}
/**
 * The authorization an act's effects are recorded under, shaped like an approved decision so the
 * one execution path serves both: id, author, action and the current procedure revision.
 */
export function officeActAuthorization(
  s: PublicGovernanceState,
  act: Pick<PublicOfficeAct, 'id' | 'holderId' | 'at' | 'action'>,
): PublicProposal {
  return {
    id: act.id,
    revision: 1,
    authorId: act.holderId,
    text: 'office act',
    action: act.action,
    procedureRevision: s.procedureRevision,
    procedure: s.procedure,
    createdAt: act.at,
    closesAt: act.at,
    expiresAt: act.at + 1,
    votes: {},
    voteChanges: {},
    status: 'approved',
  };
}
export function completePublicOfficeAct(
  s: PublicGovernanceState,
  input: {
    readonly actorId: string;
    readonly at: number;
    readonly officeId: string;
    readonly action: PublicAction;
    readonly text?: string;
    readonly effectIds: readonly string[];
    readonly replaced?: PublicAction;
    /** public-offices-v3: as for `preparePublicOfficeAct`. */
    readonly context?: PublicOfficeActContext;
  },
): PublicDecision {
  const ready = preparePublicOfficeAct(
    s,
    input.actorId,
    input.at,
    input.officeId,
    input.action,
    input.context,
  );
  if (!ready.accepted) return ready;
  const policy = s.offices!.policy;
  if (input.text !== undefined && !publicText(input.text, PUBLIC_OFFICES_POLICY.maxActTextLength))
    return no('invalid-public-office-act-text');
  if (ready.waitMs !== undefined) {
    // public-offices-v4: published now, decided on the world at `effectiveAt`. No effects yet.
    return {
      accepted: true,
      events: [
        {
          type: 'PublicOfficeActed',
          actorId: input.actorId,
          at: input.at,
          act: {
            id: ready.id,
            officeId: input.officeId,
            holderId: input.actorId,
            at: input.at,
            action: structuredClone(input.action),
            ...(input.text === undefined ? {} : { text: input.text }),
            effectIds: [],
            revision: 1,
            status: 'pending-notice',
            effectiveAt: input.at + ready.waitMs,
          },
        },
      ],
    };
  }
  if (
    officeChecksOf(policy) &&
    input.replaced !== undefined &&
    officeParameterStepViolation(
      officeDayBaseline(s.offices!, input.action.kind, input.at) ?? input.replaced,
      input.action,
      officeChecksOf(policy)!.maxParameterStep,
    )
  )
    return no(refusal('public-office-parameter-step-too-large'));
  if (input.effectIds.length !== 1 || !input.effectIds.every(publicId))
    return no('public-execution-effects-required');
  return {
    accepted: true,
    events: [
      {
        type: 'PublicOfficeActed',
        actorId: input.actorId,
        at: input.at,
        act: {
          id: ready.id,
          officeId: input.officeId,
          holderId: input.actorId,
          at: input.at,
          action: structuredClone(input.action),
          ...(input.text === undefined ? {} : { text: input.text }),
          effectIds: [...input.effectIds],
          ...(input.replaced ? { replaced: structuredClone(input.replaced) } : {}),
          revision: 1,
          status: 'in-force',
        },
      },
    ],
  };
}

/** The next instant something is due: a salary settlement, an election close, a seating or a notice. */
export function nextPublicOfficesBoundary(s: PublicOfficesState | undefined): number | undefined {
  if (!s) return undefined;
  let next = s.nextSalaryAt;
  for (const o of s.offices) {
    const seat = s.seats[o.id]!;
    next = Math.min(next, seat.electionClosesAt);
    if (seat.elect) next = Math.min(next, seat.elect.seatsAt);
  }
  for (const act of Object.values(s.acts))
    if (act.status === 'pending-notice' && act.effectiveAt !== undefined)
      next = Math.min(next, act.effectiveAt);
  return next;
}
/**
 * The published acts whose deadline has arrived, in act-number order. The caller re-decides each
 * on the world of that instant and records it in force or lapsed (public-offices-v4).
 */
export function dueOfficeNotices(s: PublicOfficesState, at: number): readonly PublicOfficeAct[] {
  const number = (id: string) => {
    const suffix = id.startsWith('office-act-') ? id.slice('office-act-'.length) : '';
    const n = Number(suffix);
    return Number.isSafeInteger(n) ? n : Number.MAX_SAFE_INTEGER;
  };
  return Object.values(s.acts)
    .filter(
      (a) => a.status === 'pending-notice' && a.effectiveAt !== undefined && a.effectiveAt <= at,
    )
    .sort((a, b) => number(a.id) - number(b.id));
}

/**
 * Under public-offices-v3 a candidate with no valid ballot is never seated (nor listed as passed
 * over): a seat whose candidates have none stays vacant and elects again a day later.
 *
 * Everything due at `at`, decided in one pass: O(seats + candidates + ballots of the seats that
 * close). Undefined when nothing is due. Order: salaries to the living holders through `at`
 * (sequentially from the treasury; what it cannot pay lapses), seats whose holder has died, then
 * the elections that close. A seat goes to the candidate with the most valid ballots, the earlier
 * candidacy winning a tie; no candidate leaves it vacant for another day. One resident holds one
 * seat: closing seats are filled in order of the winner's share of that seat's valid ballots
 * (then ballots, candidacy order, office order), a resident seated once is passed over for the
 * rest, and a resident holding a seat that is not closing is passed over too.
 */
export function decidePublicOfficesSettlement(
  s: PublicOfficesState,
  at: number,
  facts: { readonly alive: (id: string) => boolean; readonly treasury: number },
): PublicOfficesSettlement | undefined {
  const boundary = nextPublicOfficesBoundary(s)!;
  if (at > boundary) fail('public-offices-boundary-passed');
  const v4 = s.policy.version === PUBLIC_OFFICES_NOTICE_VERSION;
  const seating = v4 ? s.policy.notice.seatingNoticeMs : 0;
  const pendingSeat = (o: PublicOffice) => s.seats[o.id]!.elect;
  const electDue = v4
    ? s.offices.filter((o) => {
        const e = pendingSeat(o);
        return e !== undefined && e.seatsAt <= at && facts.alive(e.residentId);
      })
    : [];
  const electDead = v4
    ? s.offices.filter((o) => {
        const e = pendingSeat(o);
        return e !== undefined && !facts.alive(e.residentId);
      })
    : [];
  // A holder who died while an elected successor waits to take the seat is not a vacancy.
  const dead = new Set(
    s.offices
      .filter((o) => {
        const seat = s.seats[o.id]!;
        const h = seat.holder;
        return h !== undefined && !facts.alive(h.residentId) && seat.elect === undefined;
      })
      .map((o) => o.id),
  );
  if (at < boundary && dead.size === 0 && electDead.length === 0) return undefined;
  const day = s.policy.dayMs;
  const closing = s.offices.filter((o) => s.seats[o.id]!.electionClosesAt <= at);
  const closingIds = new Set(closing.map((o) => o.id));
  // A seat whose holder died and whose election is not closing now elects again a day later.
  const vacated: PublicOfficesSettlement['vacated'][number][] = [
    ...s.offices
      .filter((o) => dead.has(o.id) && !closingIds.has(o.id))
      .map((o) => {
        const seat = s.seats[o.id]!;
        return {
          officeId: o.id,
          holderId: seat.holder!.residentId,
          cause: 'died' as const,
          electionClosesAt: Math.min(seat.electionClosesAt, at + s.policy.vacancyCloseAfterMs),
        };
      }),
    ...electDead
      .filter((o) => !closingIds.has(o.id))
      .map((o) => {
        const seat = s.seats[o.id]!;
        return {
          officeId: o.id,
          holderId: seat.elect!.residentId,
          cause: 'died' as const,
          electionClosesAt: Math.min(seat.electionClosesAt, at + s.policy.vacancyCloseAfterMs),
        };
      }),
  ];
  let treasury = Math.max(0, facts.treasury);
  const salaries: PublicOfficesSettlement['salaries'][number][] = [];
  for (const o of s.offices) {
    const seat = s.seats[o.id]!,
      h = seat.holder;
    if (!h || !facts.alive(h.residentId)) continue;
    const from = Math.max(seat.salaryAccruedThrough, h.since);
    if (at <= from) continue;
    const due = cents((o.salaryPerDay * (Math.min(at, h.until) - from)) / day);
    const paid = Math.min(due, treasury);
    treasury -= paid;
    salaries.push({
      officeId: o.id,
      residentId: h.residentId,
      from,
      due,
      paid,
      lapsed: due - paid,
    });
  }
  // Holders and elected successors cannot take a second seat.
  const seatedElsewhere = new Set(
    s.offices.flatMap((o) => {
      const seat = s.seats[o.id]!;
      const holders =
        !closingIds.has(o.id) && !dead.has(o.id) && seat.holder ? [seat.holder.residentId] : [];
      return [...holders, ...(seat.elect ? [seat.elect.residentId] : [])];
    }),
  );
  type Ranked = {
    officeIndex: number;
    candidateId: string;
    votes: number;
    share: number;
    order: number;
  };
  const checked =
    s.policy.version === PUBLIC_OFFICES_CHECKED_VERSION ||
    s.policy.version === PUBLIC_OFFICES_NOTICE_VERSION;
  const tallies = new Map<string, { tally: Ranked[]; valid: number }>();
  const pairs: Ranked[] = [];
  for (const [officeIndex, o] of s.offices.entries()) {
    if (!closingIds.has(o.id)) continue;
    const seat = s.seats[o.id]!;
    const standing = Object.values(seat.candidates).filter((c) => facts.alive(c.residentId));
    const votes = new Map<string, number>(standing.map((c) => [c.residentId, 0]));
    let valid = 0;
    for (const b of Object.values(seat.ballots)) {
      if (!facts.alive(b.voterId) || !votes.has(b.candidateId)) continue;
      votes.set(b.candidateId, votes.get(b.candidateId)! + 1);
      valid++;
    }
    const tally = standing
      .map((c) => ({
        officeIndex,
        candidateId: c.residentId,
        votes: votes.get(c.residentId)!,
        share: valid === 0 ? 0 : votes.get(c.residentId)! / valid,
        order: c.order,
      }))
      .sort((a, b) => b.votes - a.votes || a.order - b.order);
    tallies.set(o.id, { tally, valid });
    // public-offices-v3: a seat is won by ballots; a candidate nobody voted for is not seated.
    pairs.push(
      ...tally.filter((r) => !seatedElsewhere.has(r.candidateId) && (r.votes > 0 || !checked)),
    );
  }
  pairs.sort(
    (a, b) =>
      b.share - a.share || b.votes - a.votes || a.order - b.order || a.officeIndex - b.officeIndex,
  );
  const winners = new Map<string, string>();
  const seatedResidents = new Set<string>();
  for (const r of pairs) {
    const id = s.offices[r.officeIndex]!.id;
    if (winners.has(id) || seatedResidents.has(r.candidateId)) continue;
    winners.set(id, r.candidateId);
    seatedResidents.add(r.candidateId);
  }
  const elections = closing.map((o): PublicOfficeElection => {
    const { tally, valid } = tallies.get(o.id)!;
    const winnerId = winners.get(o.id) ?? null;
    const winnerAt = winnerId === null ? -1 : tally.findIndex((r) => r.candidateId === winnerId);
    return {
      officeId: o.id,
      at,
      tally: tally.map((r) => ({ candidateId: r.candidateId, votes: r.votes })),
      validBallots: valid,
      winnerId,
      passedOver: tally
        .slice(0, winnerAt === -1 ? tally.length : winnerAt)
        .filter((r) => r.votes > 0 || !checked)
        .map((r) => r.candidateId),
      electionClosesAt:
        winnerId === null ? at + s.policy.vacancyCloseAfterMs : at + seating + o.termMs,
    };
  });
  const seatedNow = electDue.map((o) => ({
    officeId: o.id,
    residentId: s.seats[o.id]!.elect!.residentId,
    since: s.seats[o.id]!.elect!.seatsAt,
    until: s.seats[o.id]!.elect!.seatsAt + o.termMs,
  }));
  // A pay day is over whether or not anybody was in office to be paid. Only at an instant that is
  // an announced act's alone is there nothing to settle here.
  if (
    s.nextSalaryAt > at &&
    salaries.length === 0 &&
    vacated.length === 0 &&
    elections.length === 0 &&
    seatedNow.length === 0
  )
    return undefined;
  let nextSalaryAt = s.nextSalaryAt;
  while (nextSalaryAt <= at) nextSalaryAt += day;
  return {
    policyVersion: s.policy.version,
    at,
    salaries,
    vacated,
    elections,
    ...(v4 ? { seated: seatedNow } : {}),
    nextSalaryAt,
  };
}

export function applyPublicOfficesSettlement(
  s: PublicOfficesState,
  r: PublicOfficesSettlement,
): PublicOfficesState {
  if (r.policyVersion !== s.policy.version || !publicTime(r.at) || r.nextSalaryAt <= r.at)
    fail('invalid-public-offices-settlement');
  const seats: Record<string, PublicOfficeSeat> = { ...s.seats };
  for (const p of r.salaries) {
    const seat = seats[p.officeId];
    if (!seat?.holder || seat.holder.residentId !== p.residentId || !(p.paid >= 0 && p.lapsed >= 0))
      fail('invalid-public-offices-settlement');
    seats[p.officeId] = {
      ...seat!,
      salaryAccruedThrough: r.at,
      salaryPaid: seat!.salaryPaid + p.paid,
      salaryLapsed: seat!.salaryLapsed + p.lapsed,
    };
  }
  for (const v of r.vacated) {
    const seat = seats[v.officeId];
    if (!seat) fail('invalid-public-offices-settlement');
    const holderGone = seat!.holder?.residentId === v.holderId;
    const electGone = seat!.elect?.residentId === v.holderId;
    if (!holderGone && !electGone) fail('invalid-public-offices-settlement');
    let next: PublicOfficeSeat = seat!;
    if (holderGone) {
      const { holder, ...rest } = next;
      void holder;
      next = rest;
    }
    if (electGone) {
      const { elect, ...rest } = next;
      void elect;
      next = rest;
    }
    // A caretaker kept through an elected successor's death serves until the new election closes.
    const holder = !holderGone && next.holder;
    seats[v.officeId] = {
      ...next,
      revision: next.revision + 1,
      ...(holder
        ? { holder: { ...holder, until: Math.max(holder.until, v.electionClosesAt) } }
        : {}),
      electionClosesAt: v.electionClosesAt,
    };
  }
  for (const e of r.elections) {
    const seat = seats[e.officeId],
      office = publicOffice(s, e.officeId);
    if (!seat || !office || seat.electionClosesAt > r.at) fail('invalid-public-offices-settlement');
    const { holder, elect, ...rest } = seat!;
    void elect;
    const notice = officeNoticeOf(s.policy);
    seats[e.officeId] = {
      ...rest,
      revision: rest.revision + 1,
      ...(e.winnerId === null
        ? {}
        : notice && notice.seatingNoticeMs > 0
          ? {
              ...(holder
                ? {
                    holder: {
                      ...holder,
                      until: Math.max(holder.until, r.at + notice.seatingNoticeMs),
                    },
                  }
                : {}),
              elect: {
                residentId: e.winnerId,
                electedAt: r.at,
                seatsAt: r.at + notice.seatingNoticeMs,
              },
            }
          : { holder: { residentId: e.winnerId, since: r.at, until: e.electionClosesAt } }),
      electionClosesAt: e.electionClosesAt,
      candidates: {},
      candidateCount: 0,
      ballots: {},
      salaryAccruedThrough: r.at,
      lastElection: structuredClone(e),
    };
  }
  for (const p of r.seated ?? []) {
    const seat = seats[p.officeId],
      office = publicOffice(s, p.officeId);
    if (
      !seat?.elect ||
      !office ||
      seat.elect.residentId !== p.residentId ||
      seat.elect.seatsAt !== p.since ||
      p.until !== p.since + office.termMs ||
      p.since > r.at
    )
      fail('invalid-public-offices-settlement');
    const { elect, ...rest } = seat!;
    void elect;
    seats[p.officeId] = {
      ...rest,
      revision: rest.revision + 1,
      holder: { residentId: p.residentId, since: p.since, until: p.until },
      electionClosesAt: p.until,
      candidates: {},
      candidateCount: 0,
      ballots: {},
      salaryAccruedThrough: r.at,
    };
  }
  return { ...s, seats, nextSalaryAt: r.nextSalaryAt };
}

/** Apply a recorded office event from a resident commit; validation only, no decision rerun. */
export function applyPublicOfficeEvent(
  s: PublicGovernanceState,
  e: PublicOfficeEvent,
): PublicGovernanceState {
  const o = s.offices ?? fail('invalid-public-governance-event');
  if (e.type === 'PublicOfficeActed') {
    const a = e.act;
    const seat = o.seats[a.officeId];
    const office = publicOffice(o, a.officeId);
    if (
      !seat?.holder ||
      !office ||
      a.id !== `office-act-${o.actCount + 1}` ||
      Object.hasOwn(o.acts, a.id) ||
      a.holderId !== e.actorId ||
      seat.holder.residentId !== a.holderId ||
      a.at !== e.at ||
      a.at < seat.holder.since ||
      a.at >= seat.holder.until ||
      !office.actions.includes(a.action.kind) ||
      a.revision !== 1
    )
      fail('invalid-public-governance-event');
    assertPublicAction(a.action, s.grant);
    if (a.status === 'pending-notice') {
      // public-offices-v4: published, no effect yet. One pending change per setting.
      const notice = officeNoticeOf(o.policy);
      if (
        !notice ||
        a.effectiveAt === undefined ||
        !publicTime(a.effectiveAt) ||
        a.effectiveAt < a.at ||
        a.effectIds.length !== 0 ||
        a.replaced !== undefined ||
        a.tookEffectAt !== undefined ||
        a.lapsedReason !== undefined ||
        a.invalidatedByProposal !== undefined ||
        Object.values(o.acts).some(
          (x) => x.status === 'pending-notice' && sameSetting(x.action, a.action),
        )
      )
        fail('invalid-public-governance-event');
    } else {
      if (
        a.status !== 'in-force' ||
        a.invalidatedByProposal !== undefined ||
        a.effectIds.length !== 1 ||
        a.effectiveAt !== undefined ||
        a.tookEffectAt !== undefined ||
        a.lapsedReason !== undefined
      )
        fail('invalid-public-governance-event');
      if (a.replaced) {
        if (a.replaced.kind !== a.action.kind) fail('invalid-public-governance-event');
        assertPublicAction(a.replaced, s.grant);
      }
    }
    return {
      ...s,
      offices: { ...o, acts: { ...o.acts, [a.id]: structuredClone(a) }, actCount: o.actCount + 1 },
    };
  }
  if (e.type === 'PublicOfficeNoticeEnded') {
    const act = o.acts[e.actId];
    if (
      !act ||
      act.status !== 'pending-notice' ||
      act.revision !== e.previousRevision ||
      !publicTime(e.at) ||
      act.effectiveAt === undefined ||
      e.at < act.effectiveAt
    )
      fail('invalid-public-governance-event');
    const pending = act as PublicOfficeAct;
    if (e.outcome === 'in-force') {
      if (e.reason !== undefined) fail('invalid-public-governance-event');
      if (e.replaced) {
        if (e.replaced.kind !== pending.action.kind) fail('invalid-public-governance-event');
        assertPublicAction(e.replaced, s.grant);
      }
      return {
        ...s,
        offices: {
          ...o,
          acts: {
            ...o.acts,
            [pending.id]: {
              ...pending,
              revision: pending.revision + 1,
              status: 'in-force',
              tookEffectAt: e.at,
              ...(e.replaced ? { replaced: structuredClone(e.replaced) } : {}),
            },
          },
        },
      };
    }
    const reason = e.reason;
    if (e.outcome !== 'lapsed' || reason === undefined || !publicText(reason) || e.replaced)
      fail('invalid-public-governance-event');
    const lapsedReason = reason as string;
    return {
      ...s,
      offices: {
        ...o,
        acts: {
          ...o.acts,
          [pending.id]: {
            ...pending,
            revision: pending.revision + 1,
            status: 'lapsed',
            lapsedReason,
          },
        },
      },
    };
  }
  if (e.type === 'PublicOfficePaymentPutOff') {
    const act = o.acts[e.actId];
    if (
      act?.status !== 'pending-notice' ||
      act.action.kind !== 'pay' ||
      act.revision !== e.previousRevision ||
      act.effectiveAt === undefined ||
      e.at < act.effectiveAt ||
      e.until <= e.at ||
      !publicTime(e.until)
    )
      return fail('invalid-public-governance-event');
    return {
      ...s,
      offices: {
        ...o,
        acts: {
          ...o.acts,
          [act.id]: { ...act, revision: act.revision + 1, effectiveAt: e.until },
        },
      },
    };
  }
  if (e.type === 'PublicOfficeActInvalidated') {
    const act = o.acts[e.actId];
    const source = s.proposals[e.byProposalId];
    if (
      !act ||
      (act.status !== 'in-force' && act.status !== 'pending-notice') ||
      act.revision !== e.previousRevision ||
      source?.status !== 'executed' ||
      source.action.kind !== 'invalidate-decision' ||
      source.action.proposalId !== act.id ||
      source.action.expectedRevision !== act.revision
    )
      fail('invalid-public-governance-event');
    return {
      ...s,
      offices: {
        ...o,
        acts: {
          ...o.acts,
          [act!.id]: {
            ...act!,
            revision: act!.revision + 1,
            status: 'invalidated',
            invalidatedByProposal: e.byProposalId,
          },
        },
      },
    };
  }
  const seat = o.seats[e.officeId] ?? fail('invalid-public-governance-event');
  if (seat.revision !== e.previousSeatRevision || !publicTime(e.at))
    fail('invalid-public-governance-event');
  if (e.type === 'PublicOfficerRemoved') {
    const source = s.proposals[e.byProposalId];
    const holderGone = seat.holder?.residentId === e.holderId;
    const electGone = seat.elect?.residentId === e.holderId;
    if (
      (!holderGone && !electGone) ||
      source?.status !== 'executed' ||
      source.action.kind !== 'remove-officer' ||
      source.action.officeId !== e.officeId ||
      source.action.holderId !== e.holderId ||
      e.electionClosesAt !== Math.min(seat.electionClosesAt, e.at + o.policy.vacancyCloseAfterMs)
    )
      fail('invalid-public-governance-event');
    let next: PublicOfficeSeat = seat;
    if (holderGone) {
      const { holder, ...rest } = next;
      void holder;
      next = rest;
    }
    if (electGone) {
      const { elect, ...rest } = next;
      void elect;
      next = rest;
    }
    const holder = !holderGone && next.holder;
    return seatUpdate(s, o, {
      ...next,
      revision: next.revision + 1,
      ...(holder
        ? { holder: { ...holder, until: Math.max(holder.until, e.electionClosesAt) } }
        : {}),
      electionClosesAt: e.electionClosesAt,
    });
  }
  if (e.at >= seat.electionClosesAt) fail('invalid-public-governance-event');
  if (e.type === 'PublicOfficeBallotCast') {
    if (!Object.hasOwn(seat.candidates, e.candidateId)) fail('invalid-public-governance-event');
    return seatUpdate(s, o, {
      ...seat,
      revision: seat.revision + 1,
      ballots: {
        ...seat.ballots,
        [e.actorId]: {
          voterId: e.actorId,
          candidateId: e.candidateId,
          at: e.at,
          ...(e.castBy === undefined ? {} : { castBy: e.castBy }),
        },
      },
    });
  }
  const c = e.candidacy;
  if (c === null) {
    if (!seat.candidates[e.actorId]) fail('invalid-public-governance-event');
    const { [e.actorId]: gone, ...candidates } = seat.candidates;
    void gone;
    return seatUpdate(s, o, {
      ...seat,
      revision: seat.revision + 1,
      candidates,
      candidateCount: seat.candidateCount - 1,
    });
  }
  if (
    seat.candidates[e.actorId] ||
    c.residentId !== e.actorId ||
    c.at !== e.at ||
    c.order !== o.candidacyCount + 1 ||
    !publicText(c.statement, o.policy.maxStatementLength) ||
    seat.candidateCount >= o.policy.maxCandidatesPerSeat
  )
    fail('invalid-public-governance-event');
  const next = seatUpdate(s, o, {
    ...seat,
    revision: seat.revision + 1,
    candidates: { ...seat.candidates, [e.actorId]: structuredClone(c) },
    candidateCount: seat.candidateCount + 1,
  });
  return { ...next, offices: { ...next.offices!, candidacyCount: o.candidacyCount + 1 } };
}
function seatUpdate(
  s: PublicGovernanceState,
  o: PublicOfficesState,
  seat: PublicOfficeSeat,
): PublicGovernanceState {
  return { ...s, offices: { ...o, seats: { ...o.seats, [seat.officeId]: seat } } };
}

/**
 * town-voice-v1 (gen2): a seat with no holder (the opening, a death, a recall) is given to an acting
 * holder by the town's superior (the county) until the next vote: the holder serves a term from
 * `at`, and the residents' ballot for the seat closes with it (`electionClosesAt = until`).
 * Throws when the seat is held or waits for a winner, or the resident is not eligible.
 */
export function appointPublicOffice(
  s: PublicOfficesState,
  input: {
    readonly officeId: string;
    readonly residentId: string;
    readonly at: number;
    /** The county moves the sitting holder out (a transfer), not only fills a vacancy. */
    readonly replace?: boolean;
  },
): PublicOfficesState {
  const office = publicOffice(s, input.officeId);
  const found = s.seats[input.officeId];
  if (!office || !found) return fail('public-office-not-vacant');
  const { holder: _held, elect: _elect, ...vacated } = found;
  void _held;
  void _elect;
  if (input.replace !== true && (found.holder !== undefined || found.elect !== undefined))
    return fail('public-office-not-vacant');
  const seat: PublicOfficeSeat = input.replace === true ? vacated : found;
  if (!publicId(input.residentId) || !publicTime(input.at))
    return fail('invalid-public-appointment');
  if (
    Object.values(s.seats).some(
      (x) => x.officeId !== input.officeId && x.holder?.residentId === input.residentId,
    )
  )
    return fail('public-office-holder-already-serving');
  const until = input.at + office.termMs;
  return {
    ...s,
    seats: {
      ...s.seats,
      [input.officeId]: {
        ...seat,
        revision: seat.revision + 1,
        holder: { residentId: input.residentId, since: input.at, until },
        // The county's pick serves until the next vote: the residents' ballot closes with the term.
        electionClosesAt: until,
        candidates: {},
        candidateCount: 0,
        ballots: {},
        salaryAccruedThrough: input.at,
      },
    },
  };
}
