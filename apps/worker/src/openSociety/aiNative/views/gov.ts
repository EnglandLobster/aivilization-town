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
  readSocialInsuranceState,
  isSocialInsuranceInsured,
  socialInsuranceTermsOf,
  publicServiceBalance,
  townBorrowingList,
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
import { habitsOf, habitText } from '../../routines/habitWords';
import { ordinaryPeople } from '../../settlement';
import { codeWords } from '../refusals';
import { homeVote, voteText } from '../executors/civic';
import { announcedChange, publicPolicies } from '../publicPolicies';
import { centsToYuan, formatTownTime, placeNameOf, residentNameOf } from '../selfHeal';
import { streetsOfLate } from './streets';
import { type AiQueryArgs, type AiQueryInput, dayMsOf, matchesText } from './shared';

/** What an office may pay today, and what becomes of a payment there is no room for yet. */
function payRoomText(
  { share, capCents, paidCents, next }: NonNullable<ReturnType<typeof publicMoneyToday>>,
  dayMs: number,
): string {
  const now = centsToYuan(Math.max(0, capCents - paidCents));
  const again =
    next === undefined
      ? ''
      : `（${formatTownTime(next.at, dayMs)} 起空出 ${centsToYuan(next.cents)} 元）`;
  return `过去 24 小时最多拨镇库的 ${Math.round(share * 100)}%，公共工程也算；马上能付 ${now} 元。公共工程要够整笔才能开；别的超出了现在也可以批，不用等：镇上排着队，一有空额自动付${again}`;
}

/** What became of an act of an office, in words. */
const ACT_STATUS = {
  'pending-notice': '已公布，还没生效',
  'in-force': '已生效',
  invalidated: '被表决撤销',
  lapsed: '没有办成',
} as const;
const lapsedWords = (code: string): string =>
  code === 'holder-no-longer-in-office'
    ? '到时他已经不在任了'
    : code === 'public-office-daily-pay-limit'
      ? '到时镇库的钱少了，这一笔超过一天能拨的'
      : (codeWords(code) ?? '到时已经办不成了');
const BILL_STATUS = {
  voting: '正在表决',
  approved: '通过了，还没生效',
  executed: '通过并已生效',
  rejected: '没有通过',
  withdrawn: '撤回了',
  invalidated: '被表决撤销',
  'already-so': '不用表决了：要改的已经是这样',
} as const;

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
    const mine = homeVote(input, seat.ballots ?? {});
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
      myHouseholdVote: mine === undefined ? null : voteText(input, mine),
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
      if (!matchesText(kase.id, args.filter)) return false;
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
      // What everybody is asked to vote on now is there whatever they look for.
      if (prop.status !== 'voting' && !matchesText(`${prop.id} ${prop.text}`, args.filter))
        return false;
      return true;
    })
    .map((prop) => {
      const votes = prop.votes ?? {};
      const mine = homeVote(input, votes);
      const counts = { yes: 0, no: 0, abstain: 0 };
      for (const v of Object.values(votes)) {
        if (v.choice === 'yes' || v.choice === 'no' || v.choice === 'abstain')
          counts[v.choice] += 1;
      }
      return {
        billId: prop.id,
        proposerId: prop.authorId,
        text: prop.text,
        status: BILL_STATUS[prop.status],
        yesCount: counts.yes,
        noCount: counts.no,
        abstainCount: counts.abstain,
        myHouseholdVote: mine === undefined ? null : voteText(input, mine),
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
                capPer24hYuan: centsToYuan(today.capCents),
                paidInLast24hYuan: centsToYuan(today.paidCents),
                room: payRoomText(today, dayMs),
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
          // What the terms are is in the policies.
          costPerDayYuan: centsToYuan(reliefNow(state, w.publicRelief.current.terms).perDayCents),
          paidSoFarYuan: centsToYuan(w.publicRelief.paid),
          ...(w.publicRelief.nextAt === undefined
            ? {}
            : {
                nextPaid: `${formatTownTime(w.publicRelief.nextAt, dayMs)}，按那一刻各人的身体发，自动到账`,
              }),
        };

  const siTerms = socialInsuranceTermsOf(input.manifest.townDefinition, w);
  const si = readSocialInsuranceState(w);
  const pct = (rate: number) => Math.round(rate * 10_000) / 100;
  const sumValues = (map: Readonly<Record<string, number>>) =>
    Object.values(map).reduce((total, value) => total + value, 0);
  const socialInsuranceSummary =
    siTerms === undefined
      ? undefined
      : {
          balanceYuan: centsToYuan(si.balanceCents),
          treasuryTopUpsYuan: centsToYuan(si.treasuryTopUpsCents),
          owedTotalYuan: centsToYuan(sumValues(si.owedBenefitCents)),
          firmArrearsTotalYuan: centsToYuan(sumValues(si.firmArrearsCents)),
          rule: `在店名册受雇的人发工资时个人扣 ${pct(siTerms.employeeRate)}%、店里另缴 ${pct(siTerms.employerRate)}%，都进独立的社保账；参保人（在店名册受雇或缴过个人社保）门诊诊费社保报 ${pct(siTerms.medicalReimburseRate)}%（诊所费仍先全额付进镇库，社保另补给本人）；参保人工伤按损失估值赔 ${pct(siTerms.workInjuryPayRate)}%，失能天数达 ${siTerms.disabilityMinIncapacityDays} 天另发一次性补助 ${centsToYuan(siTerms.disabilityGrantCents)} 元；退休且不在外镇领养老金的每 30 天发养老金 ${centsToYuan(siTerms.pensionMonthlyCents)} 元。社保待遇先从社保账付，不够由镇库在自有现金内补，还不够记成社保欠付、以后补发；店里单位缴费现金不够记欠缴、以后补收。比例和待遇见本表里社保类的规则项，可用 decree 或 propose_bill 改。`,
          mine: {
            insured: isSocialInsuranceInsured(w, actorId),
            personalContributedYuan: centsToYuan(si.personalContributedCents[actorId] ?? 0),
            owedToYouYuan: centsToYuan(si.owedBenefitCents[actorId] ?? 0),
            retired: state.lifeCourse?.retirements[actorId] !== undefined,
          },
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
      status: ACT_STATUS[act.status],
      ...(act.lapsedReason === undefined ? {} : { why: lapsedWords(act.lapsedReason) }),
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
  const policies = publicPolicies(input).map((policy) => {
    const { key, name, value, unit, allowed, changedBy } = policy;
    const next = announcedChange(input, policy);
    return {
      policyKey: key,
      name:
        key === 'market.days' && calendar.nextMarketDays !== undefined
          ? `${name}，不是镇上第几天；今天${calendar.isMarketDay ? '是' : '不是'}集日，下几次：${calendar.nextMarketDays}`
          : key === 'relief.below'
            ? `${name}（照现在大家的身体，${whoWouldGet}）`
            : name,
      value,
      unit,
      ...(next === undefined
        ? {}
        : { changesTo: `${formatTownTime(next.at, dayMs)} 起 ${next.value}${unit}` }),
      allowed,
      changedBy,
    };
  });

  // Whoever governs decides where they may build and which way the roads go.
  const ordinary = ordinaryPeople(w);
  const streets = streetsOfLate(w);
  const purseText = publicPurseText(state);
  return {
    topic: 'gov',
    asOf: formatTownTime(w.clock.now, dayMs),
    treasuryBalanceYuan: centsToYuan(treasuryCents),
    ...(socialInsuranceSummary === undefined ? {} : { socialInsurance: socialInsuranceSummary }),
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
            countedAt: '每天 00:00 算一次，够了从那时起能投',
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
    townBorrowings: townBorrowingList(w).map((b) => {
      if (b.lenderKind === 'residents') {
        const series = Object.values(state.agreements?.certificates?.series ?? {}).find(
          (s) => s.billId === b.proposalId,
        );
        const units = Object.values(state.agreements?.obligations ?? {}).filter(
          (o) => o.source.kind === 'certificate' && o.source.id === series?.id,
        );
        const outstanding = units.filter((o) => o.status === 'open' || o.status === 'defaulted');
        return {
          loanId: b.loanId,
          lender: '居民',
          project: b.project,
          seriesId: series?.id,
          raisedYuan: centsToYuan((series?.unitsSold ?? 0) * (series?.priceCents ?? 0)),
          owedYuan: centsToYuan(
            outstanding.reduce(
              (n, o) => n + (o.content.kind === 'money' ? o.content.amountCents : 0),
              0,
            ),
          ),
          status: units.some((o) => o.defaultedAt !== undefined)
            ? '曾公开违约'
            : (series?.offerUntil ?? 0) > w.clock.now
              ? '认购期'
              : outstanding.length
                ? '待偿还'
                : '已结束',
          nextPaymentAt: formatTownTime(b.nextPaymentAt, dayMs),
          projectFundBalanceYuan: centsToYuan(publicServiceBalance(w, b.projectFundService)),
          repaymentSource: b.repaymentSource,
        };
      }
      return {
        loanId: b.loanId,
        lender: b.lenderKind === 'superior' ? '上级政府' : '镇银行',
        project: b.project,
        originalPrincipalYuan: centsToYuan(b.principalCents),
        outstandingPrincipalYuan: centsToYuan(b.outstandingPrincipalCents),
        accruedInterestYuan: centsToYuan(b.accruedInterestCents),
        annualRatePct: Math.round(b.dailyInterestRate * 365 * 10000) / 100,
        monthlyPaymentYuan: centsToYuan(b.monthlyPaymentCents),
        nextPaymentAt: formatTownTime(b.nextPaymentAt, dayMs),
        paidInstallments: b.paidInstallments,
        missedPayments: b.missedPayments,
        status:
          b.status === 'defaulted' ? '已公开违约' : b.status === 'repaid' ? '已还清' : '按期还款中',
        defaultedAt: b.defaultedAt === undefined ? null : formatTownTime(b.defaultedAt, dayMs),
        projectFundBalanceYuan: centsToYuan(publicServiceBalance(w, b.projectFundService)),
        repaymentSource: b.repaymentSource,
        purpose: b.purpose,
      };
    }),
    publicBorrowingTerms:
      input.manifest.townDefinition === undefined
        ? undefined
        : {
            maxTermMonths: input.manifest.townDefinition.credit.publicBorrowing.maxTermMonths,
            monthDays:
              input.manifest.townDefinition.credit.publicBorrowing.monthLengthMs / 86_400_000,
            superiorAnnualRatePct:
              Math.round(
                input.manifest.townDefinition.credit.publicBorrowing.superiorDailyInterestRate *
                  365 *
                  10000,
              ) / 100,
            hint: '镇长用 civic_governance(action="propose_borrow", amount_yuan=<元>, monthly_payment_yuan=<元>, project="road", text="<靠什么还>") 提议工程借款，居民用 vote 表决；lender 可选 town-bank、superior 或 residents（居民认购，前半月发售，一个月后按实际认购比例还，monthly_payment_yuan 写满额本息）。专户的钱只能投对应工程。',
          },
    wholeTownWithOutside: wholeTownWithOutside(state),
  };
}

/** What everybody in town together earned of the outside and paid it: none of it is the treasury's. */
function wholeTownWithOutside(state: AiQueryInput['state']): string {
  const day = computeOutsideBalanceOfPayments(state).last24h;
  const list = (parts: readonly (readonly [string, number])[]) =>
    parts
      .filter(([, yuan]) => yuan >= 1)
      .map(([what, yuan]) => `${what} ${Math.round(yuan)}`)
      .join('、');
  const came = list([
    ['卖到镇外', day.exportInflowYuan],
    ['外来客和普通住户买东西', day.visitorSpendInflowYuan + day.rescueSpendInflowYuan],
    ['在外打工带回', day.outworkRemittanceInflowYuan],
    ['上级拨款', day.fiscalTransferInflowYuan],
    ['别的', day.otherInflowYuan],
  ]);
  const went = list([
    ['口岸进货', day.importBreakdown.portImportYuan],
    ['网购', day.importBreakdown.onlineImportYuan],
    ['盖房装修的料', day.importBreakdown.housingImportYuan],
    ['公共工程', day.publicWorksOutflowYuan],
    ['别的', day.otherOutflowYuan],
  ]);
  return `过去一天全镇的人和店跟镇外的买卖，不是镇库的收支：进来 ${Math.round(day.totalInflowYuan)} 元${came === '' ? '' : `（${came}）`}，出去 ${Math.round(day.totalOutflowYuan)} 元${went === '' ? '' : `（${went}）`}`;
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
    myHabits: habitsOf(state, input.actorId).map((one) =>
      habitText(state, one, (id) => placeNameOf(state, id)),
    ),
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
