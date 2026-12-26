import { Passport } from './county/context';
import type { AtlasSite, TownAtlas } from '@aivilization/observability';
import { Crosshair, MapPin, Store, X, Users, ChevronRight, Search } from 'lucide-react';
import { useState } from 'react';
import { channelLabel, relationshipLabel } from '../logic/card';
import { simClock, formatAmount } from '../logic/format';
import { stageLabel, factLabel } from '../logic/stage';
import { buildingUse, type Chronicle } from './chronicle';
import type { Selection } from './selection';
import { LotHistory, type LotReader } from './LotHistory';
import { parcelName, placeName, signOf } from './labels';

/** Reading a lot's history and moving the map to one of its records. */
export type Lots = {
  read: LotReader;
  head: number;
  jump: (commit: number) => void;
  visit: (resident: string, commit: number) => void;
};

export type Directory = '居民' | '商户' | '地点';
type Props = { news: Chronicle; data: TownAtlas; select: (target: Selection | null) => void };
const reading = (n: number) => String(Number(n.toFixed(1)));
const quantity = (n: number) => (n > 0 && n < 0.001 ? '<0.001' : String(Number(n.toFixed(3))));
const status = { active: '营业', insolvent: '资不抵债', bankrupt: '破产', closed: '停业' };
const kinds: Record<string, string> = {
  construction: '工地',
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
  id === 'unknown' ? '地点未记录' : placeName(data, id);
const ownership = (firm: AtlasSite['firms'][number]) =>
  firm.ownership === 'state-owned' ? '国营' : firm.ownership === 'private' ? '私营' : '';
function Portfolio({ news, id }: { news: Chronicle; id: string }) {
  const records = new Set(['参选', '工艺', '民意']);
  const rows = news.stories
    .filter((s) => records.has(s.topic) && (s.target.id === id || s.related.includes(id)))
    .reverse();
  const elections = rows.filter((s) => s.topic === '参选');
  const work = rows.filter((s) => s.topic === '工艺');
  return (
    <section>
      <h3>参选与工艺</h3>
      <p>
        {elections.length ? '有参选记录' : '暂无参选记录'} ·{' '}
        {work.length ? work.length + ' 条工艺记录' : '暂无试做或登记记录'}
      </p>
      {rows.length > 0 && (
        <div className="at-history">
          {rows.map((s, i) => (
            <p key={i}>
              <time>
                {simClock(s.at).label} · #{s.commit}
              </time>
              {s.text}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
function Milestones({ news, id }: { news: Chronicle; id: string }) {
  const rows = news.stories
    .filter(
      (s) =>
        s.topic !== '水电' &&
        !['参选', '工艺', '民意'].includes(s.topic) &&
        (s.target.id === id || s.related.includes(id)),
    )
    .reverse();
  if (!rows.length) return null;
  return (
    <div className="at-history">
      {rows.slice(0, 5).map((s, i) => (
        <p key={i}>
          <time>
            {simClock(s.at).label} · #{s.commit}
          </time>
          {s.text}
        </p>
      ))}
    </div>
  );
}

function Roster({ data, news, select, people }: Props & { people: TownAtlas['people'] }) {
  return (
    <>
      {people.map((p) => (
        <button
          className="at-row"
          key={p.residentId}
          onClick={() => select({ kind: 'person', id: p.residentId })}
        >
          <b>
            {news.name(p.residentId)} {news.roles.get(p.residentId)?.join(' · ')}
          </b>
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
  news,
  select,
  mode,
  change,
}: Props & { mode: Directory; change: (m: Directory) => void }) {
  const [query, search] = useState('');
  const match = (value: string) => value.toLowerCase().includes(query.trim().toLowerCase());
  const people = data.people.filter((p) =>
    match(
      p.residentId +
        ' ' +
        news.name(p.residentId) +
        ' ' +
        news.roles.get(p.residentId)?.join(' ') +
        ' ' +
        address(data, p.locationId),
    ),
  );
  const sites = data.sites.filter(
    (s) =>
      (mode !== '商户' || s.firms.length > 0) &&
      match(
        [
          s.name,
          s.id,
          buildingUse(s.building?.uses),
          ...s.firms.map((f) => ownership(f) + f.name),
        ].join(' '),
      ),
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
      {data.settlement && (
        <p className="at-ordinary">
          另有<b>普通住户 {data.settlement.households} 户</b>，住在 {data.settlement.houses.length}{' '}
          栋房里。他们没有名字，不是居民，只按楼记数。
          {data.settlement.days.at(-1) ? `最近一天：${data.settlement.days.at(-1)!.text}。` : ''}
        </p>
      )}
      <div className="at-list">
        {(mode === '居民' ? people : sites).length === 0 ? <p>没有匹配的记录</p> : null}
        {mode === '居民' ? (
          <Roster news={news} data={data} select={select} people={people} />
        ) : (
          sites.map((s) => (
            <button
              className="at-row"
              key={s.id}
              onClick={() => select({ kind: 'site', id: s.id })}
            >
              <b>
                {mode === '商户'
                  ? s.firms
                      .map((f) => [ownership(f), f.name].filter(Boolean).join(' · '))
                      .join('、')
                  : s.name}
              </b>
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

function Storefront({ data, news, select, site, lots }: Props & { site: AtlasSite; lots: Lots }) {
  const people = data.people.filter((p) => !p.journey && p.locationId === site.locationId);
  const money = (n: number) => formatAmount(n, data.overview.currency);
  const parcel = data.map?.parcels.find((p) => p.parcelId === site.building?.parcel);
  const place = data.map?.places.find((p) => p.locationId === site.locationId);
  const tenants =
    data.map && site.id.startsWith('place:')
      ? data.sites.filter((p) => p.id.startsWith('firm:') && p.locationId === site.locationId)
      : [];
  const firms = [...site.firms, ...tenants.flatMap((t) => t.firms)];
  const sign = signOf(site, firms);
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
          <p>镇上有银行账目，未记录营业地址。不统计在场人数。</p>
        </section>
      </>
    );
  return (
    <>
      <small className="at-kicker">
        <MapPin />
        {site.building?.uses?.length && site.kind !== 'construction'
          ? '竣工建筑'
          : (kinds[site.kind] ?? site.kind)}{' '}
        {site.locationId && site.id.startsWith('firm:') && address(data, site.locationId) !== sign
          ? ' · ' + address(data, site.locationId)
          : ''}
      </small>
      <h2>{site.building?.houseType?.name ?? (buildingUse(site.building?.uses) || sign)}</h2>
      {parcel ? (
        <p>
          {parcel.block} · 地块 {parcel.areaSqm} m² · 西北角 ({parcel.x}, {parcel.y}) 米
        </p>
      ) : (
        place?.block && (
          <p>
            {place.block} · ({place.x}, {place.y}) 米
          </p>
        )
      )}
      {site.footfall && site.kind !== 'residence' && (
        <section className="at-footfall">
          <h3>门前客流</h3>
          <table>
            <thead>
              <tr>
                <th>日期</th>
                <th>经过</th>
                <th>进店</th>
              </tr>
            </thead>
            <tbody>
              {(['today', 'yesterday'] as const).map((day) => (
                <tr key={day}>
                  <th>{day === 'today' ? '今日' : '昨日'}</th>
                  <td>{site.footfall![day].passers} 人</td>
                  <td>{site.footfall![day].visitors} 人</td>
                </tr>
              ))}
            </tbody>
          </table>
          <small>同址共计，每日分别去重。经过在出发时计，进店在到达时计。</small>
        </section>
      )}
      {site.id === 'place:county-office' &&
        data.people
          .filter((p) => p.office)
          .map((p) => (
            <button
              className="at-row"
              key={p.residentId}
              onClick={() => select({ kind: 'person', id: p.residentId })}
            >
              {p.office} · {news.name(p.residentId)}
              <ChevronRight />
            </button>
          ))}

      {site.building ? (
        <p>
          {site.building.houseType && buildingUse(site.building.uses) + ' · '}
          {site.building.area} m² ·{' '}
          {site.building.status === 'completed'
            ? '已落成'
            : site.building.status === 'under-construction'
              ? '施工中'
              : site.building.status}
          {site.building.floors && ' · ' + site.building.floors + ' 层'}
          {site.building.parcel && ' · ' + parcelName(data.map, site.building.parcel)}
        </p>
      ) : null}
      {site.building?.parcel && (
        <>
          <div className="at-values">
            <span>
              土地使用人
              <b>{site.building.landHolder ? news.name(site.building.landHolder) : '未记录'}</b>
            </span>
            <span>
              建造人<b>{site.building.builder ? news.name(site.building.builder) : '未记录'}</b>
            </span>
            {site.building.principal && site.building.principal !== site.building.builder && (
              <span>
                委托人<b>{news.name(site.building.principal)}</b>
              </span>
            )}
            {site.building.completedAt !== undefined && (
              <span>
                竣工<b>{simClock(site.building.completedAt).label}</b>
              </span>
            )}
          </div>
          <Milestones news={news} id={site.building.parcel} />
        </>
      )}
      {firms.map((f) => (
        <section key={f.id}>
          <h3>
            <Store />
            {ownership(f)} {f.name === sign ? '经营' : f.name}
            <em>{status[f.status]}</em>
          </h3>
          <p>
            {f.ownership === 'state-owned' ? '负责人' : '经营者'} · {news.name(f.owner)}{' '}
            {f.occupation}
          </p>
          {f.why && (
            <div className="at-why">
              <p>{f.why.text}</p>
              {f.why.factors.length > 0 && (
                <table>
                  <tbody>
                    {f.why.factors.map((one) => (
                      <tr key={one.what + one.text}>
                        <th>{one.what}</th>
                        <td>{one.text}</td>
                        <td className={one.yuan < 0 ? 'lost' : 'won'}>
                          {one.yuan > 0 ? '+' : one.yuan < 0 ? '−' : ''}
                          {Math.abs(one.yuan)} 元
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <small>店主看到的也是这句话。</small>
            </div>
          )}
          {f.lines && (
            <div className="at-history at-lines">
              <b>产线 · {f.lines.length} 条</b>
              {f.lines.map((l) => (
                <p key={l.id}>
                  <strong>{l.product}</strong> ·{' '}
                  {l.workers.length
                    ? '生产中 · ' + l.workers.map(news.name).join('、')
                    : l.active
                      ? '已开设 · 暂无在制批次'
                      : '停用'}
                  <time>
                    {l.id} · 已完成 {l.completed} 批
                  </time>
                </p>
              ))}
            </div>
          )}
          {f.utility && (
            <p>
              {f.utility.commodity}价范围 · 每单位 {money(f.utility.min)} 至 {money(f.utility.max)}
            </p>
          )}
          {(news.bills.has(f.id) || f.utility) && (
            <div className="at-history">
              <b>最近两期 · {f.utility?.commodity ?? '公用事业'}费实收</b>
              {!news.bills.has(f.id) && <p>暂无结算记录</p>}
              {news.bills
                .get(f.id)
                ?.slice(-2)
                .reverse()
                .map((b) => (
                  <p key={b.commit + b.commodity}>
                    <time>
                      {simClock(b.at).label} · #{b.commit}
                    </time>
                    <strong>{money(b.paid)}</strong> · {b.count} 笔{' '}
                    {b.unpaid > 0 && ' · 未收 ' + money(b.unpaid)}
                  </p>
                ))}
            </div>
          )}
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
            <p>在职 · {f.employees.map((id) => news.name(id)).join('、')}</p>
          ) : null}
        </section>
      ))}
      {!site.building?.parcel && <Milestones news={news} id={site.id} />}
      {site.building?.parcel ? (
        <button
          className="at-row at-lot-link"
          onClick={() => select({ kind: 'parcel', id: site.building!.parcel! })}
        >
          看这块地的前后经历
          <ChevronRight />
        </button>
      ) : (
        site.locationId &&
        site.id.startsWith('place:') && (
          <LotHistory subject={{ location: site.locationId }} data={data} news={news} {...lots} />
        )
      )}
      <section>
        <h3>
          <Users />
          地点内的居民 · {site.locationId ? people.length : '未知'}
        </h3>
        {site.locationId ? (
          <>
            <Roster news={news} data={data} people={people} select={select} />
            {!people.length ? <p>此刻没有居民在场</p> : null}
          </>
        ) : (
          <p>未记录可到达的街道地址。</p>
        )}
      </section>
    </>
  );
}

function Diary({
  data,
  news,
  id,
  follow,
  toggle,
}: Pick<Props, 'data' | 'news'> & { id: string; follow: boolean; toggle: () => void }) {
  const [tab, change] = useState('行程');
  const p = data.people.find((item) => item.residentId === id);
  const day = data.resident?.residentId === id ? data.resident.day : null;
  const name = news.name(id);
  if (!p) {
    const entries = news.stories.filter((s) => s.target.kind === 'person' && s.target.id === id);
    if (!entries.length) return <p>在此提交没有这位居民的在镇记录。</p>;
    return (
      <>
        <small className="at-kicker">
          {entries.some((s) => s.topic === '去世')
            ? '追忆'
            : entries.some((s) => s.topic === '离镇')
              ? '已离镇'
              : '历史记录'}
        </small>
        <h2>{name}</h2>
        <Portfolio news={news} id={id} />
        <Milestones news={news} id={id} />
      </>
    );
  }
  return (
    <>
      <small className="at-kicker">
        <Users />
        居民手记
      </small>
      <header>
        <h2>{name}</h2>
        <button className="at-follow" aria-pressed={follow} onClick={toggle}>
          <Crosshair />
          {follow ? '跟随中' : '跟随'}
        </button>
      </header>
      <Passport id={id} data={data} />
      <div className="at-tags">
        {news.roles.get(id)?.map((role) => (
          <span key={role}>{role}</span>
        ))}
        {p.lifeStage === 'child' && <span>儿童</span>}
      </div>
      <Portfolio news={news} id={id} />
      <Milestones news={news} id={id} />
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
                      : news.name(r.otherId)}{' '}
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

const lotUse: Record<string, string> = {
  residential: '住宅用地',
  commercial: '商业用地',
  industrial: '工业用地',
  'mixed-use': '混合用地',
};
function ParcelView({ data, news, select, id, lots }: Props & { id: string; lots: Lots }) {
  const lot = data.map?.parcels.find((p) => p.parcelId === id);
  // The lot's building at this commit: a project, then a completed address.
  const site =
    data.sites.find((s) => s.building?.parcel === id && s.locationId) ??
    data.sites.find((s) => s.building?.parcel === id);
  const b = site?.building;
  const tenants = site?.locationId
    ? data.sites.filter((s) => s.id.startsWith('firm:') && s.locationId === site.locationId)
    : [];
  return (
    <>
      <small className="at-kicker">
        <MapPin />
        地块 · {parcelName(data.map, id)}
      </small>
      <h2>
        {!b
          ? '空地'
          : b.status === 'under-construction'
            ? '在建工地'
            : (b.houseType?.name ?? (buildingUse(b.uses) || site.name))}
      </h2>
      {lot && (
        <p>
          {lot.block} · {lot.areaSqm} m² · {lotUse[lot.use] ?? lot.use} · 西北角 ({lot.x}, {lot.y})
          米
        </p>
      )}
      {b ? (
        <div className="at-values">
          <span>
            此刻
            <b>
              {b.status === 'under-construction'
                ? '施工中'
                : b.status === 'completed'
                  ? '已落成'
                  : b.status}
            </b>
          </span>
          <span>
            建筑面积<b>{b.area} m²</b>
          </span>
          {b.houseType && (
            <span>
              房型
              <b>
                {b.houseType.name}
                {b.floors && ` · ${b.floors} 层`}
              </b>
            </span>
          )}
          <span>
            土地使用人<b>{b.landHolder ? news.name(b.landHolder) : '未记录'}</b>
          </span>
          <span>
            建造人<b>{b.builder ? news.name(b.builder) : '未记录'}</b>
          </span>
        </div>
      ) : (
        <p>此刻这块地上没有建筑。拖动下面的经历可看前后。</p>
      )}
      {[...(site?.firms ?? []), ...tenants.flatMap((t) => t.firms)].map((f) => (
        <p key={f.id}>
          <Store /> {f.name} · {status[f.status]} · 经营者 {news.name(f.owner)}
        </p>
      ))}
      {site?.locationId && (
        <button className="at-row" onClick={() => select({ kind: 'site', id: site.id })}>
          楼内详情与在场的人
          <ChevronRight />
        </button>
      )}
      <LotHistory subject={{ parcel: id }} data={data} news={news} {...lots} />
    </>
  );
}

export function Details({
  data,
  news,
  select,
  target,
  follow,
  toggle,
  lots,
}: Props & { target: Selection; follow: boolean; toggle: () => void; lots: Lots }) {
  const site = data.sites.find((s) => s.id === target.id);
  return (
    <aside className="at-panel at-details">
      <button className="at-close" aria-label="关闭详情" onClick={() => select(null)}>
        <X />
      </button>
      {target.kind === 'person' ? (
        <Diary news={news} data={data} id={target.id} follow={follow} toggle={toggle} />
      ) : target.kind === 'parcel' ? (
        <ParcelView news={news} data={data} select={select} id={target.id} lots={lots} />
      ) : site ? (
        <Storefront news={news} data={data} select={select} site={site} lots={lots} />
      ) : (
        <p>这个时点没有该建筑。</p>
      )}
    </aside>
  );
}
