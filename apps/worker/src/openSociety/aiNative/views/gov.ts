/**
 * The `gov` and `calendar` tables.
 */
import type { PublicOfficeElection } from '@aivilization/governance';
import {
  marketCalendarScheduleOf,
  marketDayFactsAt,
  mayVote,
  readMarketDayState,
  readPublicInfraState,
} from '@aivilization/world';
import { buildCaseJudgeDossier, buildPublicDishonestRegistry } from '../../justiceCredit';
import { votingFactsOf } from '../../newcomers/votingStandings';
import { computeOutsideBalanceOfPayments } from '../../outside';
import {
  buildInfrastructureProjectsView,
  holdsPayOffice,
  publicMoneyToday,
} from '../../publicInfra';
import { publicPurseText, reliefNow } from '../../fiscal/publicPurse';
import { ordinaryPeople } from '../../settlement';
import { publicPolicies } from '../publicPolicies';
import { centsToYuan, formatTownTime, placeNameOf, residentNameOf } from '../selfHeal';
import { streetsOfLate } from './streets';
import { type AiQueryArgs, type AiQueryInput, dayMsOf } from './shared';

export function queryGov(input: AiQueryInput, args: AiQueryArgs) {
  const { state, actorId } = input;
  const w = state.world;
  const dayMs = dayMsOf(input.policies);
  const gov = w.publicGovernance;
  /** How the last count came out: a table that shows only the next election reads as a recount. */
  const lastCount = (last: PublicOfficeElection | undefined): string | null => {
    if (last === undefined) return null;
    const name = (id: string) => residentNameOf(state, id, input.manifest);
    const votes = last.tally.map((one) => `${name(one.candidateId)} ${one.votes} 票`).join('，');
    return `${formatTownTime(last.at, dayMs)} 计票：${
      last.winnerId === null ? '没有人当选' : `${name(last.winnerId)}当选`
    }${votes === '' ? '' : `（${votes}）`}`;
  };
  const offices = Object.entries(gov?.authority.offices?.seats ?? {}).map(([seatId, seat]) => {
    const voteCounts: Record<string, number> = {};
    for (const ballot of Object.values(seat.ballots ?? {})) {
      voteCounts[ballot.candidateId] = (voteCounts[ballot.candidateId] ?? 0) + 1;
    }
    const candidates = Object.values(seat.candidates ?? {})
      .sort((a, b) => a.order - b.order || a.residentId.localeCompare(b.residentId, 'en'))
      .map((cand) => ({
        residentId: cand.residentId,
        name: residentNameOf(state, cand.residentId, input.manifest),
        statement: cand.statement,
        voteCount: voteCounts[cand.residentId] ?? 0,
      }));
    return {
      seatId,
      holderId: seat.holder?.residentId ?? null,
      holderName:
        seat.holder === undefined
          ? null
          : residentNameOf(state, seat.holder.residentId, input.manifest),
      ...(seat.elect === undefined
        ? {}
        : {
            electedNext: residentNameOf(state, seat.elect.residentId, input.manifest),
            takesOfficeAt: formatTownTime(seat.elect.seatsAt, dayMs),
          }),
      lastElection: lastCount(seat.lastElection),
      // Of the election that is open now: after a count, the one for the next term.
      nextElectionClosesAt: formatTownTime(seat.electionClosesAt, dayMs),
      candidates,
      totalBallots: Object.keys(seat.ballots ?? {}).length,
      myVote: seat.ballots?.[actorId]?.candidateId ?? null,
    };
  });
  const cases = Object.values(state.agreements?.cases ?? {})
    .filter((kase) => {
      if (args.scope === 'open' && kase.status !== 'open') return false;
      if (
        args.scope === 'mine' &&
        kase.filerId !== actorId &&
        kase.respondentId !== actorId &&
        kase.judgeId !== actorId
      )
        return false;
      if (args.filter !== undefined && kase.id !== args.filter) return false;
      return true;
    })
    .sort((a, b) => b.filedAt - a.filedAt)
    .map((kase) =>
      buildCaseJudgeDossier({
        state,
        manifest: input.manifest,
        policies: input.policies,
        kase,
        dayMs,
      }),
    );
  const proposalsRaw = gov?.authority.proposals ?? {};
  const proposals = Object.values(proposalsRaw)
    .filter((prop) => {
      if (args.scope === 'open' && prop.status !== 'voting') return false;
      if (args.scope === 'mine' && prop.authorId !== actorId) return false;
      if (args.filter !== undefined && prop.id !== args.filter) return false;
      return true;
    })
    .map((prop) => {
      const votes = prop.votes ?? {};
      const counts = { yes: 0, no: 0, abstain: 0 };
      for (const v of Object.values(votes)) {
        if (v.choice === 'yes' || v.choice === 'no' || v.choice === 'abstain')
          counts[v.choice] += 1;
      }
      return {
        billId: prop.id,
        proposerId: prop.authorId,
        text: prop.text,
        status: prop.status,
        yesCount: counts.yes,
        noCount: counts.no,
        abstainCount: counts.abstain,
        myVote: votes[actorId]?.choice ?? null,
        closesAt: formatTownTime(prop.closesAt, dayMs),
      };
    });

  const payOffice = gov?.authority.offices?.offices.find((o) => o.actions.includes('pay'));
  const treasuryCents = w.treasury ?? 0;
  const today = publicMoneyToday(w);
  const publicSpend =
    gov?.authority.grant.payments !== undefined && payOffice !== undefined
      ? {
          enabled: true,
          mode: 'office-pay' as const,
          officeId: payOffice.id,
          ...(today === undefined
            ? {}
            : {
                dailyPayShare: today.share,
                capPer24hYuan: centsToYuan(today.capCents),
                paidInLast24hYuan: centsToYuan(today.paidCents),
                mayPayNowYuan: centsToYuan(Math.max(0, today.capCents - today.paidCents)),
              }),
          ...(holdsPayOffice(state, actorId)
            ? {
                usage:
                  'civic_governance(action="public_spend", to_account="<居民或企业ID>", amount_yuan=<元>, text="<用途>")',
              }
            : {}),
        }
      : undefined;
  const relief =
    w.publicRelief === undefined
      ? undefined
      : {
          revision: w.publicRelief.current.revision,
          axis: w.publicRelief.current.terms.axis,
          below: w.publicRelief.current.terms.below,
          amountYuan: centsToYuan(w.publicRelief.current.terms.amount),
          costPerDayYuan: centsToYuan(reliefNow(state, w.publicRelief.current.terms).perDayCents),
          paidCount: w.publicRelief.paid,
          lapsedCount: w.publicRelief.lapsed,
        };

  // Somebody who moved here reads what their vote still waits for.
  const votingTerms = input.manifest.townDefinition?.w3?.votingQualification;
  const votingFacts = votingFactsOf(state, actorId, input.policies);
  const officeActs = Object.values(gov?.authority.offices?.acts ?? {})
    .sort((a, b) => b.at - a.at || b.id.localeCompare(a.id, 'en'))
    .slice(0, 10)
    .map((act) => ({
      decisionId: act.id,
      office: act.officeId,
      holderId: act.holderId,
      text: act.text ?? act.action.kind,
      status: act.status,
      effectiveAt: act.tookEffectAt ?? act.effectiveAt ?? act.at,
    }));
  // The rule counts lunar days; whoever reads it lives by the town's.
  const calendar = queryCalendar(input);
  const reliefTerms = w.publicRelief?.current.terms;
  const whoWouldGet =
    reliefTerms === undefined
      ? ''
      : [30, 50, 70, 100]
          .map(
            (below) =>
              `填 ${below} 有 ${reliefNow(state, { ...reliefTerms, below }).people} 人能领`,
          )
          .join('，');
  const policies = publicPolicies(input).map(({ key, name, value, unit, allowed, changedBy }) => ({
    policyKey: key,
    name:
      key === 'market.days' && calendar.nextMarketDays !== undefined
        ? `${name}，不是镇上第几天；今天${calendar.isMarketDay ? '是' : '不是'}集日，下几次：${calendar.nextMarketDays}`
        : key === 'relief.below'
          ? `${name}（照现在大家的身体，${whoWouldGet}）`
          : name,
    value,
    unit,
    allowed,
    changedBy,
  }));

  // Whoever governs decides where they may build and which way the roads go.
  const ordinary = ordinaryPeople(w);
  const streets = streetsOfLate(w);
  const purseText = publicPurseText(state);
  return {
    topic: 'gov',
    asOf: formatTownTime(w.clock.now, dayMs),
    treasuryBalanceYuan: centsToYuan(treasuryCents),
    ...(purseText === undefined ? {} : { publicMoney: purseText }),
    ...(ordinary === undefined ? {} : { ordinaryPeople: ordinary }),
    ...(streets === undefined ? {} : { streets }),
    ...(publicSpend === undefined ? {} : { publicSpend }),
    ...(relief === undefined ? {} : { relief }),
    ...(votingFacts === undefined || votingTerms === undefined
      ? {}
      : {
          myVotingRight: {
            canVote: mayVote(w, actorId),
            daysHere: votingFacts.residentDays,
            daysHereNeeded: votingTerms.minimumResidentDays,
            daysEmployed: votingFacts.employedDays,
            daysEmployedNeeded: votingTerms.minimumEmployedDays,
            hasHome: votingFacts.hasHome,
            daysInArrears: votingFacts.arrearsDays,
            daysInArrearsAllowed: votingTerms.maximumArrearsDays,
          },
        }),
    offices,
    proposals,
    policies,
    officeActs,
    cases,
    dishonestRegistry: buildPublicDishonestRegistry(state, input.manifest),
    // What public money bought of shops its spender has a part in, against the best price elsewhere.
    boughtOfSpendersOwnShops: (readPublicInfraState(w)?.ownShops ?? []).map((one) => ({
      at: formatTownTime(one.at, dayMs),
      spender: residentNameOf(state, one.spenderId, input.manifest),
      shop: w.enterprises[one.sellerId]?.name ?? one.sellerId,
      commodity: one.commodity,
      quantity: one.bought,
      unitPriceYuan: centsToYuan(one.unitPriceCents),
      bestElsewhereYuan: one.elsewhereCents === undefined ? null : centsToYuan(one.elsewhereCents),
    })),
    infrastructureProjects: buildInfrastructureProjectsView(state, input.manifest, actorId),
    balanceWithOutside: computeOutsideBalanceOfPayments(state).last24h,
  };
}

export function queryCalendar(input: AiQueryInput) {
  const { state, policies } = input;
  const w = state.world;
  const dayMs = dayMsOf(policies);
  const now = w.clock.now;
  const schedule = marketCalendarScheduleOf(input.manifest.townDefinition, w);
  const facts = schedule === undefined ? undefined : marketDayFactsAt(schedule, now, dayMs);
  return {
    topic: 'calendar',
    asOf: formatTownTime(now, dayMs),
    ...(schedule === undefined || facts === undefined
      ? {}
      : {
          today: `第 ${facts.dayNumber} 天，${facts.solarDate}，农历${facts.lunarText}`,
          marketDays: `农历日子的末位是 ${schedule.rules.marketLunarDays.map((day) => day % 10).join('、')} 的都是集日，每旬都有`,
          isMarketDay: facts.isMarketDay,
          nextMarketDays: facts.nextMarketDays
            .map((day) => `第 ${day.dayNumber} 天（农历${day.lunarText}）`)
            .join('、'),
          stallPlaces: facts.marketPlaces.map((id) => ({ id, name: placeNameOf(state, id) })),
          stallFeeYuan: centsToYuan(facts.stallFeeCents),
          openStalls: Object.values(readMarketDayState(w)?.stalls ?? {}).filter(
            (stall) => stall.openedAt <= now && now < stall.validUntil,
          ).length,
          ...(facts.festival.next === undefined
            ? {}
            : {
                nextFestival: `${facts.festival.next.name}，第 ${facts.dayNumber + facts.festival.next.daysUntil} 天，还有 ${facts.festival.next.daysUntil} 天`,
              }),
        }),
  };
}
