import type {
  AtlasFlow,
  AtlasHome,
  AtlasOccupant,
  AtlasOrigin,
  AtlasParty,
  AtlasPayment,
  AtlasSource,
  AtlasStreet,
  AtlasTrade,
} from '@aivilization/observability';
import {
  isResidentPresent,
  newcomersOf,
  readCivMigration,
  readInterTownTradeState,
  type WorldProjection,
} from '@aivilization/world';
import type { OpenSocietyCommit, OpenSocietyManifest, OpenSocietyState } from '../../types';
import type { StreetEvent } from './atlasFacts';
import { DayPages } from './dayPages';
import { observerDayLengthMs } from './source';

/** One committed money movement, in cents, between two compact party keys. */
type Transfer = {
  readonly commit: number;
  readonly at: number;
  readonly ref: string;
  readonly from: string;
  readonly to: string;
  readonly amount: number;
  readonly reason: string;
};
type Sale = AtlasSource & {
  readonly location: string;
  readonly buyer: string;
  readonly amount: number;
};
type MoveIn = AtlasSource & { readonly location: string; readonly origin: AtlasOrigin };

/** Somebody's own money coming or going with them, which nobody paid. */
const carried = new Set(['moved-in-with-savings', 'inter-town-moved-money']);
const FLOW_LIMIT = 160;
const REF_LIMIT = 8;

/** Account ids are `sector:id`; party keys keep the observer's own vocabulary. */
/** The town of the county somebody last came from. */
const cameFrom = (world: WorldProjection, id: string): string | undefined =>
  Object.values(readCivMigration(world)?.journeys ?? {})
    .filter(({ journey, status }) => journey.actorId === id && status === 'arrived')
    .sort((a, b) => b.at - a.at)[0]?.journey.fromTown;

export function partyOfAccount(accountId: string, sector: string): string {
  const [head, ...rest] = accountId.split(':');
  const id = rest.join(':');
  if (head === 'agent') return 'a:' + id;
  if (head === 'enterprise') return 'e:' + id;
  if (head === 'external' && rest[0] === 'town') return 'n:' + rest.slice(1).join(':');
  if (accountId === 'external:inter-town-carrier') return 'f';
  if (sector === 'external' || sector === 'market' || head === 'external') return 'o';
  if (sector === 'bank' || head === 'bank') return 'b';
  if (['treasury', 'public-service', 'collective', 'estate', 'monetary-authority'].includes(sector))
    return 'p:' + accountId;
  return sector ? 'p:' + accountId : 'u';
}

export function partyOf(key: string, state?: OpenSocietyState): AtlasParty {
  const [head, ...rest] = key.split(':');
  const id = rest.join(':');
  const at = (location: string | null | undefined) => (location ? { location } : {});
  const agent = state?.world.agents[id];
  if (head === 'a')
    return { kind: 'resident', id, ...at(agent?.residenceLocationId ?? agent?.locationId) };
  if (head === 'e') return { kind: 'firm', id, ...at(state?.world.enterprises[id]?.placeId) };
  if (head === 'p') return { kind: 'public', id };
  if (head === 'n') return id ? { kind: 'neighbour', town: id } : { kind: 'neighbour' };
  if (head === 'f') return { kind: 'neighbour' };
  if (head === 'o') return { kind: 'outside' };
  if (head === 'b') return { kind: 'bank' };
  return { kind: 'unknown' };
}

const scopeOf = (from: string, to: string): AtlasFlow['scope'] =>
  [from, to].some((k) => k.startsWith('n:') || k === 'f')
    ? 'neighbour'
    : [from, to].some((k) => k === 'o' || k.startsWith('m:'))
      ? 'outside'
      : 'town';

type Entry = { account: { accountId: string; sector: string }; amount: number };

/** Nested double-entry transactions with their path inside the payload. */
function transactions(
  value: unknown,
  path: string,
  found: { path: string; reason: string; entries: Entry[] }[],
  depth = 0,
) {
  if (value === null || typeof value !== 'object' || depth > 12) return found;
  if (Array.isArray(value)) {
    value.forEach((v, i) => transactions(v, path + '/' + i, found, depth + 1));
    return found;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.transactionId === 'string' && Array.isArray(record.entries)) {
    const entries = (record.entries as unknown[]).filter(
      (e): e is Entry =>
        typeof e === 'object' &&
        e !== null &&
        typeof (e as Entry).account?.accountId === 'string' &&
        typeof (e as Entry).amount === 'number' &&
        Number.isFinite((e as Entry).amount),
    );
    if (entries.length >= 2)
      found.push({
        path,
        reason: typeof record.reason === 'string' ? record.reason : 'transaction',
        entries,
      });
    return found;
  }
  for (const [key, child] of Object.entries(record))
    transactions(child, path + '/' + key, found, depth + 1);
  return found;
}

/** Pair payers with receivers in entry order; a single payer or receiver is exact. */
export function pairs(entries: readonly Entry[]): { from: string; to: string; amount: number }[] {
  const payers = entries
    .filter((e) => e.amount < 0)
    .map((e) => ({ key: partyOfAccount(e.account.accountId, e.account.sector), left: -e.amount }));
  const out: { from: string; to: string; amount: number }[] = [];
  for (const receiver of entries.filter((e) => e.amount > 0)) {
    const to = partyOfAccount(receiver.account.accountId, receiver.account.sector);
    let need = receiver.amount;
    for (const payer of payers) {
      if (need <= 0) break;
      const take = Math.min(need, payer.left);
      if (take <= 0) continue;
      payer.left -= take;
      need -= take;
      if (payer.key !== to) out.push({ from: payer.key, to, amount: take });
    }
  }
  return out;
}

/**
 * Read-only street layers over committed records: who lives at each address and since when, the
 * completed orders at each address, and the day's money between parties. Fed once per commit by the
 * observer replay; never reads files and never invents a move-in, a sale or a counterparty.
 */
export class StreetIndex {
  private readonly length: number;
  private readonly money = new DayPages<{ transfers: Transfer[]; sales: Sale[] }>(() => ({
    transfers: [],
    sales: [],
  }));
  private readonly moves = new Map<string, MoveIn[]>();
  private readonly orders = new Set<string>();
  private readonly founding: ReadonlyMap<string, string>;

  constructor(manifest: OpenSocietyManifest, founding: OpenSocietyState) {
    this.length = observerDayLengthMs(manifest);
    this.founding = new Map(
      Object.values(founding.world.agents).flatMap((a) =>
        a.residenceLocationId ? [[a.agentId, a.residenceLocationId] as const] : [],
      ),
    );
  }

  dayAt(at: number) {
    return Math.floor(at / this.length) + 1;
  }

  private moved(id: string, move: MoveIn) {
    const list = this.moves.get(id) ?? [];
    list.push(move);
    this.moves.set(id, list);
  }

  record(
    record: Pick<OpenSocietyCommit, 'sequence'> & { readonly worldEvents?: readonly StreetEvent[] },
    state: OpenSocietyState,
  ) {
    const commit = record.sequence;
    const at = state.world.clock.now;
    const transfer = (ref: string, from: string, to: string, amount: number, reason: string) => {
      if (from !== to && amount > 0)
        this.money.write(this.dayAt(at)).transfers.push({
          commit,
          at,
          ref,
          from,
          to,
          amount,
          reason,
        });
    };
    const placeOf = (id: string | undefined) =>
      id ? state.world.enterprises[id]?.placeId : undefined;
    for (const [i, event] of (record.worldEvents ?? []).entries()) {
      const ref = 'worldEvents/' + i;
      for (const tx of transactions(event.payload, ref + '/payload', []))
        for (const p of pairs(tx.entries)) transfer(tx.path, p.from, p.to, p.amount, tx.reason);
      const e = event;
      switch (e.type) {
        case 'ResidentCommerceCommitted':
        case 'ResidentOrdersAutoConfirmed': {
          const auto = e.type === 'ResidentOrdersAutoConfirmed';
          const events = auto ? e.payload.commerce.events : e.payload.events;
          for (const [j, v] of events.entries()) {
            if (v.type !== 'OrderChanged' || v.order.status !== 'completed') continue;
            const o = v.order;
            if (this.orders.has(o.id)) continue;
            this.orders.add(o.id);
            const seller = o.sellerAccount?.kind === 'enterprise' ? o.sellerAccount.id : o.sellerId;
            const location = o.placeId ?? placeOf(seller);
            if (!location) continue;
            this.money.write(this.dayAt(at)).sales.push({
              commit,
              at,
              ref: ref + '/payload/' + (auto ? 'commerce/' : '') + 'events/' + j,
              location,
              buyer: o.buyerId,
              amount: o.total,
            });
          }
          break;
        }
        case 'AgentResidenceChanged': {
          const p = e.payload;
          this.moved(p.agentId, {
            commit,
            at,
            ref,
            location: p.nextResidenceLocationId,
            origin:
              !p.previousResidenceLocationId && newcomersOf(state.world)[p.agentId]
                ? { kind: 'county-outside' }
                : !p.previousResidenceLocationId && cameFrom(state.world, p.agentId) !== undefined
                  ? { kind: 'town', town: cameFrom(state.world, p.agentId)! }
                  : {
                      kind: 'address',
                      ...(p.previousResidenceLocationId
                        ? { location: p.previousResidenceLocationId }
                        : {}),
                    },
          });
          break;
        }
        case 'ResidentBorn': {
          const home = state.world.agents[e.payload.residentId]?.residenceLocationId;
          if (home)
            this.moved(e.payload.residentId, {
              commit,
              at,
              ref,
              location: home,
              origin: { kind: 'birth' },
            });
          break;
        }
      }
    }
  }

  read(layer: AtlasStreet['layer'], state: OpenSocietyState, commit: number): AtlasStreet {
    const at = state.world.clock.now;
    const day = this.dayAt(at);
    const base = { schema: 'atlas-street-v1' as const, day, layer };
    if (layer === 'homes') return { ...base, homes: this.homes(state, commit) };
    if (layer === 'shops') return { ...base, trades: this.trades(day, commit) };
    return { ...base, ...this.flows(day, commit, state) };
  }

  /** What residents were paid and paid themselves from an instant up to a commit; a bank account is their own. */
  payments(from: number, at: number, commit: number, state: OpenSocietyState): AtlasPayment[] {
    const found: AtlasPayment[] = [];
    for (let day = this.dayAt(from); day <= this.dayAt(at); day++)
      for (const t of this.money.read(day)?.transfers ?? []) {
        if (t.commit > commit) break;
        if (t.at < from || carried.has(t.reason) || t.from === 'b' || t.to === 'b') continue;
        const { commit: sequence, at: when, ref } = t;
        for (const [own, other, amount] of [
          [t.from, t.to, -t.amount],
          [t.to, t.from, t.amount],
        ] as const)
          if (own.startsWith('a:'))
            found.push({
              commit: sequence,
              at: when,
              ref,
              resident: own.slice(2),
              amount,
              other: partyOf(other, state),
            });
      }
    return found;
  }

  private occupant(id: string, location: string, commit: number): Omit<AtlasOccupant, 'away'> {
    const last = (this.moves.get(id) ?? []).filter((m) => m.commit <= commit).at(-1);
    if (last?.location === location)
      return {
        id,
        origin: last.origin,
        since: { commit: last.commit, at: last.at, ref: last.ref },
      };
    if (!last && this.founding.get(id) === location) return { id, origin: { kind: 'founding' } };
    return { id, origin: { kind: 'unseen' } };
  }

  private homes(state: OpenSocietyState, commit: number): AtlasHome[] {
    const homes = new Map<string, AtlasOccupant[]>();
    const add = (location: string, occupant: AtlasOccupant) => {
      const list = homes.get(location) ?? [];
      list.push(occupant);
      homes.set(location, list);
    };
    for (const id of Object.keys(state.residents).sort()) {
      const agent = state.world.agents[id];
      if (!agent?.residenceLocationId || state.residents[id]?.gone !== undefined) continue;
      const away = !isResidentPresent(state.world, id);
      add(agent.residenceLocationId, {
        ...this.occupant(id, agent.residenceLocationId, commit),
        ...(away ? { away: true as const } : {}),
      });
    }
    return [...homes].map(([location, occupants]) => ({ location, occupants }));
  }

  private trades(day: number, commit: number): AtlasTrade[] {
    const by = new Map<string, Sale[]>();
    for (const sale of this.money.read(day)?.sales ?? []) {
      if (sale.commit > commit) break;
      const list = by.get(sale.location) ?? [];
      list.push(sale);
      by.set(sale.location, list);
    }
    return [...by].map(([location, list]) => ({
      location,
      orders: list.length,
      buyers: new Set(list.map((s) => s.buyer)).size,
      amount: list.reduce((sum, s) => sum + s.amount, 0),
      refs: list
        .slice(-REF_LIMIT)
        .reverse()
        .map((s) => ({ commit: s.commit, at: s.at, ref: s.ref, buyer: s.buyer })),
    }));
  }

  private flows(
    day: number,
    commit: number,
    state: OpenSocietyState,
  ): Pick<AtlasStreet, 'flows' | 'omitted'> {
    const by = new Map<string, Transfer[]>();
    for (const t of this.money.read(day)?.transfers ?? []) {
      if (t.commit > commit) break;
      const key = t.from + '>' + t.to;
      const list = by.get(key) ?? [];
      list.push(t);
      by.set(key, list);
    }
    const all = [...by.values()]
      .map((list) => ({ list, amount: list.reduce((sum, t) => sum + t.amount, 0) }))
      .sort((a, b) => b.amount - a.amount);
    const kept = all.slice(0, FLOW_LIMIT);
    const omitted = all.slice(FLOW_LIMIT).reduce((n, f) => n + f.list.length, 0);
    const person = (t: Transfer) =>
      t.from.startsWith('a:') ? t.from.slice(2) : t.to.startsWith('a:') ? t.to.slice(2) : undefined;
    return {
      flows: kept.map(({ list, amount }) => {
        const first = list[0]!;
        return {
          from: partyOf(first.from, state),
          to: partyOf(first.to, state),
          scope: scopeOf(first.from, first.to),
          amount,
          count: list.length,
          refs: list
            .slice(-REF_LIMIT)
            .reverse()
            .map((t) => {
              const resident = person(t);
              return {
                commit: t.commit,
                at: t.at,
                ref: t.ref,
                amount: t.amount,
                reason: t.reason,
                ...(resident ? { resident } : {}),
              };
            }),
        };
      }),
      ...(omitted ? { omitted } : {}),
    };
  }
}
