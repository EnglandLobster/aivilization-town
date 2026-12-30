/**
 * The `jobs` table.
 */
import { endTimeText } from '../../units/humanUnits';
import { hiredAs, netOpenJobSlots } from '@aivilization/enterprise';
import {
  enterpriseWorkRoom,
  firmInTheWay,
  isDayWork,
  maxAvailableLaborSeconds,
  outworkFareShort,
  outworkPhaseEtaAt,
  publicPostPlaces,
  publicPostVacancies,
  readOutworkByAgent,
  unplacedStartupFallbackPlace,
} from '@aivilization/world';
import { ageDaysOf, legalCapacityOf } from '../../lifeCourse/legalCapacity';
import { buildDeliveryGigs } from '../../logistics/view';
import { fullDayHours } from '../../dayWage';
import { publicPostDecision, recruitmentCycleNow } from '../../publicPostDecision';
import { tradesText } from '../../workPractice';
import { centsToYuan, formatTownTime, placeNameOf } from '../selfHeal';
import { otherTownsHiring } from './otherTowns';
import {
  type AiQueryArgs,
  type AiQueryInput,
  dayMsOf,
  matchesPlace,
  matchesText,
  walkMinOf,
} from './shared';

export function queryJobs(input: AiQueryInput, args: AiQueryArgs) {
  const { state, actorId } = input;
  const c = input;
  const w = state.world;
  const dayMs = dayMsOf(input.policies);
  const me = w.agents[actorId];
  const publicPosts: Record<string, unknown>[] = [];
  const enterpriseJobs: Record<string, unknown>[] = [];

  const labor = w.publicLabor?.configuration;
  const decision = publicPostDecision(w, recruitmentCycleNow(w), dayMs);
  const actorCapacity = legalCapacityOf(state, actorId);
  const actorAgeDays = ageDaysOf(state, actorId);
  const childWork = state.childhood?.work;
  const isLightWorkMinor =
    childWork !== undefined &&
    actorAgeDays !== undefined &&
    actorAgeDays < childWork.lightWorkUntilAgeDays;
  const eligibilityForOccupation = (occ: string) => {
    if (actorCapacity === 'none' || actorCapacity === 'everyday') {
      return { eligible: false as const, reason: 'too-young-to-work' as const };
    }
    if (
      actorCapacity === 'everyday-and-work' &&
      isLightWorkMinor &&
      childWork.heavyOccupations.includes(occ)
    ) {
      return { eligible: false as const, reason: 'light-work-only' as const };
    }
    return { eligible: true as const };
  };
  if (labor !== undefined && args.scope !== 'mine') {
    for (const [occ, wage] of Object.entries(labor.occupationWages)) {
      const places = publicPostPlaces(labor, occ);
      if (args.filter !== undefined && !matchesText(occ, args.filter)) continue;
      if (args.place_id !== undefined && !places.some((p) => matchesPlace(state, p, args.place_id)))
        continue;
      const open = publicPostVacancies(w, occ);
      // Full posts are left out while browsing, so nobody applies in vain.
      if (args.filter === undefined && open !== undefined && open <= 0) continue;
      const eligibility = firmInTheWay(w, actorId, occ)
        ? { eligible: false as const, reason: 'runs-a-firm' as const }
        : eligibilityForOccupation(occ);
      // So are posts this resident may not hold (heavy work for minors, any for who runs a firm).
      if (args.scope === 'open' && args.filter === undefined && !eligibility.eligible) continue;
      publicPosts.push({
        publicPost: occ,
        // Paid for this many hours of work (the pay policy's reference shift).
        wageYuan: centsToYuan(wage),
        forHours: labor.pay.referenceSeconds / 3600,
        seats: labor.occupationSeats?.[occ] ?? null,
        open: open ?? null,
        ...(isDayWork(w, occ)
          ? { decidedHow: '工地零工，当场收人，工钱开发商已经存在镇上' }
          : decision === undefined
            ? {}
            : { decidedAt: decision.at, decidedHow: decision.how }),
        eligible: eligibility.eligible,
        ...(eligibility.eligible ? {} : { reason: eligibility.reason }),
        places: places.map((id) => ({
          id,
          name: placeNameOf(state, id),
          walkMin: walkMinOf(c, id),
        })),
      });
    }
  }

  for (const firm of Object.values(w.enterprises).sort((a, b) =>
    a.enterpriseId.localeCompare(b.enterpriseId, 'en'),
  )) {
    if (firm.status !== 'active') continue;
    const isEmployee = (firm.employeeAgentIds as readonly string[]).includes(actorId);
    const isOwner = firm.ownerAgentId === actorId;
    const isMine = isOwner || isEmployee;
    if (args.scope === 'mine' && !isMine) continue;
    if (
      args.filter !== undefined &&
      !matchesText(firm.name, args.filter) &&
      !matchesText(firm.enterpriseId, args.filter) &&
      !matchesText(firm.industryTag, args.filter)
    )
      continue;
    if (!matchesPlace(state, firm.placeId, args.place_id)) continue;
    const posting = firm.jobPosting;
    const openSlots = netOpenJobSlots(firm);
    // Only show genuinely joinable positions (`netOpenJobSlots`)
    // unless inspecting own firm or querying a specific target explicitly.
    if (openSlots <= 0 && !isMine && (args.scope !== 'all' || args.filter === undefined)) continue;
    if (openSlots > 0 || isMine || args.scope === 'all') {
      const eligibility = eligibilityForOccupation(firm.occupationName);
      // Hide ineligible jobs (e.g. heavy work for minors) during open browsing so residents see
      // only jobs they can actually apply to; explicit target/all queries still show the reason.
      if (!isMine && args.scope === 'open' && args.filter === undefined && !eligibility.eligible) {
        continue;
      }
      const fallbackPlaceId = unplacedStartupFallbackPlace(w, firm.enterpriseId);
      enterpriseJobs.push({
        enterpriseId: firm.enterpriseId,
        enterpriseName: firm.name,
        industryTag: firm.industryTag ?? null,
        ownerId: firm.ownerAgentId,
        placeId: firm.placeId ?? null,
        placeName: firm.placeId === undefined ? '没有铺面' : placeNameOf(state, firm.placeId),
        walkMin: walkMinOf(c, firm.placeId) ?? null,
        ...(fallbackPlaceId === undefined
          ? {}
          : {
              effectiveWorkplaceId: fallbackPlaceId,
              effectiveWorkplaceName: placeNameOf(state, fallbackPlaceId),
            }),
        openSlots,
        job: hiredAs(firm),
        wageOfferYuan: centsToYuan(posting?.wageOffer ?? 0),
        forHours: fullDayHours(w),
        ...posting?.says,
        employeeCount: firm.employeeAgentIds.length,
        workplaceHolds: enterpriseWorkRoom(w, firm) ?? null,
        eligible: isMine ? true : eligibility.eligible,
        ...(isMine || eligibility.eligible ? {} : { reason: eligibility.reason }),
        isEmployee,
        isOwner,
      });
    }
  }

  const myApplications = w.jobApplications
    .filter((one) => one.agentId === actorId && one.status === 'pending')
    .map((one) => ({
      publicPost: one.occupationName,
      appliedAt: formatTownTime(one.submittedAt, dayMs),
      decidedAt: publicPostDecision(w, one.cycleNumber, dayMs)?.at ?? null,
    }));

  const outworkTerms = input.manifest.townDefinition?.gen2?.outwork;
  const canOutwork = actorCapacity === 'full';
  const outworkJobs =
    outworkTerms === undefined ||
    args.scope === 'mine' ||
    (args.scope === 'open' && args.filter === undefined && !canOutwork)
      ? []
      : outworkTerms.destinations.map((dest) => ({
          destinationId: dest.id,
          name: dest.name,
          wagePerDayYuan: centsToYuan(dest.dailyWageCents),
          eligible: canOutwork,
          ...(canOutwork ? {} : { reason: 'no-legal-capacity' as const }),
        }));

  const myOutworkRec = readOutworkByAgent(w)?.[actorId];
  const myOutworkEtaAt = myOutworkRec === undefined ? undefined : outworkPhaseEtaAt(myOutworkRec);
  const myOutwork =
    myOutworkRec === undefined
      ? undefined
      : {
          phase: myOutworkRec.phase,
          destinationId: myOutworkRec.destinationId,
          destinationName: myOutworkRec.destinationName,
          settledDays: myOutworkRec.settledDays,
          stayDays: myOutworkRec.stayDays,
          ...(myOutworkEtaAt === undefined
            ? {}
            : { etaAt: myOutworkEtaAt, etaText: endTimeText(myOutworkEtaAt, dayMs) }),
          note:
            myOutworkRec.phase === 'on-leave'
              ? '你正在镇上临时探亲（外地工位保留）；可 leave_town(action="return") 回去上工或 wait_until(summary="继续在外打工") 留在镇上。'
              : myOutworkRec.phase === 'working'
                ? `你正在外地打工，离镇期间不能申请镇内岗位；${(outworkFareShort(w, actorId)?.toReturn ?? 0) === 0 ? '提前回镇可调 leave_town(action="return")，或' : '提前回镇的路费还不够，'}用 wait_until 等期满。`
                : '你正在外出务工往返途中，暂不能申请镇内岗位；请用 wait_until 等待抵达。',
        };

  const canDeliverGigs = actorCapacity === 'full' || actorCapacity === 'everyday-and-work';
  const canPickupParcels = actorCapacity !== 'none';
  const isOpenBrowse = args.scope === 'open' && args.filter === undefined;
  const deliveryGigs = buildDeliveryGigs({
    state,
    manifest: input.manifest,
    actorId,
    ...(args.filter === undefined ? {} : { target: args.filter }),
    ...(args.place_id === undefined ? {} : { place: args.place_id }),
    mineOnly: args.scope === 'mine',
    canDeliver: canDeliverGigs,
    canPickup: canPickupParcels,
    paidOnly: isOpenBrowse,
    hideIneligible: isOpenBrowse,
  });

  const myLaborBudget =
    me === undefined || w.residentLabor === undefined
      ? undefined
      : {
          remainingHours:
            Math.round(
              (maxAvailableLaborSeconds({
                projection: w,
                actorId,
                maxSeconds: 28_800,
                minSeconds: 1800,
                policies: input.policies,
              }) /
                3600) *
                10,
            ) / 10,
          energy: Math.round(me.physiology.energy),
          health: Math.round(me.physiology.health),
          energyCostPerHour: w.residentLabor.configuration.effort.energyCostPerHour,
          note: '工时额度随精力恢复（睡觉/休息）动态回升；默认或8小时上工超过余额时会自动按剩余额度排班。',
        };

  return {
    topic: 'jobs',
    asOf: formatTownTime(w.clock.now, dayMs),
    myJob: me?.job ?? null,
    myPractice: tradesText(w, input.manifest.townDefinition, actorId),
    myEmployerId:
      Object.values(w.enterprises).find(
        (e) => e.status === 'active' && (e.employeeAgentIds as readonly string[]).includes(actorId),
      )?.enterpriseId ?? null,
    ...(myOutwork === undefined ? {} : { myOutwork }),
    ...(myLaborBudget === undefined ? {} : { myLaborBudget }),
    ...(myApplications.length === 0 ? {} : { myApplications }),
    publicPosts,
    enterpriseJobs,
    outworkJobs,
    ...(args.scope === 'mine' ? {} : otherTownsHiring(w, dayMs)),
    deliveryGigs,
  };
}
