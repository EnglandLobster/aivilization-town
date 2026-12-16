/**
 * Generation-2 menus for `gathering-v1` (scheduled public activities / walks / card tables) and
 * the town's own small-stake rule read through the generic `town-rules-v1` entry.
 *
 * - `此地`: residents at a non-residence place open or join an activity, leave early, or settle a
 *   card table they are attending.
 * - `广场`: public upcoming activities across town, with a walk-there handle.
 * - `政务`: the sitting mayor sets the town's `leisure.stakes` rule (allowed, capped or banned).
 *
 * Hourly table venues are not here: they are an ordinary `service-orders-v1` standing offer with
 * per-hour pricing and capacity slots, published from `servicesProviders.ts`.
 */
import {
  PUBLIC_TOWN_RULE_PARAMETER_VERSION,
  publicParameterRevision,
} from '@aivilization/governance';
import {
  gatheringAttendeeIds,
  gatheringJoinRefusal,
  gatheringPlayRefusal,
  type Gathering,
  type LeisureRuleTerms,
} from '@aivilization/society';
import { leisureRulesOf, readLeisureState, visibleGatheringsFor } from '@aivilization/world';
import { holdsOffice } from '../property/context';
import { readTime, timeText, yuanText } from '../units/humanUnits';
import {
  nameOf,
  type Affordance,
  type AffordanceContext,
  type AffordanceProvider,
} from './affordances';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const dayLengthOf = (c: AffordanceContext): number => c.policies.calendar?.dayLengthMs ?? DAY_MS;

const feature = (operation: string, payload: Readonly<Record<string, unknown>>) => ({
  name: 'feature.invoke',
  arguments: { operation, payload: JSON.stringify(payload) },
});

const travelCall = (c: AffordanceContext, to: string, note: string) => {
  const body = c.state.body;
  if (body === undefined) return { name: 'world.move', arguments: { targetLocationId: to } };
  const now = c.state.world.clock.now;
  return {
    name: 'body.plan',
    arguments: {
      note,
      validUntil: Math.min(now + 6 * HOUR_MS, now + body.maxIntentLifetimeMs),
      legs: [{ kind: 'go', to, travel: { mode: 'walk' } }],
      replace: true,
    },
  };
};

const timeOf = (c: AffordanceContext, at: number) => timeText(at, dayLengthOf(c));

function ruleText(rule: LeisureRuleTerms | undefined): string {
  if (rule === undefined) return '镇上没有特别规定';
  if (rule.mode === 'banned') return '现行：禁止带输赢的牌局';
  if (rule.mode === 'capped')
    return `现行：带输赢牌局每人每局最多输 ${yuanText(rule.maxStakeCents)}`;
  return '现行：带输赢牌局不限额';
}

function canJoinGathering(
  c: AffordanceContext,
  gathering: Gathering,
  rules: LeisureRuleTerms | undefined,
): boolean {
  const terms = c.manifest.townDefinition?.gen2?.activities;
  if (terms === undefined) return false;
  if (
    gatheringJoinRefusal(gathering, c.actorId, c.state.world.clock.now, terms, rules) !== undefined
  )
    return false;
  const activity = c.state.world.activityTimeByAgent[c.actorId];
  return activity === undefined || activity.availableAt <= c.state.world.clock.now;
}

export const leisureProvider: AffordanceProvider = {
  id: 'leisure',
  here: (c) => {
    const world = c.state.world;
    const agent = world.agents[c.actorId];
    const placeId = agent?.locationId;
    const now = world.clock.now;
    if (agent === undefined || placeId === undefined || placeId === null) return [];
    const out: Affordance[] = [];
    const leisure = readLeisureState(world);
    const terms = c.manifest.townDefinition?.gen2?.activities;
    const rules = leisureRulesOf(world);
    const location = world.locations[placeId];
    const isPublicPlace = location !== undefined && location.kind !== 'residence';

    // 1. Open an activity here: free social activity at any non-residence place.
    if (terms !== undefined && leisure !== undefined && isPublicPlace) {
      out.push({
        identity: ['activity-open', placeId, 'free'],
        snapshot: [placeId],
        label: `在这里办免费活动（如广场舞、散步；默认 ${Math.round(terms.defaultDurationMs / 60_000)} 分钟，从现在或 when=开始时间起）：text=活动名`,
        asks: ['text'],
        call: ({ text, when }) => {
          const parsed = when === undefined ? now : readTime(when, now, dayLengthOf(c));
          return feature('activity.open', {
            title: text ?? '活动',
            placeId,
            startsAt: parsed !== undefined && parsed > now ? parsed : now,
          });
        },
      });
    }
    if (terms !== undefined && leisure !== undefined && rules?.mode !== 'banned' && isPublicPlace) {
      out.push({
        identity: ['activity-open', placeId, 'game'],
        snapshot: [rules?.mode ?? 'allowed', rules?.maxStakeCents ?? 0],
        label: `在这里组一桌牌局（带小输赢，${ruleText(rules)}）：amount=每人每局输赢（元），text=玩法名（如麻将、打牌）；同桌人各自加入才算`,
        needs: 'amount',
        asks: ['text'],
        call: ({ amountCents, text }) =>
          feature('activity.open', {
            title: text ?? '牌局',
            placeId,
            startsAt: now,
            game: { stakeCents: amountCents },
          }),
      });
    }

    // 2. Gatherings at this place: join, leave, or settle a card table.
    if (terms !== undefined && leisure !== undefined) {
      const gatherings = visibleGatheringsFor(world, c.actorId)
        .filter(
          (gathering) =>
            gathering.placeId === placeId &&
            gathering.status !== 'cancelled' &&
            gathering.endsAt > now,
        )
        .slice(0, 4);
      for (const gathering of gatherings) {
        const attended = gatheringAttendeeIds(gathering).includes(c.actorId);
        const hostName = nameOf(c, gathering.hostId);
        const stake =
          gathering.game === undefined ? '免费' : `每人输赢 ${yuanText(gathering.game.stakeCents)}`;
        if (!attended && canJoinGathering(c, gathering, rules)) {
          out.push({
            identity: ['activity-join', gathering.gatheringId],
            snapshot: [gathering.status, gathering.attendees.length],
            label: `参加活动「${gathering.title}」（${hostName} 办，${timeOf(c, gathering.startsAt)} 到 ${timeOf(c, gathering.endsAt)}，${stake}，已到 ${gatheringAttendeeIds(gathering).length} 人）：去了要待到活动结束`,
            call: () => feature('activity.join', { gatheringId: gathering.gatheringId }),
          });
        }
        if (attended && gathering.status === 'scheduled') {
          out.push({
            identity: ['activity-leave', gathering.gatheringId],
            snapshot: [gathering.status],
            label: `退出活动「${gathering.title}」（提前走，把占用的时间还给你）`,
            call: () => feature('activity.leave', { gatheringId: gathering.gatheringId }),
          });
          if (gathering.game !== undefined) {
            const presentIds = Object.values(world.agents)
              .filter(
                (other) =>
                  other.locationId === placeId &&
                  world.transitByAgent?.[other.agentId] === undefined,
              )
              .map((other) => other.agentId);
            const decision = gatheringPlayRefusal(gathering, c.actorId, now, presentIds, rules);
            if (!('refusal' in decision)) {
              out.push({
                identity: ['activity-play', gathering.gatheringId],
                snapshot: [gathering.status, decision.players.length, gathering.game.stakeCents],
                label: `结算牌局「${gathering.title}」（在场 ${decision.players.length} 人，每人输赢 ${yuanText(gathering.game.stakeCents)}，赢家收其他每人一份；随机加一点熟练度，不模拟出牌）：当场结算，钱不够记欠账`,
                call: () => feature('activity.play', { gatheringId: gathering.gatheringId }),
              });
            }
          }
        }
      }
    }
    return out;
  },

  apps: {
    广场: (c) => {
      const terms = c.manifest.townDefinition?.gen2?.activities;
      if (terms === undefined) return [];
      const world = c.state.world;
      const now = world.clock.now;
      const out: Affordance[] = [];
      const upcoming = visibleGatheringsFor(world, c.actorId)
        .filter(
          (gathering) =>
            gathering.visibility === 'public' &&
            gathering.status === 'scheduled' &&
            gathering.endsAt > now &&
            gathering.startsAt <= now + 24 * HOUR_MS,
        )
        .slice(0, 4);
      for (const gathering of upcoming) {
        const placeName = world.locations[gathering.placeId]?.name ?? gathering.placeId;
        const stake =
          gathering.game === undefined ? '免费' : `每人输赢 ${yuanText(gathering.game.stakeCents)}`;
        const here = world.agents[c.actorId]?.locationId === gathering.placeId;
        out.push({
          identity: ['activity-go', gathering.gatheringId],
          snapshot: [gathering.startsAt, gathering.placeId, gathering.attendees.length],
          label: `活动「${gathering.title}」（${nameOf(c, gathering.hostId)} 办，${placeName}，${timeOf(c, gathering.startsAt)} 到 ${timeOf(c, gathering.endsAt)}，${stake}，已到 ${gatheringAttendeeIds(gathering).length} 人）${here ? '：你已经在这里，看此地菜单加入' : '：走到那里（到了在场菜单可加入）'}`,
          call: () => travelCall(c, gathering.placeId, `去参加${gathering.title}`),
        });
      }
      return out;
    },

    政务: (c) => {
      const world = c.state.world;
      const authority = world.publicGovernance?.authority;
      if (authority === undefined || !holdsOffice(world, c.actorId, ['mayor'])) return [];
      const mayor = authority.offices?.offices.find((office) => office.id === 'mayor');
      if (mayor?.actions.includes('set-town-rule') !== true) return [];
      if (readLeisureState(world) === undefined) return [];
      const rule = leisureRulesOf(world);
      const expectedRevision = publicParameterRevision(
        authority.proposals,
        'set-town-rule',
        authority.offices?.acts,
      );
      const ruleAction = (
        mode: 'allowed' | 'banned' | 'capped',
        maxStakeCents: number,
        text: string,
      ) => ({
        name: 'governance.act',
        arguments: {
          office: 'mayor',
          action: {
            kind: 'set-town-rule',
            expectedRevision,
            terms: {
              version: PUBLIC_TOWN_RULE_PARAMETER_VERSION,
              ruleId: 'leisure.stakes',
              value: { mode, maxStakeCents },
            },
          },
          text,
        },
      });
      const out: Affordance[] = [];
      if (rule?.mode !== 'banned')
        out.push({
          identity: ['leisure-ban'],
          snapshot: [rule?.mode ?? 'allowed', expectedRevision],
          label: `镇长规定禁止带输赢的牌局（禁赌；${ruleText(rule)}）`,
          call: () => ruleAction('banned', 0, '镇长规定禁止带输赢的牌局'),
        });
      if (rule?.mode !== 'capped' || (rule?.maxStakeCents ?? 0) > 0)
        out.push({
          identity: ['leisure-cap'],
          snapshot: [rule?.mode ?? 'allowed', rule?.maxStakeCents ?? 0, expectedRevision],
          label: `镇长限制牌局每人每局最多输：amount=上限（元；${ruleText(rule)}）`,
          needs: 'amount',
          call: ({ amountCents }) =>
            ruleAction(
              'capped',
              amountCents,
              `镇长规定牌局每人每局最多输 ${yuanText(amountCents)}`,
            ),
        });
      if (rule?.mode !== 'allowed')
        out.push({
          identity: ['leisure-allow'],
          snapshot: [rule?.mode ?? 'allowed', expectedRevision],
          label: `镇长放开牌局（不限额；${ruleText(rule)}）`,
          call: () => ruleAction('allowed', 0, '镇长放开牌局'),
        });
      return out;
    },
  },
};
