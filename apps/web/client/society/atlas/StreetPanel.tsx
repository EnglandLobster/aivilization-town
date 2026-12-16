import { useState } from 'react';
import { ChevronDown, ChevronRight, Coins, House, Store, X } from 'lucide-react';
import type { AtlasFlow, AtlasStreet, TownAtlas } from '@aivilization/observability';
import { simClock } from '../logic/format';
import type { Chronicle } from './chronicle';
import type { Selection } from './layout';
import {
  layerTitle,
  money,
  movedToday,
  namesOf,
  originText,
  partyName,
  reasonLabel,
  scopeTitle,
  type StreetLayer,
} from './street';

type Props = {
  data: TownAtlas;
  news: Chronicle;
  layer: StreetLayer;
  select: (s: Selection) => void;
  /** Open a person's day at a committed record. */
  visit: (resident: string, commit: number) => void;
  close: () => void;
};

const icons = { homes: House, shops: Store, money: Coins };
const notes: Record<StreetLayer, string> = {
  homes: '按此刻的住址列出住户。搬入时间和来处取自已提交的变更住所、落户、入籍和外来务工租房记录。',
  shops:
    '路过和进店按人每天去重，同址店铺共用读数。成交只算当天已完成的订单，路过和进店的人不算顾客。',
  money:
    '按当天已提交的记账汇总到此刻。邻镇是三镇之间的货款、路费和随身带的钱，县外是口岸进出口和外来务工钱包。',
};

export function StreetPanel({ data, news, layer, select, visit, close }: Props) {
  const street = data.street?.layer === layer ? data.street : undefined;
  const Icon = icons[layer];
  return (
    <aside className="at-panel at-layer" aria-label={layerTitle[layer]}>
      <header>
        <small className="at-kicker">
          <Icon />第 {street?.day ?? simClock(data.at).day + 1} 天 · 截至 #{data.commit}
        </small>
        <h2>{layerTitle[layer]}</h2>
        <button className="at-close" aria-label="关闭图层" onClick={close}>
          <X />
        </button>
      </header>
      <p className="at-layer-note">{notes[layer]}</p>
      {!street ? (
        <p>正在读取这一刻的街区记录…</p>
      ) : layer === 'homes' ? (
        <Homes street={street} data={data} news={news} select={select} visit={visit} />
      ) : layer === 'shops' ? (
        <Shops street={street} data={data} select={select} visit={visit} news={news} />
      ) : (
        <Money street={street} data={data} news={news} visit={visit} />
      )}
    </aside>
  );
}

const place = (data: TownAtlas) => (id: string) =>
  data.sites.find((s) => s.locationId === id && s.id.startsWith('place:'))?.name ?? id;
const siteOf = (data: TownAtlas, location: string) =>
  data.sites.find((s) => s.locationId === location && !s.id.startsWith('firm:'));

function Homes({
  street,
  data,
  news,
  select,
  visit,
}: Omit<Props, 'layer' | 'close'> & { street: AtlasStreet }) {
  const homes = [...(street.homes ?? [])].sort(
    (a, b) =>
      Math.max(0, ...b.occupants.map((o) => o.since?.commit ?? 0)) -
      Math.max(0, ...a.occupants.map((o) => o.since?.commit ?? 0)),
  );
  // A completed residence with nobody registered stays on the list: no move-in was seen.
  const empty = data.sites.filter(
    (s) =>
      s.locationId &&
      s.building?.parcel &&
      s.building.status === 'completed' &&
      (s.kind === 'residence' || s.building.uses?.includes('residential')) &&
      !homes.some((h) => h.location === s.locationId),
  );
  const where = place(data);
  const moved = homes.flatMap((h) => h.occupants).filter((o) => movedToday(o, street.day)).length;
  return (
    <div className="at-list">
      <p className="at-layer-sum">
        {homes.length} 处住址 · {homes.reduce((n, h) => n + h.occupants.length, 0)} 人
        {moved ? ' · 今天搬入 ' + moved + ' 人' : ' · 今天没有搬入'}
      </p>
      {empty.map((s) => (
        <button key={s.id} className="at-row" onClick={() => select({ kind: 'site', id: s.id })}>
          <b>{s.name}</b>
          <small>新建住宅 · 未见搬入</small>
          <ChevronRight />
        </button>
      ))}
      {homes.map((h) => {
        const site = siteOf(data, h.location);
        return (
          <section key={h.location} className="at-home">
            <h3>
              <button onClick={() => site && select({ kind: 'site', id: site.id })}>
                {site?.name ?? where(h.location)}
              </button>
              <small>{h.occupants.length} 人</small>
            </h3>
            {h.occupants
              .slice()
              .sort((a, b) => (b.since?.commit ?? 0) - (a.since?.commit ?? 0))
              .map((o) => (
                <button
                  key={o.id}
                  className={
                    'at-occupant' +
                    (movedToday(o, street.day) ? ' at-new' : '') +
                    (o.origin.kind === 'founding' ? ' at-old' : '')
                  }
                  disabled={o.kind === 'migrant'}
                  onClick={() =>
                    o.since ? visit(o.id, o.since.commit) : select({ kind: 'person', id: o.id })
                  }
                >
                  <b>
                    {o.kind === 'migrant' ? '外来务工 ' + o.id.split('-').at(-1) : news.name(o.id)}
                    {o.away && <em>暂住在外</em>}
                  </b>
                  <small>
                    {originText(o, where)}
                    {o.since && ' · #' + o.since.commit}
                  </small>
                </button>
              ))}
          </section>
        );
      })}
    </div>
  );
}

function Shops({
  street,
  data,
  select,
  visit,
  news,
}: Omit<Props, 'layer' | 'close'> & { street: AtlasStreet }) {
  const [open, toggle] = useState<string>();
  const trades = new Map((street.trades ?? []).map((t) => [t.location, t]));
  const shops = data.sites
    .filter(
      (s) =>
        s.locationId &&
        !s.id.startsWith('firm:') &&
        (s.firms.length > 0 ||
          data.sites.some((f) => f.id.startsWith('firm:') && f.locationId === s.locationId) ||
          trades.has(s.locationId)),
    )
    .map((s) => ({
      site: s,
      passers: s.footfall?.today.passers,
      visitors: s.footfall?.today.visitors,
      trade: trades.get(s.locationId!),
    }))
    .sort(
      (a, b) =>
        (b.trade?.orders ?? 0) - (a.trade?.orders ?? 0) ||
        (b.visitors ?? 0) - (a.visitors ?? 0) ||
        (b.passers ?? 0) - (a.passers ?? 0),
    );
  const n = (v: number | undefined) => (v === undefined ? '—' : String(v));
  return (
    <div className="at-list">
      <table className="at-trade">
        <thead>
          <tr>
            <th>店</th>
            <th>路过</th>
            <th>进店</th>
            <th>成交</th>
          </tr>
        </thead>
        <tbody>
          {shops.map(({ site, passers, visitors, trade }) => (
            <tr key={site.id}>
              <th>
                <button onClick={() => select({ kind: 'site', id: site.id })}>
                  {site.firms[0]?.name ??
                    data.sites.find(
                      (f) => f.id.startsWith('firm:') && f.locationId === site.locationId,
                    )?.name ??
                    site.name}
                </button>
              </th>
              <td>{n(passers)}</td>
              <td>{n(visitors)}</td>
              <td>
                {trade ? (
                  <button
                    aria-expanded={open === site.id}
                    onClick={() => toggle(open === site.id ? undefined : site.id)}
                  >
                    {trade.orders} 单 · {money(trade.amount)}
                  </button>
                ) : (
                  0
                )}
                {open === site.id &&
                  trade?.refs.map((r) => (
                    <button
                      key={r.commit + r.ref}
                      className="at-ref"
                      disabled={!r.buyer || !data.people.some((p) => p.residentId === r.buyer)}
                      onClick={() => r.buyer && visit(r.buyer, r.commit)}
                    >
                      {simClock(r.at).short} #{r.commit} · {r.buyer ? news.name(r.buyer) : '未知'}
                    </button>
                  ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!shops.length && <p>这一天没有店铺读数。</p>}
    </div>
  );
}

function Money({
  street,
  data,
  news,
  visit,
}: Pick<Props, 'data' | 'news' | 'visit'> & { street: AtlasStreet }) {
  const [open, toggle] = useState<string>();
  const [more, expand] = useState<string[]>([]);
  const names = namesOf(data, news.name);
  const groups = (['town', 'neighbour', 'outside'] as const).map((scope) => ({
    scope,
    flows: (street.flows ?? []).filter((f) => f.scope === scope),
  }));
  const key = (f: AtlasFlow) => JSON.stringify([f.from, f.to]);
  return (
    <div className="at-list">
      {groups.map(({ scope, flows }) => (
        <section key={scope} className={'at-flows at-' + scope}>
          <h3>
            {scopeTitle[scope]}
            <small>
              {flows.length ? money(flows.reduce((n, f) => n + f.amount, 0)) : '当天还没有记录'}
            </small>
          </h3>
          {flows.slice(0, more.includes(scope) ? undefined : 10).map((f) => (
            <div key={key(f)}>
              <button
                className="at-flow"
                aria-expanded={open === key(f)}
                onClick={() => toggle(open === key(f) ? undefined : key(f))}
              >
                {open === key(f) ? <ChevronDown /> : <ChevronRight />}
                <span>
                  {partyName(f.from, names)} → {partyName(f.to, names)}
                </span>
                <b>{money(f.amount)}</b>
                <small>{f.count} 笔</small>
              </button>
              {open === key(f) &&
                f.refs.map((r) => (
                  <button
                    key={r.commit + r.ref}
                    className="at-ref"
                    disabled={!r.resident}
                    onClick={() => r.resident && visit(r.resident, r.commit)}
                  >
                    {simClock(r.at).short} #{r.commit} · {reasonLabel(r.reason)} · {money(r.amount)}
                    {r.resident && ' · ' + news.name(r.resident)}
                  </button>
                ))}
              {open === key(f) && f.count > f.refs.length && (
                <small className="at-ref">另有 {f.count - f.refs.length} 笔更早的记录</small>
              )}
            </div>
          ))}
          {flows.length > 10 && !more.includes(scope) && (
            <button className="at-row" onClick={() => expand([...more, scope])}>
              再列 {flows.length - 10} 组
              <ChevronDown />
            </button>
          )}
        </section>
      ))}
      {street.omitted ? (
        <p>另有 {street.omitted} 笔金额更小的往来没有列出，多是按小时结算的工钱。</p>
      ) : null}
    </div>
  );
}
