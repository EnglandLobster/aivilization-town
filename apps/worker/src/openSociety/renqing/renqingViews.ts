/**
 * Read models for life-event activities (`activity-v1`) and the generic ledger (`ledger-v2`):
 * which occasions a resident may mark with a banquet now, pending invitations, the mutual favour
 * view derived from real gift transfers in the generic ledger, and objective connections ("门路")
 * visible in the brief. Nothing here decides a guest, a gift or a price, and nothing here ranks or
 * scores a resident.
 */
import { yuanForDisplay } from '@aivilization/economy';
import {
  formatTownClock,
  residentAgeDays,
  type Activity,
  type ActivityInvitation,
  type ActivityOccasion,
  type ActivityState,
} from '@aivilization/society';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { ledgerMoneyEntriesByPurpose } from '../ledger/ledger';
import { residentIdentity } from '../residentIdentity';

const DAY_MS = 86_400_000;
const YEAR_DAYS = 365;

export const BANQUET_KIND_LABELS: Readonly<Record<string, string>> = {
  wedding: '结婚',
  'full-month': '满月',
  school: '升学',
  move: '乔迁',
  birthday: '做寿',
  funeral: '丧事',
};
export const BANQUET_KINDS = [
  'wedding',
  'full-month',
  'school',
  'move',
  'birthday',
  'funeral',
] as const;
export type BanquetKind = (typeof BANQUET_KINDS)[number];
export const isBanquetKind = (kind: string): kind is BanquetKind =>
  (BANQUET_KINDS as readonly string[]).includes(kind);
export const activityKindLabel = (kind: string): string => BANQUET_KIND_LABELS[kind] ?? kind;

const OCCASION_WINDOW: Readonly<Record<string, number | undefined>> = {
  wedding: undefined,
  'full-month': 60 * DAY_MS,
  school: 30 * DAY_MS,
  move: 60 * DAY_MS,
  birthday: 14 * DAY_MS,
  funeral: 14 * DAY_MS,
};

export const renqingEnabled = (manifest: {
  readonly townDefinition?: OpenSocietyManifest['townDefinition'];
  readonly enabledG2Features?: readonly string[];
}): boolean =>
  manifest.townDefinition?.gen2?.renqing !== undefined &&
  (manifest.enabledG2Features ?? []).includes('renqing-customs-v1');

export const renqingDayLength = (manifest: OpenSocietyManifest): number =>
  manifest.rhythm?.dayLengthMs ?? DAY_MS;

export function renqingDisplayName(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  id: string,
): string {
  return residentIdentity(state, manifest, id)?.displayName ?? id;
}

function householdAdults(state: OpenSocietyState, residentId: string): string[] {
  const households = state.households;
  if (households === undefined) return [];
  const ids = new Set<string>();
  for (const p of Object.values(households.partnerships))
    if (p.status === 'active' && p.memberIds.includes(residentId))
      for (const id of p.memberIds) ids.add(id);
  for (const k of Object.values(households.kin))
    if (k.status === 'active' && k.memberIds.includes(residentId))
      for (const id of k.memberIds) ids.add(id);
  return [...ids]
    .filter((id) => id !== residentId && state.world.agents[id] !== undefined)
    .sort((a, b) => a.localeCompare(b, 'en'));
}

/** All occasions this resident may host now (stored life events plus derived weddings/birthdays). */
export function eligibleOccasions(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  now: number,
): readonly ActivityOccasion[] {
  const activity = state.activity;
  if (activity === undefined) return [];
  const dayLength = renqingDayLength(manifest);
  const usedOccasions = new Set(Object.values(activity.activities).map((item) => item.occasionId));
  const out = new Map<string, ActivityOccasion>();
  const add = (occasion: ActivityOccasion) => {
    if (!occasion.hostIds.includes(actorId)) return;
    if (usedOccasions.has(occasion.id)) return;
    const window = OCCASION_WINDOW[occasion.kind];
    if (now < occasion.at) return;
    if (window !== undefined && now - occasion.at > window) return;
    out.set(occasion.id, occasion);
  };
  for (const occasion of Object.values(activity.occasions)) add(occasion);
  for (const partnership of Object.values(state.households?.partnerships ?? {})) {
    if (partnership.status !== 'active' || partnership.since <= 0) continue;
    add({
      id: `wedding:${partnership.id}`,
      kind: 'wedding',
      hostIds: partnership.memberIds,
      sourceRef: partnership.id,
      at: partnership.since,
      label: '结婚',
    });
  }
  const ledger = state.lifeCourse;
  if (ledger !== undefined) {
    for (const residentId of Object.keys(ledger.residents).sort((a, b) =>
      a.localeCompare(b, 'en'),
    )) {
      if (state.world.agents[residentId] === undefined) continue;
      const ageDays = residentAgeDays(ledger, residentId, now);
      const year = Math.floor(ageDays / YEAR_DAYS);
      if (year < 60 || year % 10 !== 0) continue;
      const sinceBirthdayDays = ageDays - year * YEAR_DAYS;
      if (sinceBirthdayDays > 14) continue;
      const hostIds = [residentId, ...householdAdults(state, residentId)];
      add({
        id: `birthday:${residentId}:${year}`,
        kind: 'birthday',
        hostIds,
        sourceRef: `${residentId}:${year}`,
        at: Math.max(0, now - Math.round(sinceBirthdayDays * dayLength)),
        label: `${renqingDisplayName(state, manifest, residentId)}${year}大寿`,
      });
    }
  }
  return [...out.values()].sort(
    (a, b) => a.at - b.at || a.kind.localeCompare(b.kind, 'en') || a.id.localeCompare(b.id, 'en'),
  );
}

export function pendingInvitationsFor(
  state: OpenSocietyState,
  actorId: string,
): readonly ActivityInvitation[] {
  const activity = state.activity;
  if (activity === undefined) return [];
  return Object.values(activity.invitations)
    .filter((invitation) => {
      if (invitation.guestId !== actorId || invitation.status !== 'pending') return false;
      const item = activity.activities[invitation.activityId];
      return item !== undefined && item.status === 'planned';
    })
    .sort((a, b) => a.invitedAt - b.invitedAt || a.id.localeCompare(b.id, 'en'));
}

export function activityById(state: OpenSocietyState, activityId: string): Activity | undefined {
  return state.activity?.activities[activityId];
}

/** The brief's pending lines for pending invitations (handles added by withAnswerHandles). */
export function renqingPendingLines(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
): readonly string[] {
  const activity = state.activity;
  if (activity === undefined) return [];
  const day = renqingDayLength(manifest);
  const lines: string[] = [];
  for (const invitation of pendingInvitationsFor(state, actorId)) {
    const item = activity.activities[invitation.activityId];
    if (item === undefined) continue;
    const host = renqingDisplayName(state, manifest, invitation.hostId);
    const when = formatTownClock(item.startAt, day).label;
    const note =
      invitation.note === undefined || invitation.note.trim() === ''
        ? ''
        : `；附言：${invitation.note.trim().slice(0, 60)}`;
    lines.push(
      `[${invitation.id}] ${host}家${activityKindLabel(item.kind)}，${when}开席，请你赴宴${note}（去不去、随多少礼由你定；答应用 respond 或菜单句柄，随礼可看此地菜单随礼行）`,
    );
  }
  return lines;
}

/** Pending invitations for which the guest has not yet given a gift in the generic ledger. */
export function pendingGiftInvitationFor(
  state: OpenSocietyState,
  actorId: string,
): readonly ActivityInvitation[] {
  const activity = state.activity;
  if (activity === undefined) return [];
  const given = new Set<string>();
  for (const entry of ledgerMoneyEntriesByPurpose(state.ledger, 'gift')) {
    if (entry.ref === undefined) continue;
    const debit = entry.entries.find((side) => side.amount < 0);
    if (debit?.accountId === `agent:${actorId}`) given.add(entry.ref);
  }
  return Object.values(activity.invitations)
    .filter((invitation) => {
      if (invitation.guestId !== actorId) return false;
      const item = activity.activities[invitation.activityId];
      if (item === undefined || item.status !== 'planned') return false;
      return !given.has(item.id);
    })
    .sort((a, b) => a.invitedAt - b.invitedAt || a.id.localeCompare(b.id, 'en'));
}

/** One gift transfer read from the generic ledger (purpose `gift`, between two residents). */
export type GiftTransfer = {
  readonly id: string;
  readonly at: number;
  readonly fromId: string;
  readonly toId: string;
  readonly amountCents: number;
  readonly note?: string;
  readonly ref?: string;
};

export function giftTransfers(state: OpenSocietyState): readonly GiftTransfer[] {
  const ledger = state.ledger;
  if (ledger === undefined) return [];
  const out: GiftTransfer[] = [];
  for (const entry of ledgerMoneyEntriesByPurpose(ledger, 'gift')) {
    if (entry.entries.length !== 2) continue;
    const debit = entry.entries.find((side) => side.amount < 0);
    const credit = entry.entries.find((side) => side.amount > 0);
    if (
      debit === undefined ||
      credit === undefined ||
      debit.sector !== 'agent' ||
      credit.sector !== 'agent' ||
      !debit.accountId.startsWith('agent:') ||
      !credit.accountId.startsWith('agent:')
    )
      continue;
    const fromId = debit.accountId.slice('agent:'.length);
    const toId = credit.accountId.slice('agent:'.length);
    if (fromId === toId) continue;
    out.push({
      id: entry.id,
      at: entry.at,
      fromId,
      toId,
      amountCents: credit.amount,
      ...(entry.note === undefined ? {} : { note: entry.note }),
      ...(entry.ref === undefined ? {} : { ref: entry.ref }),
    });
  }
  return out;
}

export type DerivedFavor = {
  readonly id: string;
  readonly giverId: string;
  readonly debtorId: string;
  readonly amountCents: number;
  readonly returnedCents: number;
  readonly originAt: number;
  readonly originActivityId?: string;
  readonly originKind?: string;
};

export function favorOutstanding(favor: DerivedFavor): number {
  return Math.max(0, favor.amountCents - favor.returnedCents);
}

const favorsCache = new WeakMap<
  object,
  { readonly activity: ActivityState | undefined; readonly favors: readonly DerivedFavor[] }
>();

/** The mutual favour view folded from real gift transfers in the generic ledger. */
export function renqingFavors(state: OpenSocietyState): readonly DerivedFavor[] {
  const ledger = state.ledger;
  if (ledger === undefined) return [];
  const activity = state.activity;
  const cached = favorsCache.get(ledger);
  if (cached !== undefined && cached.activity === activity) return cached.favors;
  const favors = new Map<string, DerivedFavor>();
  // Favours still owed by each (debtor, giver) pair in originating order; a later gift in the
  // reverse direction returns them oldest first without scanning every favour on every gift.
  const pairFavors = new Map<string, DerivedFavor[]>();
  for (const gift of giftTransfers(state)) {
    const owing = pairFavors.get(`${gift.fromId}\0${gift.toId}`);
    let remaining = gift.amountCents;
    if (owing !== undefined) {
      for (let index = 0; index < owing.length && remaining > 0; index++) {
        const favor = owing[index]!;
        const outstanding = favorOutstanding(favor);
        if (outstanding <= 0) continue;
        const applied = Math.min(outstanding, remaining);
        if (applied <= 0) continue;
        const updated = { ...favor, returnedCents: favor.returnedCents + applied };
        favors.set(favor.id, updated);
        owing[index] = updated;
        remaining -= applied;
      }
    }
    if (remaining > 0) {
      const originActivity = gift.ref === undefined ? undefined : activity?.activities[gift.ref];
      const id = `F:${gift.id}`;
      const favor: DerivedFavor = {
        id,
        giverId: gift.fromId,
        debtorId: gift.toId,
        amountCents: remaining,
        returnedCents: 0,
        originAt: gift.at,
        ...(gift.ref === undefined ? {} : { originActivityId: gift.ref }),
        ...(originActivity === undefined ? {} : { originKind: originActivity.kind }),
      };
      favors.set(id, favor);
      const key = `${favor.debtorId}\0${favor.giverId}`;
      const existing = pairFavors.get(key);
      if (existing === undefined) pairFavors.set(key, [favor]);
      else existing.push(favor);
    }
  }
  const result = [...favors.values()].sort(
    (a, b) => a.originAt - b.originAt || a.id.localeCompare(b.id, 'en'),
  );
  favorsCache.set(ledger, { activity, favors: result });
  return result;
}

export function openFavorsOwedBy(
  state: OpenSocietyState,
  residentId: string,
): readonly DerivedFavor[] {
  return renqingFavors(state).filter(
    (favor) => favor.debtorId === residentId && favorOutstanding(favor) > 0,
  );
}

export function openFavorsOwedTo(
  state: OpenSocietyState,
  residentId: string,
): readonly DerivedFavor[] {
  return renqingFavors(state).filter(
    (favor) => favor.giverId === residentId && favorOutstanding(favor) > 0,
  );
}

export type RenqingConnection = {
  readonly id: string;
  readonly name: string;
  readonly relation: '亲戚' | '伴侣' | '人情往来';
  readonly roles: readonly string[];
};

export function renqingConnections(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
): readonly RenqingConnection[] {
  const relations = new Map<string, RenqingConnection['relation']>();
  const add = (id: string, relation: RenqingConnection['relation']) => {
    if (id === actorId || state.world.agents[id] === undefined) return;
    const previous = relations.get(id);
    if (previous === undefined || previous === '人情往来') relations.set(id, relation);
  };
  for (const p of Object.values(state.households?.partnerships ?? {}))
    if (p.status === 'active' && p.memberIds.includes(actorId))
      for (const id of p.memberIds) if (id !== actorId) add(id, '伴侣');
  for (const k of Object.values(state.households?.kin ?? {}))
    if (k.status === 'active' && k.memberIds.includes(actorId))
      for (const id of k.memberIds) if (id !== actorId) add(id, '亲戚');
  for (const favor of renqingFavors(state)) {
    if (favor.giverId === actorId) add(favor.debtorId, '人情往来');
    if (favor.debtorId === actorId) add(favor.giverId, '人情往来');
  }
  const offices = state.world.publicGovernance?.authority.offices;
  const officeTitles = new Map<string, string>();
  if (offices !== undefined) {
    for (const seat of Object.values(offices.seats)) {
      const holder = seat.holder?.residentId;
      if (holder === undefined) continue;
      const title =
        offices.offices.find((entry) => entry.id === seat.officeId)?.title ?? seat.officeId;
      officeTitles.set(holder, title);
    }
  }
  const out: RenqingConnection[] = [];
  for (const [id, relation] of relations) {
    const roles: string[] = [];
    const office = officeTitles.get(id);
    if (office !== undefined) roles.push(`在镇上当${office}`);
    const firms = Object.values(state.world.enterprises)
      .filter((firm) => firm.status === 'active' && firm.ownerAgentId === id)
      .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
    if (firms.length > 0) roles.push(`开着${firms.map((firm) => firm.name).join('、')}`);
    if (roles.length === 0) continue;
    out.push({
      id,
      name: renqingDisplayName(state, manifest, id),
      relation,
      roles,
    });
  }
  return out.sort(
    (a, b) => a.relation.localeCompare(b.relation, 'zh') || a.id.localeCompare(b.id, 'en'),
  );
}

export type RenqingStakeLine = {
  readonly relation: 'renqing' | 'connection';
  readonly at?: number;
  readonly text: string;
};

const yuan = (cents: number) => `${yuanForDisplay(cents).toLocaleString('en-US')} 元`;

function favorCounterparty(favor: DerivedFavor, actorId: string): string {
  return favor.giverId === actorId ? favor.debtorId : favor.giverId;
}

export function renqingStakeLines(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
): readonly RenqingStakeLine[] {
  const activity = state.activity;
  if (activity === undefined) return [];
  const now = state.world.clock.now;
  const day = renqingDayLength(manifest);
  const name = (id: string) => renqingDisplayName(state, manifest, id);
  const when = (at: number) => formatTownClock(at, day).label;
  const lines: RenqingStakeLine[] = [];
  const favors = renqingFavors(state);
  const favorsByPair = new Map<string, DerivedFavor[]>();
  for (const favor of favors) {
    const other = favorCounterparty(favor, actorId);
    if (other === actorId) continue;
    const list = favorsByPair.get(other) ?? [];
    list.push(favor);
    favorsByPair.set(other, list);
  }
  const invitationByActivity = new Map(
    Object.values(activity.invitations)
      .filter((invitation) => invitation.guestId === actorId)
      .map((invitation) => [invitation.activityId, invitation]),
  );
  const upcoming = Object.values(activity.activities)
    .filter((item) => {
      if (item.status !== 'planned' || item.startAt < now) return false;
      if (item.startAt - now > 30 * day) return false;
      if (item.hostId === actorId) return false;
      if (invitationByActivity.has(item.id)) return true;
      const pair = favorsByPair.get(item.hostId);
      return pair !== undefined && pair.length > 0;
    })
    .sort((a, b) => a.startAt - b.startAt || a.id.localeCompare(b.id, 'en'))
    .slice(0, 2);
  for (const item of upcoming) {
    const host = name(item.hostId);
    const prior = (favorsByPair.get(item.hostId) ?? []).sort(
      (a, b) => b.originAt - a.originAt || a.id.localeCompare(b.id, 'en'),
    )[0];
    const priorText =
      prior === undefined
        ? ''
        : prior.debtorId === actorId
          ? `，你上次收过${prior.giverId === item.hostId ? '他/她' : name(prior.giverId)} ${yuan(prior.amountCents)}`
          : `，你上次给过他/她 ${yuan(prior.amountCents)}`;
    const invited = invitationByActivity.has(item.id);
    lines.push({
      relation: 'renqing',
      at: item.startAt,
      text: `人情：${host}家${when(item.startAt)}办${activityKindLabel(item.kind)}${invited ? '，请了你' : ''}${priorText}（去不去、随多少、还不还都由你定）`,
    });
  }
  const owedByMe = favors.filter(
    (favor) => favor.debtorId === actorId && favorOutstanding(favor) > 0,
  );
  const owedToMe = favors.filter(
    (favor) => favor.giverId === actorId && favorOutstanding(favor) > 0,
  );
  const favorLine = (favor: DerivedFavor, debtSide: 'mine' | 'theirs') => {
    const other = favorCounterparty(favor, actorId);
    const outstanding = favorOutstanding(favor);
    const returned = favor.returnedCents > 0 ? `，已还 ${yuan(favor.returnedCents)}` : '';
    const kindText = favor.originKind === undefined ? '' : activityKindLabel(favor.originKind);
    const origin = `${when(favor.originAt)}${kindText === '' ? '' : ` ${kindText}`}`;
    return debtSide === 'mine'
      ? `人情：你欠 ${name(other)}（${other}）一份人情：${origin} 对方给你随过 ${yuan(favor.amountCents)}${returned}，还差 ${yuan(outstanding)}（对方记着；还不还、还多少由你定）`
      : `人情：${name(other)}（${other}）欠你一份人情：${origin} 你给对方随过 ${yuan(favor.amountCents)}${returned}，还差 ${yuan(outstanding)}（对方还没还清）`;
  };
  for (const favor of owedByMe.slice(0, 3))
    lines.push({ relation: 'renqing', at: favor.originAt, text: favorLine(favor, 'mine') });
  for (const favor of owedToMe.slice(0, 2))
    lines.push({ relation: 'renqing', at: favor.originAt, text: favorLine(favor, 'theirs') });
  for (const connection of renqingConnections(state, manifest, actorId).slice(0, 2))
    lines.push({
      relation: 'connection',
      text: `门路：你的${connection.relation} ${connection.name}（${connection.id}）${connection.roles.join('、')}——找不找、怎么谢由你定`,
    });
  return lines.slice(0, 7);
}

/** Read-only export of one banquet activity for the fishbowl/observer. */
export function banquetExportLine(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  activity: Activity,
):
  | {
      readonly ceremonyId: string;
      readonly hostId: string;
      readonly hostName: string;
      readonly kind: BanquetKind;
      readonly kindLabel: string;
      readonly at: number;
      readonly status: 'planned' | 'held';
      readonly invited: number;
      readonly attending: number;
    }
  | undefined {
  if (!isBanquetKind(activity.kind)) return undefined;
  const invitations = Object.values(state.activity?.invitations ?? {}).filter(
    (invitation) => invitation.activityId === activity.id,
  );
  return {
    ceremonyId: activity.id,
    hostId: activity.hostId,
    hostName: renqingDisplayName(state, manifest, activity.hostId),
    kind: activity.kind,
    kindLabel: activityKindLabel(activity.kind),
    at: activity.startAt,
    status: activity.status === 'held' ? 'held' : 'planned',
    invited: invitations.length,
    attending: invitations.filter((invitation) => invitation.status === 'attending').length,
  };
}
