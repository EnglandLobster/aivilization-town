import { agreementParties, isBetweenSeveral, othersIn, unsignedIn } from '@aivilization/agreements';
import { yuanForDisplay } from '@aivilization/economy';
import { formatTownClock } from '@aivilization/society';
import {
  parseEnterprisePartyId,
  STAKES_VERSION,
  utilityNetworkLedgerOf,
  firmAt,
  publicPostVacancies,
} from '@aivilization/world';
import { countyV3FamilyOpeningOfDefinition } from '../countyG2Founding';
import { PUBLIC_CREDITOR } from '../housing/publicRent';
import { habitText } from '../agreements/agreementViews';
import { residentIdentity } from '../residentIdentity';
import { ledgerMoneyViewsFor, type LedgerParty } from '../ledger/ledger';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { earningsWithin } from './earnings';
import { guardianOfWard, visiblyHungry, wardsWithoutMind } from '../household/wardCare';

/**
 * `stakes-v1`: one resident's own stakes ledger, folded from committed facts and the town's
 * opening circumstances: the money obligations they owe and are owed (agreements-v1, the opening's
 * included; with due instants, by due time), the
 * competitions they are in and with whom, unsettled disputes with each side's own words, and
 * their earnings against their own reference month. No scores, no ranking, no advice; only the
 * resident sees it. Its first-person lines (`stakesLines`) are the brief's "账" block; the
 * structured ledger is what a bounded dossier embeds.
 */
export type StakesParty = { readonly id: string; readonly name: string };
export type StakesDebt = {
  readonly contractId: string;
  readonly counterparty: StakesParty;
  readonly outstanding: number;
  readonly dueAt: number;
  readonly overdue: boolean;
  readonly label?: string;
};
/** An agreement of mine as I see it: one I offered still waiting, or one made lately or standing. */
export type StakesAgreement = {
  readonly ref: string;
  /** Open: whose answer it waits for. Agreed: everybody else in it. Over: whose no it was. */
  readonly others: readonly StakesParty[];
  /** Signed by more than two. */
  readonly several: boolean;
  readonly text: string;
  readonly youProposed: boolean;
  /** Open: the instant the offer lapses. Accepted: the instant it was made. */
  readonly at: number;
  /** A habit one side keeps under it (a shift), as the agreement words it. */
  readonly habit?: string;
};
export type StakesLedger = {
  readonly version: typeof STAKES_VERSION;
  readonly iOwe: readonly StakesDebt[];
  readonly owedToMe: readonly StakesDebt[];
  /**
   * What I agreed with whom, as an order confirmation: offers I made or signed that still wait,
   * and agreements made in the last day or still standing (a shift). Live runs 3 and 4: residents
   * who did not see their own offer or its acceptance offered the same thing again (13 repeated offers among 112).
   */
  readonly waiting: readonly StakesAgreement[];
  readonly agreed: readonly StakesAgreement[];
  /**
   * Offers of mine turned down in the last day (live run 4: 5 sales re-offered), and what I had
   * signed with several and came to nothing.
   */
  readonly declined: readonly StakesAgreement[];
  /** childhood-v1: the children without a mind this resident is guardian of, and how fed they are. */
  readonly children: readonly (StakesParty & {
    readonly satiety: number;
    readonly hungry: boolean;
    readonly locationId?: string;
    readonly locationName?: string;
  })[];
  readonly competitions: readonly {
    readonly id: string;
    readonly kind: string;
    readonly subject: string;
    readonly placeId?: string;
    readonly rivals: readonly StakesParty[];
  }[];
  readonly disputes: readonly {
    readonly id: string;
    readonly subject: string;
    readonly amount: number;
    readonly mine?: string;
    readonly others: readonly (StakesParty & { readonly says: string })[];
  }[];
  readonly earnings: {
    readonly referenceMonthly?: number;
    readonly lastDays: number;
    readonly amount: number;
  };
};

const DAY_MS = 86_400_000;
const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

export function stakesFor(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
): StakesLedger | undefined {
  const definition = manifest.townDefinition;
  if (definition?.gen2?.stakes === undefined) return undefined;
  const now = state.world.clock.now;
  const party = (id: string): StakesParty => {
    const entId = parseEnterprisePartyId(id);
    if (entId !== undefined) {
      return { id, name: state.world.enterprises[entId]?.name ?? entId };
    }
    if (id === PUBLIC_CREDITOR) return { id, name: '镇公共账户' };
    return {
      id,
      name: residentIdentity(state, manifest, id)?.displayName ?? id,
    };
  };
  const opening = countyV3FamilyOpeningOfDefinition(definition);
  const myHousehold = opening?.households.find((h) => h.memberIds.includes(actorId));
  const utilityLedger = utilityNetworkLedgerOf(state.world);
  const circumstances = definition.gen2.circumstances;
  const labels = new Map((circumstances?.obligations ?? []).map((o) => [o.contractId, o.label]));
  const iOwe: StakesDebt[] = [];
  const owedToMe: StakesDebt[] = [];
  const agreements = state.agreements;
  for (const id of agreements?.openObligations ?? []) {
    const o = agreements!.obligations[id]!;
    if (o.content.kind !== 'money') continue;
    const mine = o.debtorId === actorId;
    const utilityConn =
      o.source.kind === 'utility' ? utilityLedger?.connections[o.source.id] : undefined;
    const householdUtilityArrears =
      !mine &&
      o.source.kind === 'utility' &&
      myHousehold !== undefined &&
      utilityConn?.accountId === myHousehold.householdId;
    if (!mine && !householdUtilityArrears && o.creditorId !== actorId) continue;
    // An agreement's debt names the agreement it came from: a wage owed is the hire it pays.
    const source = o.source.kind === 'agreement' ? agreements!.agreements[o.source.id] : undefined;
    const utilityLabel =
      o.source.kind === 'utility'
        ? (() => {
            const carrier = utilityConn?.carrier ?? '水电';
            const prefix = utilityConn?.customerKind === 'enterprise' ? '店铺' : '家庭';
            const payerNote = householdUtilityArrears
              ? `，账单挂在 ${party(o.debtorId).name} 名下`
              : '';
            return `${prefix}${carrier}费欠缴（不断供由镇上公职/规则定${payerNote}）`;
          })()
        : undefined;
    const label =
      labels.get(o.id) ??
      utilityLabel ??
      (source === undefined ? undefined : `约定 ${source.id}「${clip(source.text, 24)}」`);
    const entry: StakesDebt = {
      contractId: o.id,
      counterparty: party(mine || householdUtilityArrears ? o.creditorId : o.debtorId),
      outstanding: o.content.amountCents,
      dueAt: o.dueAt,
      overdue: o.status === 'defaulted' || o.dueAt < now,
      ...(label === undefined ? {} : { label }),
    };
    (mine || householdUtilityArrears ? iOwe : owedToMe).push(entry);
  }
  const waiting: StakesAgreement[] = [];
  const agreed: StakesAgreement[] = [];
  const declined: StakesAgreement[] = [];
  for (const a of Object.values(agreements?.agreements ?? {})) {
    if (!agreementParties(a).includes(actorId)) continue;
    const youProposed = a.proposerId === actorId;
    const youSigned = youProposed || a.signedIds?.includes(actorId) === true;
    const several = isBetweenSeveral(a);
    const habit = a.legs.find((leg) => leg.kind === 'habit');
    const entry = (others: readonly string[], at: number): StakesAgreement => ({
      ref: a.id,
      others: others.map(party),
      several,
      text: a.text,
      youProposed,
      at,
      ...(habit?.kind === 'habit'
        ? { habit: habitText(habit, (id) => state.world.locations[id]?.name ?? id) }
        : {}),
    });
    if (a.status === 'open') {
      if (youSigned) waiting.push(entry(unsignedIn(a), a.expiresAt));
      continue;
    }
    if (a.decidedAt === undefined) continue;
    const lately = a.decidedAt > now - DAY_MS;
    if (a.status === 'accepted') {
      if (habit !== undefined || lately) agreed.push(entry(othersIn(a, actorId), a.decidedAt));
    } else if (
      youSigned &&
      lately &&
      a.declinedBy !== actorId &&
      (a.status === 'declined' || (several && a.status === 'expired'))
    )
      declined.push(entry(a.declinedBy === undefined ? [] : [a.declinedBy], a.decidedAt));
  }
  const byDue = (a: StakesDebt, b: StakesDebt) =>
    a.dueAt - b.dueAt || a.contractId.localeCompare(b.contractId);
  const reference = circumstances?.referenceIncomes.find((entry) => entry.residentId === actorId);
  const lastDays = Math.max(1, Math.min(7, Math.ceil(now / DAY_MS)));
  return {
    version: STAKES_VERSION,
    iOwe: iOwe.sort(byDue),
    owedToMe: owedToMe.sort(byDue),
    waiting: waiting.sort((a, b) => a.at - b.at || a.ref.localeCompare(b.ref)),
    // Newest first: the one just made is the one a resident is about to make again.
    agreed: agreed.sort((a, b) => b.at - a.at || a.ref.localeCompare(b.ref)),
    declined: declined.sort((a, b) => b.at - a.at || a.ref.localeCompare(b.ref)),
    children: wardsWithoutMind(state)
      .filter((id) => guardianOfWard(state, definition, id)?.guardianId === actorId)
      .map((id) => {
        const agent = state.world.agents[id]!;
        const locId = agent.locationId ?? undefined;
        const locName =
          locId === undefined ? undefined : (state.world.locations[locId]?.name ?? locId);
        return {
          ...party(id),
          satiety: Math.round(agent.physiology.satiety),
          hungry: visiblyHungry(state, id),
          ...(locId === undefined ? {} : { locationId: locId }),
          ...(locName === undefined ? {} : { locationName: locName }),
        };
      }),
    competitions: (circumstances?.competitions ?? [])
      .filter(
        (entry) =>
          entry.contenderIds.includes(actorId) &&
          // A post is competed for until somebody holds it.
          (entry.post === undefined || publicPostVacancies(state.world, entry.post) !== 0) &&
          // A shop, until somebody trades from it.
          (entry.kind !== 'same-place' || firmAt(state.world, entry.placeId!) === undefined),
      )
      .map((entry) => ({
        id: entry.id,
        kind: entry.kind,
        subject: entry.subject,
        ...(entry.placeId === undefined ? {} : { placeId: entry.placeId }),
        rivals: entry.contenderIds.filter((id) => id !== actorId).map(party),
      })),
    disputes: (circumstances?.disputes ?? [])
      .filter((entry) => entry.accounts.some((account) => account.residentId === actorId))
      .map((entry) => {
        const mine = entry.accounts.find((account) => account.residentId === actorId)?.says;
        return {
          id: entry.id,
          subject: entry.subject,
          amount: entry.amount,
          ...(mine === undefined ? {} : { mine }),
          others: entry.accounts
            .filter((account) => account.residentId !== actorId)
            .map((account) => ({ ...party(account.residentId), says: account.says })),
        };
      }),
    earnings: {
      ...(reference === undefined ? {} : { referenceMonthly: reference.monthlyIncome }),
      lastDays,
      amount: Math.round(earningsWithin(state.gen2, actorId, now, lastDays * DAY_MS)),
    },
  };
}

/**
 * The money obligations of this resident the town settled in the last day, one line each from
 * their side: who paid whom, how much, when, and whether the clock settled it at its due time
 * (agreements-v1) or a party did. The dossier counts them with the resident's own payments, so a
 * wage the town paid at its due time is not paid again by hand (live run 2).
 */
export function settledMoneyLines(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  dayLengthMs: number = DAY_MS,
): readonly string[] {
  const obligations = state.agreements?.obligations;
  const now = state.world.clock.now;
  const name = (id: string) => {
    const entId = parseEnterprisePartyId(id);
    if (entId !== undefined) {
      const firm = state.world.enterprises[entId];
      return firm === undefined ? id : `${firm.name}（${id}）`;
    }
    if (id === PUBLIC_CREDITOR || id === 'public') return '镇公共账户';
    const display = residentIdentity(state, manifest, id)?.displayName;
    return display === undefined || display === id ? id : `${display}（${id}）`;
  };
  const when = (at: number) => formatTownClock(at, dayLengthMs).label;
  const yuan = (cents: number) => `${yuanForDisplay(cents).toLocaleString('en-US')} 元`;
  if (state.ledger !== undefined) {
    // Generic ledger receipts: every payment path with an accounting transaction appears for both
    // sides, from the transaction entry itself, not from a hand-written event per payment kind.
    const partyName = (party: LedgerParty) => {
      if (party.kind === 'resident') return name(party.id);
      if (party.kind === 'enterprise') return name(`enterprise:${party.id}`);
      if (party.kind === 'public') return '镇公共账户';
      return party.id;
    };
    return ledgerMoneyViewsFor(state, actorId)
      .filter((entry) => entry.at > now - dayLengthMs)
      .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id, 'en'))
      .map((entry) => {
        const other = partyName(entry.counterparty);
        const amount = yuan(entry.amountCents);
        const what = entry.direction === 'out' ? `你付给${other}` : `${other}付给你`;
        const why = entry.note === undefined || entry.note === '' ? '' : `，备注：${entry.note}`;
        const ref = entry.ref === undefined ? '' : `，关联 ${entry.ref}`;
        return `${entry.id}：${what} ${amount}（${entry.purposeLabel}，${when(entry.at)}${why}${ref}）`;
      });
  }
  const entries: { readonly at: number; readonly id: string; readonly text: string }[] = [];
  for (const o of Object.values(obligations ?? {})) {
    if (
      o.status !== 'fulfilled' ||
      o.content.kind !== 'money' ||
      o.closedAt === undefined ||
      o.closedAt <= now - dayLengthMs ||
      (o.debtorId !== actorId && o.creditorId !== actorId)
    )
      continue;
    const amount = o.content.kind === 'money' ? yuan(o.content.amountCents) : '';
    const how = o.closedAt === o.dueAt ? '到期时镇上按约定划账' : '已结清';
    entries.push({
      at: o.closedAt,
      id: o.id,
      text:
        o.debtorId === actorId
          ? `${o.id}：你付给${name(o.creditorId)} ${amount}（${when(o.closedAt)}，${how}）`
          : `${o.id}：${name(o.debtorId)}付给你 ${amount}（${when(o.closedAt)}，${how}）`,
    });
  }
  for (const r of Object.values(state.world.residentCommerce?.receipts ?? {})) {
    if (r.at <= now - dayLengthMs || (r.fromId !== actorId && r.toId !== actorId)) continue;
    const text =
      r.fromId === actorId
        ? `收据 ${r.id}：你付给${name(r.toId)} ${yuan(r.amount)}（${when(r.at)}，已到账；备注：${r.note}）`
        : `收据 ${r.id}：${name(r.fromId)}付给你 ${yuan(r.amount)}（${when(r.at)}，已到账；备注：${r.note}）`;
    entries.push({ at: r.at, id: r.id, text });
  }
  return entries.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id)).map((entry) => entry.text);
}

/** Everyone the ledger names: the stakes feed follows their public facts. */
export function stakesParties(ledger: StakesLedger): readonly string[] {
  const isResidentParty = (id: string) =>
    id !== PUBLIC_CREDITOR && parseEnterprisePartyId(id) === undefined;
  return [
    ...ledger.iOwe.map((debt) => debt.counterparty.id).filter(isResidentParty),
    ...ledger.owedToMe.map((debt) => debt.counterparty.id).filter(isResidentParty),
    ...ledger.competitions.flatMap((entry) => entry.rivals.map((rival) => rival.id)),
    ...ledger.disputes.flatMap((entry) => entry.others.map((other) => other.id)),
    ...ledger.waiting.flatMap((entry) => entry.others.map(({ id }) => id)).filter(isResidentParty),
    ...ledger.agreed.flatMap((entry) => entry.others.map(({ id }) => id)).filter(isResidentParty),
    ...ledger.declined.flatMap((entry) => entry.others.map(({ id }) => id)).filter(isResidentParty),
    ...ledger.children.map((child) => child.id),
  ];
}

const COMPETITION_WORDS: Readonly<Record<string, string>> = {
  'same-goods': '卖同样的东西',
  'same-place': '都想要同一个地方',
  'same-post': '都想要同一个位置',
};

/** The ledger as first-person lines, in due order; at most `limit` debt lines. */
export function stakesLines(
  ledger: StakesLedger,
  dayLengthMs: number = DAY_MS,
  limit = 6,
): readonly string[] {
  const when = (at: number) => formatTownClock(at, dayLengthMs).label;
  // The ledger holds cents (money-cents-v1); a line reads in yuan.
  const yuan = (cents: number) => `${yuanForDisplay(cents).toLocaleString('en-US')} 元`;
  const who = (party: StakesParty) => `${party.name}（${party.id}）`;
  const all = (parties: readonly StakesParty[]) => parties.map(who).join('、');
  const debt = (entry: StakesDebt, owe: boolean) => {
    const them = who(entry.counterparty);
    const what = entry.label === undefined ? '' : `（${entry.label}）`;
    const due = entry.overdue ? `${when(entry.dueAt)} 已到期未清` : `${when(entry.dueAt)} 到期`;
    // agreements-v1 settles a money obligation at its due time from the debtor's account.
    return owe
      ? `账：你欠${them} ${yuan(entry.outstanding)}${what}，${due}${entry.overdue ? '' : '（到期镇上自动从你账上付，不用再给）'}`
      : `账：${them}欠你 ${yuan(entry.outstanding)}${what}，${due}${entry.overdue ? '' : '（到期自动付到你账上）'}`;
  };
  const childLine = (child: StakesLedger['children'][number]) => {
    const where =
      child.locationId === undefined
        ? ''
        : `，现在在 ${
            child.locationName !== undefined && child.locationName !== child.locationId
              ? `${child.locationName}（${child.locationId}）`
              : child.locationId
          }`;
    return `家：你照看的孩子 ${who(child)}${where} 饱腹 ${child.satiety}${child.hungry ? '，饿得直哭' : ''}（孩子饿了，你在身边、家里有吃的或你有钱买，就由你喂；你不在身边或家里没吃的也没钱，就喂不上）`;
  };
  const hungryChildren = ledger.children.filter((child) => child.hungry);
  const fedChildren = ledger.children.filter((child) => !child.hungry);
  const lines = [
    // Life-critical: hungry wards come first so bounded budgets never hide a starving child.
    ...hungryChildren.map(childLine),
    ...(() => {
      const sorted = [
        ...ledger.iOwe.map((entry) => ({ entry, owe: true })),
        ...ledger.owedToMe.map((entry) => ({ entry, owe: false })),
      ].sort((a, b) => a.entry.dueAt - b.entry.dueAt);
      const picked: typeof sorted = [];
      const overflow: typeof sorted = [];
      const seenKeys = new Set<string>();
      for (const item of sorted) {
        const key = `${item.owe ? 'o' : 'r'}:${item.entry.counterparty.id}`;
        if (!seenKeys.has(key) && picked.length < limit) {
          seenKeys.add(key);
          picked.push(item);
        } else {
          overflow.push(item);
        }
      }
      for (const item of overflow) {
        if (picked.length >= limit) break;
        picked.push(item);
      }
      return picked
        .sort((a, b) => a.entry.dueAt - b.entry.dueAt)
        .map(({ entry, owe }) => debt(entry, owe));
    })(),
    ...ledger.waiting
      .slice(0, limit)
      .map((entry) =>
        entry.several
          ? `约：${entry.ref}「${clip(entry.text, 30)}」你签了，还差${all(entry.others)}没签（${when(entry.at)} 前），签齐才生效`
          : `约：你向${all(entry.others)}提的 ${entry.ref}「${clip(entry.text, 30)}」还在等对方答复（${when(entry.at)} 前）`,
      ),
    ...ledger.agreed
      .slice(0, limit)
      .map((entry) =>
        entry.several
          ? `约：${entry.ref}「${clip(entry.text, 30)}」你和${all(entry.others)}都签了，${when(entry.at)} 起生效，到期镇上照约定自动划账`
          : `约：${entry.ref}「${clip(entry.text, 30)}」已成约（${entry.youProposed ? `${all(entry.others)}答应了你` : `你答应了${all(entry.others)}`}，${when(entry.at)}）${entry.habit === undefined ? '' : `，照班：${clip(entry.habit, 60)}`}`,
      ),
    ...ledger.declined
      .slice(0, limit)
      .map((entry) =>
        entry.several
          ? `约：你签过的 ${entry.ref}「${clip(entry.text, 30)}」${entry.others.length === 0 ? '没签齐就过期了' : `${all(entry.others)}没答应`}，整份作废，谁也不欠谁（${when(entry.at)}）`
          : `约：你向${all(entry.others)}提的 ${entry.ref}「${clip(entry.text, 30)}」对方没答应（${when(entry.at)}）`,
      ),
    ...fedChildren.map(childLine),
    ...ledger.competitions.map(
      (entry) =>
        `争：你和${entry.rivals.map((rival) => `${rival.name}（${rival.id}）`).join('、')}${
          COMPETITION_WORDS[entry.kind] ?? ''
        }：${entry.subject}`,
    ),
    ...ledger.disputes.map(
      (entry) =>
        // Who the dispute is with, by name and ID, before what each side says: the live run's
        // resident took the other side's name for a relative's and settled with the wrong person.
        `旧账（你和${entry.others.map((other) => `${other.name}（${other.id}）`).join('、')}之间，开镇前没说清的）：${entry.subject}，${yuan(entry.amount)}。${
          entry.mine === undefined ? '' : `你说：${entry.mine}；`
        }${entry.others.map((other) => `${other.name}（${other.id}）说：${other.says}`).join('；')}。谈不拢可以起诉：court_case(action="file", against="${entry.others[0]?.id ?? '<对方ID>'}", text="<旧账 ${entry.id} 的经过和诉求>")`,
    ),
  ];
  const earnings = ledger.earnings;
  lines.push(
    earnings.referenceMonthly === undefined
      ? `收入：近 ${earnings.lastDays} 天你挣了 ${yuan(earnings.amount)}`
      : `收入：开镇前一个月你挣了 ${yuan(earnings.referenceMonthly)}；近 ${earnings.lastDays} 天挣了 ${yuan(earnings.amount)}`,
  );
  return lines;
}
