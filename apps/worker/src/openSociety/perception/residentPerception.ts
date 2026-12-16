import type { TownWeatherKind } from '@aivilization/world';
import { residentActivityStage } from '../body/activityStage';
import { appointmentsContext } from '../appointments/appointmentContext';
import { householdContext } from '../household/householdContext';
import { moodSelfContext } from '../mood/moodTypes';
import { countersAt, nearbyContext, publicPostsAt } from '../nearby/nearbyIndex';
import { visiblyHungry } from '../household/wardCare';
import { residentIdentity } from '../residentIdentity';
import { stakesFor, stakesLines } from '../gen2/stakes';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import type { ResidentPerception, PerceptionAttentionItem } from './perceptionTypes';

export type { ResidentPerception, PerceptionAttentionItem } from './perceptionTypes';

const MAX_ATTENTION_ITEMS = 12;
const MAX_STAKES_LINES = 8;
const MAX_UNREAD = 6;
const MAX_APPOINTMENTS = 5;
const MAX_HERE_PEOPLE = 12;
const MAX_HERE_ITEMS = 3;
const PREVIEW_CHARS = 120;

const WEATHER_LABEL: Readonly<Record<TownWeatherKind, string>> = {
  sunny: '晴',
  cloudy: '多云',
  windy: '有风',
  rainy: '下雨',
  stormy: '暴风雨',
  snowy: '下雪，天冷',
  foggy: '有雾',
};

const STAGE_LABEL: Readonly<Record<string, string>> = {
  idle: '空闲',
  leaving: '正要出门',
  walking: '走路',
  riding: '乘车',
  'waiting-transit': '等车',
  arrived: '刚到',
  working: '工作',
  studying: '学习',
  producing: '做工',
  fetching: '取货',
  trading: '买卖',
  delivering: '送货',
  eating: '吃饭',
  sleeping: '睡觉',
};

const STAGE_OF = (stage: string): string => STAGE_LABEL[stage] ?? stage;

/**
 * Ranking of the natural perception items. This only orders and bounds what the resident sees;
 * it never chooses a goal or recommends an action. Life-or-death facts stay first (critical),
 * then what changed here and now, own/family/business stakes, messages from others, appointments
 * and current concerns, and finally one's own ordinary state and the weather.
 */
const ATTENTION_RANK: Readonly<Record<PerceptionAttentionItem['kind'], number>> = {
  body: 5,
  weather: 6,
  here: 1,
  message: 3,
  appointment: 4,
  family: 2,
  business: 2,
  other: 4,
};

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** A public view of who is at the same place, used only when the nearby slice is off. */
function peopleHere(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
): {
  readonly people: readonly {
    readonly id: string;
    readonly name: string;
    readonly activityStage?: string;
    readonly hungry?: true;
  }[];
  readonly totalPeople: number;
} {
  const agent = state.world.agents[actorId];
  if (agent?.locationId === null || state.world.transitByAgent?.[actorId] !== undefined)
    return { people: [], totalPeople: 0 };
  const here = Object.values(state.world.agents)
    .filter(
      (other) =>
        other.agentId !== actorId &&
        other.locationId !== null &&
        other.locationId === agent?.locationId &&
        state.world.transitByAgent?.[other.agentId] === undefined,
    )
    .sort((a, b) => a.agentId.localeCompare(b.agentId, 'en'))
    .map((other) => ({
      id: other.agentId,
      name: residentIdentity(state, manifest, other.agentId)?.displayName ?? other.agentId,
      activityStage: residentActivityStage(state, other.agentId).stage,
      ...(visiblyHungry(state, other.agentId) ? { hungry: true as const } : {}),
    }));
  return { people: here.slice(0, MAX_HERE_PEOPLE), totalPeople: here.length };
}

/**
 * `resident-perception-v1`: the bounded, natural perception projection a resident sees on waking
 * before any deliberate inquiry. Every field is either the resident's own fact or something
 * visible in public at this place: own body and mood, town weather, who and what is here, own
 * unread messages, own appointments, own household membership, and the resident's own stakes
 * ledger. It never reads another resident's inventory, private thoughts, relationships, accounts
 * or enterprise stock, and it never chooses a goal or writes advice.
 *
 * The attention list only orders and bounds those same facts (own emergency, nearby changes,
 * own/family/business stakes, messages, appointments, own ordinary state). Which item matters
 * stays the resident's decision.
 */
export function residentPerceptionContext(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
): ResidentPerception | undefined {
  const agent = state.world.agents[actorId];
  const resident = state.residents[actorId];
  if (agent === undefined || resident === undefined) return undefined;
  const nameOf = (id: string) => residentIdentity(state, manifest, id)?.displayName ?? id;
  const dayLengthMs = manifest.rhythm?.dayLengthMs ?? 86_400_000;
  const attentionDrafts: { readonly item: PerceptionAttentionItem; readonly order: number }[] = [];
  let attentionOrder = 0;
  const push = (kind: PerceptionAttentionItem['kind'], text: string, critical = false) => {
    if (text.trim() === '') return;
    attentionDrafts.push({
      item: { kind, text, ...(critical ? { critical: true as const } : {}) },
      order: attentionOrder++,
    });
  };

  // Own body and mood only.
  const stage = residentActivityStage(state, actorId);
  const mood = moodSelfContext(state, actorId);
  const body = {
    satiety: agent.physiology.satiety,
    energy: agent.physiology.energy,
    health: agent.physiology.health,
    ill: mood?.ill ?? false,
    activityStage: stage.stage,
    ...(stage.detail === undefined ? {} : { detail: stage.detail }),
    ...(mood === undefined ? {} : { mood: mood.mood.mood, stress: mood.mood.stress }),
    ...(mood?.illness === undefined ? {} : { illness: mood.illness.id }),
  };
  const bodyCritical = body.satiety <= 20 || body.health <= 40 || body.ill;
  const bodyParts = [
    `饱腹 ${Math.round(body.satiety)}`,
    `精力 ${Math.round(body.energy)}`,
    `健康 ${Math.round(body.health)}`,
  ];
  if (body.mood !== undefined && body.stress !== undefined)
    bodyParts.push(`心情 ${Math.round(body.mood)}、压力 ${Math.round(body.stress)}`);
  if (body.ill) bodyParts.push('生病了');
  push(
    'body',
    `身体：${bodyParts.join('，')}；此刻在${STAGE_OF(stage.stage)}${
      stage.detail === undefined ? '' : `（${stage.detail}）`
    }`,
    bodyCritical,
  );

  // Weather is simulation-wide and visible to everyone.
  const weatherState = state.world.weather;
  const weather =
    weatherState === undefined
      ? undefined
      : {
          kind: weatherState.current,
          label: WEATHER_LABEL[weatherState.current],
          since: weatherState.since,
        };
  if (weather !== undefined) push('weather', `天气：${weather.label}`);

  // Place, people, public counters and public posts here.
  const nearbyView = nearbyContext(state, actorId);
  const locationId =
    nearbyView?.locationId ??
    (state.world.transitByAgent?.[actorId] === undefined
      ? (agent.locationId ?? undefined)
      : undefined);
  const placeName =
    locationId === undefined ? undefined : (state.world.locations[locationId]?.name ?? locationId);
  const fallbackHere = nearbyView === undefined ? peopleHere(state, manifest, actorId) : undefined;
  const herePeople: ResidentPerception['here']['people'] =
    nearbyView !== undefined
      ? nearbyView.people.map((person) => ({
          id: person.residentId,
          name: nameOf(person.residentId),
          ...(person.activityStage === undefined ? {} : { activityStage: person.activityStage }),
          ...(person.speakingWith === undefined || person.speakingWith.length === 0
            ? {}
            : { speakingWith: person.speakingWith.map(nameOf) }),
          ...(visiblyHungry(state, person.residentId) ? { hungry: true as const } : {}),
        }))
      : (fallbackHere?.people ?? []);
  const fallbackCounters =
    nearbyView === undefined && locationId !== undefined ? countersAt(state, locationId) : [];
  const fallbackPosts =
    nearbyView === undefined && locationId !== undefined ? publicPostsAt(state, locationId) : [];
  const counters = (nearbyView?.counters ?? fallbackCounters.slice(0, MAX_HERE_ITEMS)).map(
    (item) => item.summary,
  );
  const publicPosts = (nearbyView?.publicPosts ?? fallbackPosts.slice(0, MAX_HERE_ITEMS)).map(
    (item) => item.summary,
  );
  const here = {
    ...(locationId === undefined || placeName === undefined
      ? {}
      : { place: { id: locationId, name: placeName } }),
    people: herePeople,
    totalPeople: nearbyView?.totalPeople ?? fallbackHere?.totalPeople ?? 0,
    counters,
    totalCounters: nearbyView?.totalCounters ?? fallbackCounters.length,
    publicPosts,
    totalPublicPosts: nearbyView?.totalPublicPosts ?? fallbackPosts.length,
  };
  if (locationId !== undefined && placeName !== undefined) {
    if (herePeople.length === 0) push('here', `所在：${placeName}（此刻身边没有别人）`);
    else
      push(
        'here',
        `所在：${placeName}；身边 ${here.totalPeople} 人：${herePeople
          .map((person) => {
            const tags = [
              ...(person.activityStage === undefined || person.activityStage === 'idle'
                ? []
                : [STAGE_OF(person.activityStage)]),
              ...(person.hungry ? ['饿得直哭'] : []),
              ...(person.speakingWith === undefined || person.speakingWith.length === 0
                ? []
                : [`正和${person.speakingWith.join('、')}说话`]),
            ];
            return `${person.name}${tags.length === 0 ? '' : `[${tags.join('，')}]`}`;
          })
          .join('、')}`,
      );
  }
  for (const counter of here.counters) push('here', `这里的柜台：${counter}`);
  for (const post of here.publicPosts) push('here', `这里贴着：${clip(post, 180)}`);

  // Own unread messages only.
  const unread = resident.unreadMessageIds
    .map((id) => state.information.messages[id])
    .filter((message): message is NonNullable<typeof message> => message !== undefined);
  const unreadItems = unread.slice(0, MAX_UNREAD).map((message) => ({
    id: message.id,
    senderId: message.senderId,
    senderName: nameOf(message.senderId),
    sentAt: message.sentAt,
    preview: clip(message.content.replace(/\s*\n+\s*/gu, ' / '), PREVIEW_CHARS),
  }));
  for (const message of unreadItems)
    push('message', `未读私信（${message.senderName}）：「${message.preview}」`);

  // Own appointments only.
  const appointments = appointmentsContext(state, manifest, actorId, dayLengthMs);
  const appointmentItems = appointments.items.slice(0, MAX_APPOINTMENTS).map((item) => ({
    id: item.id,
    kind: item.kind,
    startAt: item.startAt,
    start: item.start,
    placeId: item.placeId,
    placeName: placeNameOf(state, item.placeId),
    organizer: item.organizer,
    ...(item.note === undefined ? {} : { note: clip(item.note, 80) }),
    ...(item.yourReply === undefined ? {} : { yourReply: item.yourReply }),
  }));
  for (const item of appointmentItems)
    push(
      'appointment',
      `约定：${item.kind}，${item.start} 在 ${item.placeName}（组织者 ${item.organizer}${
        item.yourReply === undefined ? '' : `，你的答复 ${item.yourReply}`
      }）${item.note === undefined ? '' : `：${item.note}`}`,
    );

  // Own household membership only (never terms, never another household).
  const householdView =
    state.household === undefined ? undefined : householdContext(state, actorId);
  const household =
    householdView === undefined
      ? undefined
      : {
          partners: householdView.partners.map((partner) => ({
            id: partner.id,
            name: nameOf(partner.id),
          })),
          kin: householdView.kin.map((group) => ({
            id: group.id,
            members: group.members.map((id) => ({ id, name: nameOf(id) })),
          })),
          pendingProposals: householdView.pendingProposals,
          activeAgreements: householdView.activeAgreements,
        };
  if (household !== undefined) {
    const parts = [
      ...(household.partners.length === 0
        ? []
        : [`伴侣 ${household.partners.map((partner) => partner.name).join('、')}`]),
      ...(household.kin.length === 0
        ? []
        : [
            `亲属 ${household.kin
              .flatMap((group) => group.members.map((member) => member.name))
              .join('、')}`,
          ]),
      ...(household.pendingProposals > 0
        ? [`有 ${household.pendingProposals} 份待你回应的提议`]
        : []),
    ];
    if (parts.length > 0) push('family', `家里：${parts.join('；')}`);
  }

  // Own stakes ledger (debts, agreements, children, own firm stockouts, disputes, income).
  const ledger = stakesFor(state, manifest, actorId);
  const allLedgerLines =
    ledger === undefined ? [] : stakesLines(ledger, dayLengthMs, Number.MAX_SAFE_INTEGER);
  const ledgerLines = allLedgerLines.slice(0, MAX_STAKES_LINES);
  for (const line of ledgerLines) {
    const critical = line.includes('饿得直哭');
    const kind = line.startsWith('家：')
      ? 'family'
      : line.startsWith('账：') ||
          line.startsWith('约：') ||
          line.startsWith('争：') ||
          line.startsWith('旧账') ||
          line.startsWith('收入')
        ? 'business'
        : 'other';
    push(kind, line, critical);
  }
  const stakes = {
    lines: ledgerLines,
    total: allLedgerLines.length,
  };

  const ordered = [...attentionDrafts].sort((left, right) => {
    const leftCritical = left.item.critical === true ? 0 : 1;
    const rightCritical = right.item.critical === true ? 0 : 1;
    if (leftCritical !== rightCritical) return leftCritical - rightCritical;
    const rank = ATTENTION_RANK[left.item.kind] - ATTENTION_RANK[right.item.kind];
    return rank !== 0 ? rank : left.order - right.order;
  });
  const bounded = ordered.slice(0, MAX_ATTENTION_ITEMS).map((entry) => entry.item);
  return {
    version: 'resident-perception-v1',
    body,
    ...(weather === undefined ? {} : { weather }),
    here,
    unread: { items: unreadItems, total: unread.length },
    appointments: { items: appointmentItems, total: appointments.items.length },
    ...(household === undefined ? {} : { household }),
    stakes,
    attention: { items: bounded, total: ordered.length },
  };
}

function placeNameOf(state: OpenSocietyState, placeId: string): string {
  return state.world.locations[placeId]?.name ?? placeId;
}
