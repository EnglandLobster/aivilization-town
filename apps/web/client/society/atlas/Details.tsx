import type { AtlasSite, TownAtlas } from '@aivilization/observability';
import { Crosshair, MapPin, Store, X, Users, ChevronRight, Search } from 'lucide-react';
import { useState } from 'react';
import { channelLabel, relationshipLabel } from '../logic/card';
import { simClock, formatAmount } from '../logic/format';
import { stageLabel, factLabel } from '../logic/stage';
import type { Selection } from './layout';

export type Directory = '居民' | '商户' | '地点';
type Props = { data: TownAtlas; select: (target: Selection | null) => void };
const reading = (n: number) => String(Number(n.toFixed(1)));
const quantity = (n: number) => (n > 0 && n < 0.001 ? '<0.001' : String(Number(n.toFixed(3))));
const status = { active: '营业', insolvent: '资不抵债', bankrupt: '破产', closed: '停业' };
const kinds: Record<string, string> = {
  bank: '机构示意',
  market: '商铺',
  residence: '住宅',
  production: '生产',
  food: '餐饮',
  healthcare: '医疗',
  education: '教育',
  social: '公共空间',
};
const address = (data: TownAtlas, id: string) =>
  data.sites.find((s) => s.id === 'place:' + id)?.name ?? id;
const residentName = (data: TownAtlas, id: string) =>
  data.people.find((p) => p.residentId === id)?.displayName ?? id;

function Roster({ data, select, people }: Props & { people: TownAtlas['people'] }) {
  return (
    <>
      {people.map((p) => (
        <button
          className="at-row"
          key={p.residentId}
          onClick={() => select({ kind: 'person', id: p.residentId })}
        >
          <b>{p.displayName ?? p.residentId}</b>
          <small>
            {p.journey
              ? address(data, p.journey.from) + ' → ' + address(data, p.journey.to)
              : address(data, p.locationId)}{' '}
            · {stageLabel(p.activity.stage)}
          </small>
          <ChevronRight />
        </button>
      ))}
    </>
  );
}

export function DirectoryList({
  data,
  select,
  mode,
  change,
}: Props & { mode: Directory; change: (m: Directory) => void }) {
  const [query, search] = useState('');
  const match = (value: string) => value.toLowerCase().includes(query.trim().toLowerCase());
  const people = data.people.filter((p) =>
    match(p.residentId + ' ' + p.displayName + ' ' + address(data, p.locationId)),
  );
  const sites = data.sites.filter(
    (s) =>
      (mode !== '商户' || s.firms.length > 0) &&
      match([s.name, s.id, ...s.firms.map((f) => f.name)].join(' ')),
  );
  return (
    <aside className="at-panel at-directory">
      <header>
        <h2>小镇名录</h2>
        <button aria-label="关闭名录" onClick={() => select(null)}>
          <X />
        </button>
      </header>
      <nav>
        {(['居民', '商户', '地点'] as const).map((m) => (
          <button
            key={m}
            aria-pressed={mode === m}
            onClick={() => {
              change(m);
              search('');
            }}
          >
            {m}
          </button>
        ))}
      </nav>
      <label>
        <Search />
        <input
          value={query}
          onChange={(e) => search(e.target.value)}
          placeholder="查找姓名、店名或地点"
        />
      </label>
      <div className="at-list">
        {(mode === '居民' ? people : sites).length === 0 ? <p>没有匹配的记录</p> : null}
        {mode === '居民' ? (
          <Roster data={data} select={select} people={people} />
        ) : (
          sites.map((s) => (
            <button
              className="at-row"
              key={s.id}
              onClick={() => select({ kind: 'site', id: s.id })}
            >
              <b>{mode === '商户' ? s.firms.map((f) => f.name).join('、') : s.name}</b>
              <small>
                {mode === '商户' && s.firms[0]?.name !== s.name
                  ? s.name
                  : (kinds[s.kind] ?? s.kind)}
              </small>
              <ChevronRight />
            </button>
          ))
        )}
      </div>
    </aside>
  );
}

function Storefront({ data, select, site }: Props & { site: AtlasSite }) {
  const people = data.people.filter((p) => !p.journey && p.locationId === site.locationId);
  const money = (n: number) => formatAmount(n, data.overview.currency);
  if (site.bankBalance !== undefined)
    return (
      <>
        <small className="at-kicker">
          <MapPin />
          机构示意
        </small>
        <h2>{site.name}</h2>
        <section>
          <h3>银行账户余额</h3>
          <h2>{money(site.bankBalance)}</h2>
          <p>镇上有银行账目，未记录营业地址。地图只标示机构，不统计在场人数。</p>
        </section>
      </>
    );
  return (
    <>
      <small className="at-kicker">
        <MapPin />
        {kinds[site.kind] ?? site.kind}{' '}
        {site.locationId && site.id.startsWith('firm:')
          ? ' · ' + address(data, site.locationId)
          : ''}
      </small>
      <h2>{site.name}</h2>
      {site.building ? (
        <p>
          {site.building.area} m² · {site.building.status}
        </p>
      ) : null}
      {site.firms.map((f) => (
        <section key={f.id}>
          <h3>
            <Store />
            {f.name}
            <em>{status[f.status]}</em>
          </h3>
          <p>
            经营者 · {residentName(data, f.owner)} {f.occupation}
          </p>
          <div className="at-values">
            <span>
              账上现金<b>{money(f.cash)}</b>
            </span>
            <span>
              累计销售<b>{money(f.sales)}</b>
            </span>
            <span>
              累计采购<b>{money(f.purchases)}</b>
            </span>
            <span>
              雇员<b>{f.employees.length} 人</b>
            </span>
          </div>
          <h4>库存</h4>
          <div className="at-tags">
            {Object.entries(f.inventory).map(([name, count]) => (
              <span key={name}>
                {name} × {quantity(count)}
              </span>
            ))}
            {Object.keys(f.inventory).length === 0 ? '暂无库存' : null}
          </div>
          {f.employees.length ? (
            <p>在职 · {f.employees.map((id) => residentName(data, id)).join('、')}</p>
          ) : null}
        </section>
      ))}
      <section>
        <h3>
          <Users />
          地点内的居民 · {site.locationId ? people.length : '未知'}
        </h3>
        {site.locationId ? (
          <>
            <Roster data={data} people={people} select={select} />
            {!people.length ? <p>此刻没有居民在场</p> : null}
          </>
        ) : (
          <p>未记录经营地址</p>
        )}
      </section>
    </>
  );
}

function Diary({
  data,
  id,
  follow,
  toggle,
}: Pick<Props, 'data'> & { id: string; follow: boolean; toggle: () => void }) {
  const [tab, change] = useState('行程');
  const p = data.people.find((item) => item.residentId === id);
  const day = data.resident?.residentId === id ? data.resident.day : null;
  if (!p) return <p>在此提交没有这位居民的在镇记录。</p>;
  const name = p.displayName ?? id;
  return (
    <>
      <small className="at-kicker">
        <Users />
        居民手记 · {id}
      </small>
      <header>
        <h2>{name}</h2>
        <button className="at-follow" aria-pressed={follow} onClick={toggle}>
          <Crosshair />
          {follow ? '跟随中' : '跟随'}
        </button>
      </header>
      <p>
        <MapPin />
        {p.journey
          ? address(data, p.journey.from) + ' → ' + address(data, p.journey.to)
          : address(data, p.locationId)}{' '}
        · {stageLabel(p.activity.stage)}
      </p>
      <div className="at-values">
        <span>
          个人余额<b>{p.cash === undefined ? '—' : formatAmount(p.cash, data.overview.currency)}</b>
        </span>
        <span>
          心情 / 压力
          <b>{p.mood ? reading(p.mood.mood) + ' / ' + reading(p.mood.stress) : '未记录'}</b>
        </span>
        <span>
          体力 / 饱腹
          <b>
            {p.physiology
              ? reading(p.physiology.energy) + ' / ' + reading(p.physiology.satiety)
              : '未记录'}
          </b>
        </span>
        <span>
          健康<b>{p.physiology ? reading(p.physiology.health) : '未记录'}</b>
        </span>
      </div>
      {day ? (
        <>
          <nav aria-label="最近一天">
            {['行程', '原话', '关系', '账目'].map((t) => (
              <button key={t} aria-pressed={tab === t} onClick={() => change(t)}>
                {t}
              </button>
            ))}
          </nav>
          {tab === '行程' || tab === '原话' ? (
            <section>
              <h3>最近一天</h3>
              {tab === '原话' && !day.quotes.length ? <p>暂无原话记录</p> : null}
              {day.timeline
                .slice()
                .reverse()
                .map((e, i) => {
                  const quote = day.quotes.find((q) => q.factId === e.factId);
                  if (tab === '原话' && !quote) return null;
                  return (
                    <div className="at-entry" key={i}>
                      <time>{simClock(e.at).short}</time>
                      <div>
                        {quote ? (
                          <>
                            <b>居民原话 · {channelLabel(quote.channel)}</b>
                            <blockquote>{quote.text}</blockquote>
                            <small>{quote.factId}</small>
                          </>
                        ) : (
                          <>
                            {e.kind === 'activity' ? stageLabel(e.label) : factLabel(e.label)}{' '}
                            {e.locationId ? ' · ' + address(data, e.locationId) : ''}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
            </section>
          ) : null}
          {tab === '关系' ? (
            <section>
              <h3>关系与往来</h3>
              {day.relationships.length ? (
                day.relationships.map((r, i) => (
                  <p key={i}>
                    {relationshipLabel(r.kind)} ·{' '}
                    {r.kind === 'employer'
                      ? (data.sites.flatMap((s) => s.firms).find((f) => f.id === r.otherId)?.name ??
                        r.otherId)
                      : residentName(data, r.otherId)}{' '}
                    × {r.count}
                  </p>
                ))
              ) : (
                <p>暂无关系记录</p>
              )}
            </section>
          ) : null}
          {tab === '账目' ? (
            <section>
              <h3>余额变动</h3>
              {day.ledger.length ? (
                day.ledger
                  .slice()
                  .reverse()
                  .map((l, i) => (
                    <div className="at-entry" key={i}>
                      <time>{simClock(l.at).short}</time>
                      <div>
                        {l.direction === 'in' ? '+' : '−'}
                        {formatAmount(l.amount, l.currency)} ·{' '}
                        {factLabel(l.description ?? l.counterparty.sector)}
                      </div>
                    </div>
                  ))
              ) : (
                <p>暂无余额变动</p>
              )}
            </section>
          ) : null}
        </>
      ) : (
        <p>正在读取当天记录…</p>
      )}
    </>
  );
}

export function Details({
  data,
  select,
  target,
  follow,
  toggle,
}: Props & { target: Selection; follow: boolean; toggle: () => void }) {
  const site = data.sites.find((s) => s.id === target.id);
  return (
    <aside className="at-panel at-details">
      <button className="at-close" aria-label="关闭详情" onClick={() => select(null)}>
        <X />
      </button>
      {target.kind === 'person' ? (
        <Diary data={data} id={target.id} follow={follow} toggle={toggle} />
      ) : site ? (
        <Storefront data={data} select={select} site={site} />
      ) : (
        <p>这个时点没有该建筑。</p>
      )}
    </aside>
  );
}
