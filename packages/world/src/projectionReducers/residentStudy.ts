import { assertResidentDepartureActivitySource } from '../residentDepartureActivitySource';
import { cowRecord, cowSet } from '../projectionDraft';
import {
  applyElapsedStudyEvent,
  emptyElapsedStudyState,
  elapsedStudyEffects,
} from '@aivilization/society';
import { calculateCirculatingMoneyDelta } from '@aivilization/economy';
import { asAgentId } from '@aivilization/sim-core';
import { RESIDENT_ACTIVITY_PROGRESS_VERSION, type WorldEvent } from '../events';
import type { WorldProjection } from '../projection';
import { assertResidentStudyConfiguration, residentStudyPlace } from '../residentStudy';
import { studyAccountingTransactions } from '../residentStudyAccounting';
import { movePublicServiceBalance, publicServiceBalance } from '../publicServices';

/** All final monetary/education effects are in the event; verify their process proof before applying. */
export function applyResidentStudyProjection(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type === 'ResidentStudyEnabled') {
    if (
      w.residentStudy ||
      e.occurredAt !== w.clock.now ||
      Object.values(w.activityTimeByAgent).some(
        (a) => a.availableAt > w.clock.now && a.settlementTiming === 'effects-at-commit',
      )
    )
      throw Error('invalid-study-activation');
    assertResidentStudyConfiguration(w, e.payload);
    return {
      ...w,
      residentStudy: {
        configuration: structuredClone(e.payload),
        process: emptyElapsedStudyState(e.payload.policy),
      },
    };
  }
  if (e.type !== 'ResidentStudyCommitted') return undefined;
  const p = e.payload,
    state = w.residentStudy,
    s = p.event.session,
    a = w.agents[s.actorId];
  if (
    !state ||
    !a ||
    p.policyVersion !== state.process.policy.version ||
    s.settledAt > w.clock.now ||
    e.occurredAt > w.clock.now ||
    !e.id.endsWith(':study')
  )
    throw Error('invalid-study-world-event');
  if (s.endReason === 'population-departure' || p.departure) {
    if (
      !p.departure ||
      p.actorId !== 'system' ||
      s.status !== 'interrupted' ||
      s.endReason !== 'population-departure' ||
      s.settledAt !== w.clock.now
    )
      throw Error('departure-study-interruption-required');
    assertResidentDepartureActivitySource(w, p.departure, s.actorId, e.occurredAt);
  }
  const previous = state.process.sessions[s.id],
    fx = elapsedStudyEffects(state.process, p.event),
    r = w.activityTimeByAgent[s.actorId];
  if (Object.keys(s.terms.allocation.inventoryNanoUnits).length)
    throw Error('material-study-course-not-integrated');
  if (!previous) {
    if (
      p.actorId !== s.actorId ||
      s.startedAt !== w.clock.now ||
      a.locationId !== s.locationId ||
      w.transitByAgent?.[s.actorId] ||
      !residentStudyPlace(w, s.locationId) ||
      a.physiology.health <= 0 ||
      (r?.availableAt ?? 0) > w.clock.now
    )
      throw Error('study-start-world-facts-mismatch');
    const publicFunding = s.terms.allocation.treasuryCents > 0;
    if (
      s.terms.modelVersion !== state.configuration.education.policyVersion ||
      s.terms.sourceId !== state.configuration.source.sourceId ||
      s.terms.sourceKind !== (publicFunding ? 'scenario-public-course' : 'external-course') ||
      s.terms.fundingAuthorityId !==
        (!publicFunding
          ? `personal-study:${s.actorId}`
          : `initial-study-grant:${state.configuration.education.policyVersion}`)
    )
      throw Error('study-initial-funding-quote-mismatch');
  } else {
    if (
      !r ||
      r.commandType !== 'AgentStudy' ||
      r.policyVersion !== RESIDENT_ACTIVITY_PROGRESS_VERSION ||
      r.startedAt !== s.startedAt ||
      r.availableAt !== s.until ||
      a.locationId !== s.locationId ||
      w.transitByAgent?.[s.actorId]
    )
      throw Error('study-reservation-or-presence-mismatch');
    if (
      s.status === 'interrupted'
        ? s.endReason === 'participant-left'
          ? p.actorId !== s.actorId
          : p.actorId !== 'system'
        : p.actorId !== 'system'
    )
      throw Error('study-progress-authority-mismatch');
  }
  const expected = studyAccountingTransactions(
    state.process,
    p.event,
    e.id.slice(0, -':study'.length),
  );
  if (
    p.transactions.length !== expected.length ||
    p.transactions.some((t, i) => {
      const x = expected[i]!;
      return (
        t.transactionId !== x.transactionId ||
        t.reason !== x.reason ||
        t.entries.length !== x.entries.length ||
        t.entries.some(
          (entry, j) =>
            entry.amount !== x.entries[j]!.amount ||
            entry.account.accountId !== x.entries[j]!.account.accountId ||
            entry.account.sector !== x.entries[j]!.account.sector,
        )
      );
    })
  )
    throw Error('study-accounting-proof-mismatch');
  if (
    p.educationBefore !== a.educationScore ||
    p.educationAfter !== p.educationBefore + fx.applied.educationNanoPoints / 1e9 ||
    !Number.isFinite(p.educationAfter)
  )
    throw Error('study-education-proof-mismatch');
  const balance = a.balance - fx.reserve.residentCents + fx.refund.residentCents;
  const treasury = (w.treasury ?? 0) - fx.reserve.treasuryCents + fx.refund.treasuryCents;
  if (
    balance < 0 ||
    !Number.isFinite(balance) ||
    treasury < 0 ||
    !Number.isFinite(treasury) ||
    (w.treasury === undefined && (fx.reserve.treasuryCents || fx.refund.treasuryCents))
  )
    throw Error('study-insufficient-original-funding');
  // The treasury's earned share lands in the education account.
  const paidPublic = fx.applied.treasuryCents;
  // Every check above reads the session tables as they were before this event; the transition is
  // applied only now, because inside a commit draft it writes those tables in place.
  const process = applyElapsedStudyEvent(state.process, p.event);
  const activityTimeByAgent = cowRecord('activityTimeByAgent', w.activityTimeByAgent);
  if (fx.reserveTime)
    activityTimeByAgent[s.actorId] = {
      agentId: asAgentId(s.actorId),
      activity: 'education',
      commandType: 'AgentStudy',
      policyVersion: RESIDENT_ACTIVITY_PROGRESS_VERSION,
      settlementTiming: 'effects-during-activity',
      startedAt: s.startedAt,
      availableAt: s.until,
      durationSeconds: (s.until - s.startedAt) / 1000,
      committedAt: w.clock.now,
    };
  else if (fx.releaseTime)
    activityTimeByAgent[s.actorId] = {
      ...r!,
      availableAt: s.settledAt,
      durationSeconds: s.elapsedMs / 1000,
    };
  return {
    ...w,
    residentStudy: { ...state, process },
    activityTimeByAgent,
    agents: cowSet('agents', w.agents, s.actorId, {
      ...a,
      balance,
      educationScore: p.educationAfter,
    }),
    ...(w.treasury === undefined ? {} : { treasury }),
    moneySupply:
      w.moneySupply + p.transactions.reduce((sum, t) => sum + calculateCirculatingMoneyDelta(t), 0),
    ...(paidPublic > 0
      ? {
          publicBudget: {
            cumulativeSpendingByService: { ...w.publicBudget?.cumulativeSpendingByService },
            serviceBalances: {
              ...w.publicBudget?.serviceBalances,
              education: (w.publicBudget?.serviceBalances.education ?? 0) + paidPublic,
            },
            lastSettledAt: w.publicBudget?.lastSettledAt ?? s.settledAt,
          },
        }
      : {}),
  };
}
