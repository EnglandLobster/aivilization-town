import { PROCUREMENT_SHORT } from '../enterprise/procurementWords';
import {
  enterpriseRestockAlertKey,
  firmRecipeUnitsInStock,
  isSiteCrew,
  overlayWrittenKeys,
  w3PropertyStateOf,
  type ConstructionCompletedPayload,
  type ConstructionStalledPayload,
  type EnterpriseAutoRestockAlertedPayload,
  type EnterprisePlacedPayload,
  type FirmRecipe,
} from '@aivilization/world';
import type { OpenSocietyState } from '../types';
import { addressedRequests } from '../attention';
import { stallText } from '../property/buildingLines';
import { materialsReach } from '../property/siteSupply';
import { residentActivityStage } from '../body/activityStage';
import { GOVERNANCE_VOTE_WAKE_LEAD_MS, townDayIndex } from './checkpoints';
import type { InterruptDetection, InterruptSignal, InterruptSource } from './interruptTypes';
import { socialWakePolicyEnabled } from './socialPolicy';
import { foodOutInterruptSource, selfConditionInterruptSource } from '../routines/routineSignals';
import { householdCareInterruptSource } from '../household/householdSignals';
import { wardCareUrgentSource } from '../household/wardUrgentSignals';
import { RESIDENT_MOOD_TERMS, moodSignalCrossings } from '@aivilization/society';
import type { OpenAgentPolicy } from '@aivilization/agent-runtime';

const DAY_MS = 86_400_000;
const AXES = ['satiety', 'energy', 'health'] as const;

/**
 * The agents a commit's preview wrote: none when the agent table is the committed one, the
 * overlay's written ids when the preview wrote into an overlay, else unknown (`undefined`).
 */
function writtenAgents(
  before: OpenSocietyState,
  after: OpenSocietyState,
): readonly string[] | undefined {
  if (after.world.agents === before.world.agents) return [];
  return overlayWrittenKeys(after.world.agents, before.world.agents);
}

const detected = (
  residentId: string,
  at: number,
  key: string,
  summary: string,
  sourceIds: readonly string[] = [],
): {
  readonly residentId: string;
  readonly signal: Omit<InterruptSignal, 'deliverAt' | 'urgency' | 'type'>;
} => ({
  residentId,
  signal: { key, detectedAt: at, summary, sourceIds },
});

/**
 * `body-threshold`: a physiological axis fell below the town's line in this step. Only a downward
 * crossing counts, and only once per axis per day, so a long decline does not keep waking the same
 * resident. A food or sleep habit has its own, higher line, where the habit acts by itself.
 *
 * The advance stops at the predicted crossing (`nextBodyBoundary`), so the crossing is detected
 * in the step that ends on it and delivered immediately.
 */
export const bodyThresholdSource: InterruptSource = {
  type: 'body-threshold',
  urgency: 'immediate',
  detect: (input: InterruptDetection) => {
    const after = input.after;
    const policy = input.policy.interrupts;
    if (after === undefined || policy === undefined) return [];
    const out = [];
    // Only a body whose physiology record changed can cross a line, so only those are sorted and
    // read (an unchanged record is the same object): the same signals, in the same order, without
    // sorting and checking the whole town on every commit.
    // scale-engine-v3 E6: only an agent record the commit wrote can hold a new physiology object;
    // with the due indexes, those are read from the overlay the preview wrote them into.
    const written = input.indexes === undefined ? undefined : writtenAgents(input.state, after);
    const changed = (written ?? Object.keys(after.residents)).filter((residentId) => {
      if (written !== undefined && !Object.hasOwn(after.residents, residentId)) return false;
      const before = input.state.world.agents[residentId]?.physiology;
      const now = after.world.agents[residentId]?.physiology;
      return before !== undefined && now !== undefined && before !== now;
    });
    for (const residentId of changed.sort((a, b) => a.localeCompare(b, 'en'))) {
      const before = input.state.world.agents[residentId]!.physiology;
      const now = after.world.agents[residentId]!.physiology;
      const lines = policy.bodyThresholds;
      for (const axis of AXES) {
        if (!(before[axis] >= lines[axis] && now[axis] < lines[axis])) continue;
        const day = townDayIndex(input.at, input.clock.dayLengthMs);
        out.push(
          detected(
            residentId,
            input.at,
            day === undefined ? axis : `${axis}:day-${day}`,
            `Your ${axis} fell below ${lines[axis]}.`,
            [`body-threshold:${axis}`],
          ),
        );
      }
      // In gen2 towns (`childhood`), keep waking a genuinely starving resident (who has no food
      // and could not buy any) once per day while satiety stays critical (`<= 5`), rather than
      // going silent after the initial day-1 downward crossing.
      if (
        after.childhood !== undefined &&
        after.lifeCourse?.residents[residentId]?.brain !== 'none' &&
        now.satiety <= 5
      ) {
        const day = townDayIndex(input.at, input.clock.dayLengthMs);
        out.push(
          detected(
            residentId,
            input.at,
            day === undefined ? 'starving' : `starving:day-${day}`,
            `危急：你的饱腹只剩 ${Math.round(now.satiety)}（健康 ${Math.round(now.health)}），手上没有能吃的食物或买不起食物，需要立刻想办法。`,
            ['body-threshold:starving'],
          ),
        );
      }
    }
    return out;
  },
};

/**
 * `wage-unpaid`: an enterprise payroll did not pay the full wage and the arrears grew. The fact is
 * in the enterprise's arrears memo; no money moved in it. One signal per accrual step.
 */
const wageUnpaidSource: InterruptSource = {
  type: 'wage-unpaid',
  urgency: 'next-checkpoint',
  detect: (input: InterruptDetection) => {
    const out = [];
    for (const event of input.effects.worldEvents ?? []) {
      if (event.type !== 'EnterpriseWageArrearsUpdated') continue;
      const p = event.payload;
      if (!(p.nextArrears > p.previousArrears)) continue;
      out.push(
        detected(
          p.agentId,
          input.at,
          `claim:${p.enterpriseId}:${p.agentId}:${p.previousArrears}->${p.nextArrears}`,
          `Your wage from enterprise ${p.enterpriseId} was short: ${p.wageAmount} due, ${p.paidAmount} paid, arrears now ${p.nextArrears}.`,
          [p.enterpriseId],
        ),
      );
    }
    return out;
  },
};

/**
 * `wage-voided`: public labour time that public funds could not pay lapsed and is never owed. Read
 * from the session's own `lapsedCents` growth, not from a re-computation of the wage rule.
 */
const wageVoidedSource: InterruptSource = {
  type: 'wage-voided',
  urgency: 'next-checkpoint',
  detect: (input: InterruptDetection) => {
    const out = [];
    for (const event of input.effects.worldEvents ?? []) {
      if (event.type !== 'PublicLaborCommitted') continue;
      for (const change of event.payload.events) {
        if (change.type !== 'PublicLaborSessionChanged') continue;
        const session = change.session;
        const before =
          input.state.world.publicLabor?.process.sessions[session.id]?.lapsedCents ?? 0;
        const after = session.lapsedCents ?? 0;
        if (!(after > before)) continue;
        out.push(
          detected(
            session.actorId,
            input.at,
            `session:${session.id}`,
            `Public labour pay for session ${session.id} has lapsed to ${after} in total; that part is never owed.`,
            [session.id],
          ),
        );
      }
    }
    return out;
  },
};

/**
 * `addressed`: an existing request that personally asks the resident for a response, under the
 * same `maxAddressees` and direct-message preference rules as the historical addressed wake. With
 * addressed wakes off, direct messages keep their own wake path in `informationTools`, so this
 * source is empty.
 */
const addressedSource: InterruptSource = {
  type: 'addressed',
  urgency: 'next-checkpoint',
  detect: (input: InterruptDetection) => {
    const cap = input.policy.addressedWake?.maxAddressees;
    // Town G hotfix tier: a town with sleep deferral or a social cap routes remote private
    // messages through this hook even without `resident-addressed-wake-v1`. Only messages are
    // picked up here; every other addressed request keeps its historical off path.
    const messagesOnly = cap === undefined && socialWakePolicyEnabled(input.policy);
    if (cap === undefined && !messagesOnly) return [];
    const out = [];
    for (const request of addressedRequests(input.state, input.effects)) {
      if (messagesOnly && request.kind !== 'message') continue;
      const to = [...new Set(request.to)].filter(
        (id) =>
          id !== input.actorId &&
          input.state.residents[id] !== undefined &&
          input.state.world.agents[id] !== undefined,
      );
      if (to.length === 0 || (cap !== undefined && to.length > cap)) continue;
      if (
        request.kind === 'message' &&
        input.state.communication?.preferences[to[0] ?? '']?.directWake === false
      )
        continue;
      const at = Math.max(input.at, request.notBefore ?? input.at);
      const key =
        request.kind === 'message'
          ? `message:${request.id}`
          : `addressed-${request.kind}:${request.id}`;
      for (const id of to)
        out.push(
          detected(id, at, key, `Addressed to you: ${request.kind} ${request.id}.`, [request.id]),
        );
    }
    return out;
  },
};

/**
 * `daily-reflection`: the day's reflection point has come and the resident has not taken it yet.
 * It is delivered at the next checkpoint, so a long shift sees it when the shift hands back; a
 * resident already in an opportunity has it marked as taken (`consumeDeliveredInterrupts`).
 */
const dailyReflectionSource: InterruptSource = {
  type: 'daily-reflection',
  urgency: 'next-checkpoint',
  detect: (input: InterruptDetection) => {
    const policy = input.policy.interrupts;
    const dayLength = input.clock.dayLengthMs;
    if (policy === undefined || dayLength === undefined) return [];
    const day = Math.floor(input.at / dayLength);
    const out = [];
    // Each resident is decided on their own record, so the due ones are found first and only they
    // are sorted: the same signals in the same order as sorting the whole town first.
    // The same predicate as before, its cheapest test first (most residents have reflected today
    // or are before their point), and the default point computed once (RFC W4 §10).
    const pointOf = (fraction: number) =>
      day * dayLength + Math.min(dayLength - 1, Math.round(fraction * dayLength));
    const defaultPoint = pointOf(policy.reflectionDayFraction);
    const residents = input.state.residents;
    const agents = input.state.world.agents;
    // scale-engine-v3 E6: the day's reflection queue answers with the same residents, already
    // sorted, leaving out only those whose signal the hook would drop as pending or delivered.
    const queued = input.indexes?.reflectionDue({
      state: input.state,
      effects: input.effects,
      at: input.at,
      day,
      pointOf: (resident) => {
        const fraction = resident?.attention?.reflection.dayFraction;
        return fraction === undefined ? defaultPoint : pointOf(fraction);
      },
      key: `daily-reflection:day-${day}`,
    });
    if (queued !== undefined)
      return queued.map((residentId) =>
        detected(
          residentId,
          input.at,
          `day-${day}`,
          `The daily reflection point has come (day ${day + 1}).`,
          [`daily-reflection:${day}`],
        ),
      );
    const due: string[] = [];
    for (const residentId of Object.keys(residents)) {
      const attention = residents[residentId]?.attention;
      if ((attention?.reflection.lastDay ?? -1) >= day) continue;
      const fraction = attention?.reflection.dayFraction;
      if (input.at < (fraction === undefined ? defaultPoint : pointOf(fraction))) continue;
      if (agents[residentId] === undefined) continue;
      due.push(residentId);
    }
    for (const residentId of due.sort((a, b) => a.localeCompare(b, 'en'))) {
      out.push(
        detected(
          residentId,
          input.at,
          `day-${day}`,
          `The daily reflection point has come (day ${day + 1}).`,
          [`daily-reflection:${day}`],
        ),
      );
    }
    return out;
  },
};

/**
 * `illness`: resident-mood-v1's own `immediate` source. It reports only facts about the resident's
 * own body: an illness starting this step, or mood/stress crossing the owner's own line. No advice,
 * no decision, and no other resident ever sees these values. Illness dedup is per illness episode;
 * mood/stress dedup once per dimension and day.
 */
const illnessSource: InterruptSource = {
  type: 'illness',
  urgency: 'immediate',
  detect: (input: InterruptDetection) => {
    if (input.policy.mood === undefined) return [];
    const out: {
      residentId: string;
      signal: Omit<InterruptSignal, 'deliverAt' | 'urgency' | 'type'>;
    }[] = [];
    const day = townDayIndex(input.at, input.clock.dayLengthMs);
    for (const event of input.effects.worldEvents ?? []) {
      if (event.type === 'ResidentIllnessChanged' && event.payload.status === 'started') {
        const p = event.payload;
        out.push(
          detected(
            p.agentId,
            input.at,
            `illness:${p.illness.id}`,
            `You have fallen ill (${p.illness.trigger}). You can seek treatment at a clinic yourself; nothing was done for you automatically.`,
            [p.illness.id],
          ),
        );
      } else if (event.type === 'MoodChanged') {
        const p = event.payload;
        for (const crossing of moodSignalCrossings(p.previous, p.next)) {
          const line =
            crossing.dimension === 'mood'
              ? RESIDENT_MOOD_TERMS.signal.moodBelow
              : RESIDENT_MOOD_TERMS.signal.stressAbove;
          out.push(
            detected(
              p.agentId,
              input.at,
              day === undefined ? crossing.dimension : `${crossing.dimension}:day-${day}`,
              crossing.dimension === 'mood'
                ? `Your mood is ${crossing.next} (below ${line}).`
                : `Your stress is ${crossing.next} (above ${line}).`,
              [`mood-threshold:${crossing.dimension}`],
            ),
          );
        }
      }
    }
    return out;
  },
};

/**
 * `governance-vote`: an open governance proposal or office election with candidates is within its
 * pre-deadline wake window (or just opened within it). Fires once per resident per proposal or
 * election cycle at the next checkpoint (never forces a vote; respects sleep filter). Gated on
 * `stakesFeed` so v0 and historical towns remain byte-identical.
 */
const governanceVoteDueSource: InterruptSource = {
  type: 'governance-vote',
  urgency: 'next-checkpoint',
  detect: (input: InterruptDetection) => {
    if (input.policy.stakesFeed === undefined) return [];
    const target = input.after ?? input.state;
    const authority = target.world.publicGovernance?.authority;
    if (authority === undefined) return [];
    const now = input.at;
    const residentIds = Object.keys(target.residents)
      .filter((id) => !target.residents[id]?.gone && target.world.agents[id] !== undefined)
      .sort((a, b) => a.localeCompare(b, 'en'));
    if (residentIds.length === 0) return [];
    const out = [];
    for (const proposal of Object.values(authority.proposals).sort((a, b) =>
      a.id.localeCompare(b.id, 'en'),
    )) {
      if (proposal.status !== 'voting' || proposal.closesAt <= now) continue;
      if (proposal.closesAt - now > GOVERNANCE_VOTE_WAKE_LEAD_MS) continue;
      const key = `proposal:${proposal.id}`;
      for (const residentId of residentIds) {
        if (proposal.votes[residentId] !== undefined) continue;
        out.push(
          detected(
            residentId,
            now,
            key,
            `Proposal "${proposal.text.slice(0, 60)}" is open for voting and closes soon (your choice whether to vote).`,
            [proposal.id],
          ),
        );
      }
    }
    const offices = authority.offices;
    for (const seat of Object.values(offices?.seats ?? {}).sort((a, b) =>
      a.officeId.localeCompare(b.officeId, 'en'),
    )) {
      const candidates = Object.keys(seat.candidates);
      if (candidates.length === 0 || seat.electionClosesAt <= now) continue;
      if (seat.electionClosesAt - now > GOVERNANCE_VOTE_WAKE_LEAD_MS) continue;
      const title = offices?.offices.find((o) => o.id === seat.officeId)?.title ?? seat.officeId;
      const key = `election:${seat.officeId}:${seat.electionClosesAt}`;
      for (const residentId of residentIds) {
        if (seat.ballots[residentId] !== undefined) continue;
        out.push(
          detected(
            residentId,
            now,
            key,
            `Election for ${title} (${candidates.length} candidates) closes soon (your choice whether to vote).`,
            [seat.officeId],
          ),
        );
      }
    }
    return out;
  },
};

/**
 * `firm-stockout`: an active enterprise's production input fell below one batch (including
 * fractional residues like 0.03 diesel or 1e-13 float leftovers — live-run-12), an inventory item
 * hit ~0, or an active counter shelf sold out during this commit. Wakes the owner at the next
 * checkpoint (at most once per firm and good per day; deciding whether to restock stays with the
 * owner). Gated on `stakesFeed`.
 */
const STOCK_EPSILON = 1e-6;
const firmStockoutSource: InterruptSource = {
  type: 'firm-stockout',
  urgency: 'next-checkpoint',
  detect: (input: InterruptDetection) => {
    if (input.policy.stakesFeed === undefined || input.after === undefined) return [];
    const before = input.state.world;
    const after = input.after.world;
    const day = townDayIndex(input.at, input.clock.dayLengthMs) ?? 0;
    const recipes = input.firmRecipes ?? [];
    const laborRecipes = new Map<string, FirmRecipe>();
    for (const ev of input.effects.worldEvents ?? []) {
      if (ev.type === 'ResidentLaborCommitted' && ev.payload.recipe !== undefined)
        laborRecipes.set(ev.payload.enterpriseId, ev.payload.recipe);
    }
    const out = [];
    for (const firm of Object.values(after.enterprises).sort((a, b) =>
      a.enterpriseId.localeCompare(b.enterpriseId, 'en'),
    )) {
      if (firm.status !== 'active') continue;
      const prev = before.enterprises[firm.enterpriseId];
      if (prev === undefined || prev.inventory === firm.inventory) continue;
      const ownerId = firm.ownerAgentId;
      if (input.after.residents[ownerId] === undefined) continue;
      const depleted = new Set<string>();
      for (const [good, prevQty] of Object.entries(prev.inventory)) {
        if (prevQty <= STOCK_EPSILON) continue;
        const nextQty = firm.inventory[good] ?? 0;
        if (nextQty <= STOCK_EPSILON) depleted.add(good);
      }
      const recipe =
        laborRecipes.get(firm.enterpriseId) ??
        recipes.find(
          (r) => r.id === firm.productionRecipeId && r.industryTag === firm.industryTag,
        ) ??
        recipes.find((r) => r.industryTag === firm.industryTag);
      if (
        recipe !== undefined &&
        firmRecipeUnitsInStock(recipe, prev.inventory) >= 1 &&
        firmRecipeUnitsInStock(recipe, firm.inventory) === 0
      ) {
        for (const [good, need] of Object.entries(recipe.inputs)) {
          if (need > 0 && (prev.inventory[good] ?? 0) >= need && (firm.inventory[good] ?? 0) < need)
            depleted.add(good);
        }
      }
      for (const good of [...depleted].sort((a, b) => a.localeCompare(b, 'en'))) {
        out.push(
          detected(
            ownerId,
            input.at,
            `${firm.enterpriseId}:${good}:day-${day}`,
            `Your enterprise ${firm.name} ran out of ${good} (restocking is up to you).`,
            [firm.enterpriseId],
          ),
        );
      }
    }
    const beforeOffers = before.residentCommerce?.offers;
    const afterOffers = after.residentCommerce?.offers;
    if (beforeOffers !== undefined && afterOffers !== undefined && beforeOffers !== afterOffers) {
      for (const offer of Object.values(afterOffers).sort((a, b) =>
        a.id.localeCompare(b.id, 'en'),
      )) {
        if (!offer.active || offer.counter !== true) continue;
        const prev = beforeOffers[offer.id];
        if (prev === undefined || (prev.shelf ?? 0) <= 0 || (offer.shelf ?? 0) > 0) continue;
        if (input.after.residents[offer.sellerId] === undefined) continue;
        const firmBackroom =
          offer.sellerAccount?.kind === 'enterprise'
            ? Math.floor(after.enterprises[offer.sellerAccount.id]?.inventory[offer.commodity] ?? 0)
            : 0;
        out.push(
          detected(
            offer.sellerId,
            input.at,
            `shelf:${offer.id}:day-${day}`,
            firmBackroom >= 1
              ? `Your counter shelf for ${offer.commodity} sold out (${firmBackroom} left in backroom; restocking is up to you).`
              : `Your counter shelf for ${offer.commodity} sold out (restocking is up to you).`,
            [offer.id],
          ),
        );
      }
    }
    return out;
  },
};

/**
 * The stage 1 interrupt sources, fixed per policy version. Track 3 registers `food-out` and
 * `self-condition` when it lands; a later policy version appends a new array rather than changing
 * this one.
 */
/**
 * `enterprise-restock-alert`: wakes the enterprise owner/manager when Circuit A's 6-hour
 * auto-restock cadence hits an actionable exception (shortage, price above cap, cash reserve,
 * port quota exhausted, or regulated price-band clamp). Deduplicated per day/firm/good/reason.
 */
const enterpriseRestockAlertSource: InterruptSource = {
  type: 'firm-stockout',
  urgency: 'next-checkpoint',
  detect: (input: InterruptDetection) => {
    const out = [];
    const seen = new Set<string>();
    for (const event of input.effects.worldEvents ?? []) {
      if ((event as { readonly type: string }).type !== 'EnterpriseAutoRestockAlerted') continue;
      const p = (event as unknown as { readonly payload: EnterpriseAutoRestockAlertedPayload })
        .payload;
      const key = enterpriseRestockAlertKey(p);
      if (seen.has(key)) continue;
      seen.add(key);
      const firm =
        input.after?.world.enterprises[p.enterpriseId] ??
        input.state.world.enterprises[p.enterpriseId];
      if (firm === undefined) continue;
      const ownerId = firm.ownerAgentId;
      if (input.state.residents[ownerId] === undefined) continue;
      out.push(
        detected(
          ownerId,
          input.at,
          `restock:${key}`,
          `企业「${firm.name}」自动补货告警（${p.commodity}）：${PROCUREMENT_SHORT[p.reason]}，缺口 ${p.neededQty}。`,
          [p.enterpriseId, p.commodity],
        ),
      );
    }
    return out;
  },
};

/** `building-finished`: whoever it belongs to hears of it, and so do the people who built it. */
const buildingFinishedSource: InterruptSource = {
  type: 'building-finished',
  urgency: 'next-checkpoint',
  detect: ({ state, after, effects, at }) =>
    (effects.worldEvents ?? []).flatMap((event) => {
      if ((event as { readonly type: string }).type !== 'ConstructionCompleted') return [];
      const { ledger, ownerId, place } = event.payload as unknown as ConstructionCompletedPayload;
      const { parcelId, processId } = ledger;
      const site = w3PropertyStateOf(state.world).construction?.open[processId];
      const firm = state.world.enterprises[site?.enterpriseId ?? ''];
      const crew = firm !== undefined && site !== undefined && isSiteCrew(firm, site);
      const tell = (id: string, text: string) =>
        state.residents[id] === undefined ? [] : [detected(id, at, parcelId, text, [processId])];
      return [
        ...tell(
          ownerId,
          `你的楼完工了：${place.name}。${!crew ? '' : after?.world.enterprises[firm.enterpriseId]?.status === 'closed' ? '工钱结清了，工地班子散了，剩的钱和料都退给你了。' : '工地班子还欠着工钱，还没散：给它加钱，工人就能领。'}`,
        ),
        ...(firm === undefined || firm.ownerAgentId === ownerId
          ? []
          : tell(
              firm.ownerAgentId,
              `「${firm.name}」包的楼盖好了（${parcelId}）：等房主确认，尾款就到账。`,
            )),
        ...(crew ? firm.employeeAgentIds : [])
          .filter((id) => id !== ownerId)
          .flatMap((id) =>
            tell(
              id,
              `${parcelId} 的楼盖好了，「${firm!.name}」的活干完了。别的活见 query_table(topic="jobs")。`,
            ),
          ),
      ];
    }),
};

/** `building-stalled`: a building stands still, or its money will not finish it. */
const buildingStalledSource: InterruptSource = {
  type: 'building-stalled',
  urgency: 'next-checkpoint',
  detect: ({ state, after, effects, at, actorId }) =>
    (effects.worldEvents ?? []).flatMap((event) => {
      if ((event as { readonly type: string }).type !== 'ConstructionStalled') return [];
      const { processId, ...stall } = event.payload as unknown as ConstructionStalledPayload;
      const { world } = after ?? state;
      const site = w3PropertyStateOf(world).construction?.open[processId];
      const builderId = world.enterprises[site?.enterpriseId ?? '']?.ownerAgentId;
      if (site === undefined || builderId === undefined) return [];
      const { enterpriseId, parcelId } = site;
      const text = stallText(stall, { enterpriseId, reach: materialsReach(world, site) }, DAY_MS);
      // Who has just begun it reads this in the answer to their call.
      return state.residents[builderId] === undefined || builderId === actorId
        ? []
        : [
            detected(builderId, at, `${processId}:${stall.at}`, `${parcelId} 的工地：${text}。`, [
              processId,
            ]),
          ];
    }),
};

/** `lease-ended`: a firm is out of the building it rented; its owner hears of it. */
const leaseEndedSource: InterruptSource = {
  type: 'lease-ended',
  urgency: 'next-checkpoint',
  detect: ({ state, effects, at }) =>
    (effects.worldEvents ?? []).flatMap((event) => {
      if ((event as { readonly type: string }).type !== 'EnterprisePlaced') return [];
      const placed = event.payload as unknown as EnterprisePlacedPayload;
      const firm = state.world.enterprises[placed.enterpriseId];
      if (placed.because !== 'lease-ended' || firm === undefined) return [];
      return state.residents[firm.ownerAgentId] === undefined
        ? []
        : [
            detected(
              firm.ownerAgentId,
              at,
              `${firm.enterpriseId}:${placed.at}`,
              `「${firm.name}」租的铺面到期了，店已经搬出来：在集市卖货、在家做工。`,
              [firm.enterpriseId],
            ),
          ];
    }),
};

const INTERRUPT_SOURCES_V1: readonly InterruptSource[] = [
  bodyThresholdSource,
  wageUnpaidSource,
  wageVoidedSource,
  addressedSource,
  dailyReflectionSource,
  foodOutInterruptSource,
  selfConditionInterruptSource,
  governanceVoteDueSource,
  firmStockoutSource,
  enterpriseRestockAlertSource,
  buildingFinishedSource,
  buildingStalledSource,
  leaseEndedSource,
];

/**
 * `in-person`: someone spoke face to face with this resident. Awake recipients are woken at once
 * (`immediate`); a sleeping recipient hears it at the next checkpoint (being asleep is a body fact).
 * Deduplication is per speaker: several statements from one speaker before delivery are one signal.
 * The text is private to the recipient; a nearby look only shows who is speaking with whom.
 */
const inPersonSource = (asleep: boolean): InterruptSource => ({
  type: 'in-person',
  urgency: asleep ? 'next-checkpoint' : 'immediate',
  detect: (input: InterruptDetection) => {
    if (input.policy.nearby === undefined) return [];
    const out = [];
    for (const statement of input.effects.inPersonStatements ?? []) {
      for (const recipientId of statement.recipientIds) {
        if (input.state.residents[recipientId] === undefined) continue;
        if (input.state.world.agents[recipientId] === undefined) continue;
        const sleeping = residentActivityStage(input.state, recipientId).stage === 'sleeping';
        if (sleeping !== asleep) continue;
        out.push(
          detected(
            recipientId,
            statement.at,
            // reply-wake-v1: every line is its own signal, so a conversation's next line can wake
            // the listener again; otherwise one speaker's lines before delivery are one signal.
            input.policy.interrupts?.replyWake === undefined || asleep
              ? `speaker:${statement.speakerId}`
              : `speaker:${statement.speakerId}:${statement.id}`,
            `${statement.speakerId} 对你说：${statement.content}`.slice(0, 1000),
            [statement.id],
          ),
        );
      }
    }
    return out;
  },
});

/**
 * Stage 2 source anchors. Track T1 inserts its `in-person` source here when `resident-nearby-v1` is
 * on; Track T2 inserts its illness/threshold source when `resident-mood-v1` is on. No stage 2
 * policy means neither list is selected, so a town founded without them behaves exactly as V1.
 */
type Stage2InterruptSources = {
  readonly inPerson: readonly InterruptSource[];
  readonly illness: readonly InterruptSource[];
  readonly care: readonly InterruptSource[];
};
const STAGE2_INTERRUPT_SOURCES: Stage2InterruptSources = {
  // [STAGE2-T1-ANCHOR] Track T1 only: the `in-person` source (immediate, dedup by speaker).
  inPerson: [inPersonSource(false), inPersonSource(true)],
  // [STAGE2-T2-ANCHOR] Track T2 only: the illness/threshold source (immediate).
  illness: [illnessSource],
  // [STAGE2-T5-ANCHOR] Track T5: one next-checkpoint source saying a registered family member is
  // ill or in physical distress and may need care; never a diagnosis, a value or private content.
  // Plus `wardCareUrgentSource`: immediate wake for guardians of wards without a mind in gen2.
  care: [householdCareInterruptSource, wardCareUrgentSource],
};

/** What the delivery hook runs: `V1` byte for byte when no stage 2 policy is on. */
export function interruptSourcesFor(policy: OpenAgentPolicy): readonly InterruptSource[] {
  if (policy.nearby === undefined && policy.mood === undefined && policy.household === undefined)
    return INTERRUPT_SOURCES_V1;
  return [
    ...INTERRUPT_SOURCES_V1,
    ...(policy.nearby ? STAGE2_INTERRUPT_SOURCES.inPerson : []),
    ...(policy.mood ? STAGE2_INTERRUPT_SOURCES.illness : []),
    ...(policy.household ? STAGE2_INTERRUPT_SOURCES.care : []),
  ];
}
