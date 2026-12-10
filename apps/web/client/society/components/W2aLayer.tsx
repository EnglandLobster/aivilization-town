/**
 * The six W2a cards: districts/third places, built stock, population, utilities, the environment
 * and visitors. Every number is a recorded fold; a missing section is an empty note, not zeroes.
 */
import type { SocietyLayer, SocietyW2a } from '../model';
import {
  BUILT_STOCK_CHANGE_LABELS,
  dailyDomainRows,
  districtRows,
  environmentRows,
  incomeRows,
  orgScaleRows,
  populationRows,
  utilityRows,
  visitorRows,
  wasteRows,
} from '../logic/w2a';
import { formatAmount, formatNumber, formatPercent } from '../logic/format';
import { Badge, EmptyNote, KeyValue, Meter, SectionTitle } from './Bits';

export type W2aLayerProps = {
  readonly layer: SocietyLayer;
  readonly w2a: SocietyW2a;
  readonly currency: string;
};

function MetricsCard({ w2a, currency }: { w2a: SocietyW2a; currency: string }) {
  const organic = w2a.metrics.organicMaturity;
  const six = w2a.metrics.sixSource;
  return (
    <article className="soc-card soc-w2a-metrics">
      <SectionTitle
        eyebrow="ORGANIC MATURITY · 六源五指标"
        title="有机成熟度与价值构成"
        note="只给观察者；不回流世界状态，也不作为标定目标。比率旁列分子与分母。"
      />
      <div className="soc-w2a-metric-grid">
        <KeyValue label="新建面积">{formatNumber(organic.newAreaM2)} m²</KeyValue>
        <KeyValue label="翻修 / 加层面积">{formatNumber(organic.renovatedAreaM2)} m²</KeyValue>
        <KeyValue label="新开企业">{formatNumber(organic.newEnterprises)} 家</KeyValue>
        <KeyValue label="新生 / 门槛激活">
          {formatNumber(organic.births)} / {formatNumber(organic.brainThresholds)}
        </KeyValue>
        <KeyValue label="说—办比">
          {six.talkAction.ratio === null
            ? '—'
            : `${formatNumber(six.talkAction.ratio, 2)}（${formatNumber(six.talkAction.communications)} / ${formatNumber(six.talkAction.actions)}）`}
        </KeyValue>
        <KeyValue label="打断占比">
          {six.interrupt.share === null
            ? '—'
            : `${formatPercent(six.interrupt.share, 1)}（${formatNumber(six.interrupt.interruptWakes)} / ${formatNumber(six.interrupt.totalWakes ?? 0)}）`}
        </KeyValue>
        <KeyValue label="过滤关闭时打断占比">
          {six.interrupt.shareWithoutFilter === null
            ? '无对照运行'
            : formatPercent(six.interrupt.shareWithoutFilter, 1)}
        </KeyValue>
        <KeyValue label="唤醒 / 完整居民日">
          {six.wakesPerFullResidentDay.value === null
            ? '—'
            : `${formatNumber(six.wakesPerFullResidentDay.value, 2)}（${formatNumber(six.wakesPerFullResidentDay.wakes ?? 0)} / ${formatNumber(six.wakesPerFullResidentDay.fullResidentDays ?? 0)}）`}
        </KeyValue>
        <KeyValue label="企业中间投入率">
          {six.valueComposition.intermediateInputRate === null
            ? '无企业报表'
            : formatPercent(six.valueComposition.intermediateInputRate, 1)}
        </KeyValue>
        <KeyValue label="家庭参考储蓄率">
          {six.valueComposition.householdSavingRate === null
            ? '无家庭账本'
            : formatPercent(six.valueComposition.householdSavingRate, 1)}
        </KeyValue>
      </div>
      {six.valueComposition.income !== null ? (
        <ul className="soc-w2a-income">
          {incomeRows(w2a).map((row) => (
            <li key={row.id}>
              <span>{row.label}</span>
              <strong>{formatAmount(row.amount, currency)}</strong>
              <small>
                {formatPercent(
                  six.valueComposition.income !== null && six.valueComposition.income.total > 0
                    ? row.amount / six.valueComposition.income.total
                    : null,
                  1,
                )}
              </small>
            </li>
          ))}
        </ul>
      ) : (
        <p className="soc-muted">没有家庭账本；不打印零值。</p>
      )}
      <div className="soc-w2a-domains">
        {dailyDomainRows(w2a).map((row) => (
          <Meter
            key={row.domain}
            label={row.label}
            value={row.share}
            max={1}
            display={formatPercent(row.share, 1)}
          />
        ))}
        {six.dailyDomains.totalMs === 0 ? (
          <p className="soc-muted">没有身体活动阶段记录，作息对照留空。</p>
        ) : null}
      </div>
      <ul className="soc-w2a-org">
        {orgScaleRows(w2a).map((row) => (
          <li key={row.enterpriseId}>
            <span>{row.enterpriseId}</span>
            <strong>{formatNumber(row.employeeCount)} 名员工</strong>
            <small>
              {row.wakesPerEmployeeDay === null
                ? '无唤醒记录'
                : `${formatNumber(row.wakesPerEmployeeDay, 2)} 唤醒 / 员工日`}
            </small>
          </li>
        ))}
      </ul>
    </article>
  );
}

function DistrictsCard({ w2a }: { w2a: SocietyW2a }) {
  const rows = districtRows(w2a);
  if (rows.length === 0)
    return <EmptyNote>这份文档没有街区到场记录；没有数据时不画零值。</EmptyNote>;
  return (
    <article className="soc-card">
      <SectionTitle
        eyebrow="W2A DISTRICTS"
        title="街区与第三空间人流"
        note="到场人次是记录的到达数；第三空间只按地点用途标记。"
        aside={<Badge tone="info">{rows.length} 个地点</Badge>}
      />
      <table className="soc-w2a-table">
        <thead>
          <tr>
            <th scope="col">地点</th>
            <th scope="col">用途</th>
            <th scope="col">到场人次</th>
            <th scope="col">在场</th>
            <th scope="col">第三空间</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.locationId}>
              <th scope="row">{row.displayName ?? row.locationId}</th>
              <td>{row.kind}</td>
              <td className="soc-num">{formatNumber(row.arrivals)}</td>
              <td className="soc-num">{formatNumber(row.present)}</td>
              <td>{row.thirdPlace ? '是' : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </article>
  );
}

function BuiltStockCard({ w2a }: { w2a: SocietyW2a }) {
  const rows = [...w2a.builtStock].sort((a, b) => a.buildingId.localeCompare(b.buildingId));
  if (rows.length === 0)
    return <EmptyNote>这份文档没有建成存量事件；翻修与折旧状态留空。</EmptyNote>;
  return (
    <article className="soc-card">
      <SectionTitle
        eyebrow="W2A BUILT STOCK"
        title="建成存量年代与建筑状态"
        note="条件值是存量定律的记录结果；改用途与加层只来自工序事件。"
      />
      <ul className="soc-w2a-built">
        {rows.map((row) => (
          <li key={row.buildingId}>
            <header>
              <strong>{row.buildingId}</strong>
              <span>{row.parcelId}</span>
              <Badge
                tone={row.condition === undefined ? 'neutral' : row.condition > 0.7 ? 'ok' : 'warn'}
              >
                {row.condition === undefined ? '无状态' : `状态 ${formatPercent(row.condition, 0)}`}
              </Badge>
            </header>
            <p>
              用途 {row.use ?? '—'} · 面积{' '}
              {row.areaM2 === undefined ? '—' : `${formatNumber(row.areaM2)} m²`}
              {row.floors === undefined ? '' : ` · ${formatNumber(row.floors)} 层`}
            </p>
            <small>
              {row.changes.map((change) => BUILT_STOCK_CHANGE_LABELS[change] ?? change).join(' · ')}
            </small>
          </li>
        ))}
      </ul>
    </article>
  );
}

function PopulationCard({ w2a }: { w2a: SocietyW2a }) {
  const rows = populationRows(w2a);
  const flows = w2a.population.flows;
  return (
    <article className="soc-card">
      <SectionTitle
        eyebrow="W2A POPULATION"
        title="人口金字塔与生命流量"
        note="阶段人数来自记录；出生、门槛激活、退休与继承托管分列。"
      />
      {rows.length === 0 ? (
        <p className="soc-muted">没有阶段人数记录；流量仍按事实列出。</p>
      ) : (
        <ul className="soc-w2a-pyramid">
          {rows.map((row) => (
            <li key={row.stage}>
              <span>{row.stage}</span>
              <Meter
                label={row.stage}
                value={row.count}
                max={Math.max(...rows.map((entry) => entry.count), 1)}
                display={formatNumber(row.count)}
              />
            </li>
          ))}
        </ul>
      )}
      <div className="soc-w2a-metric-grid">
        <KeyValue label="出生">{formatNumber(flows.born)}</KeyValue>
        <KeyValue label="门槛激活">{formatNumber(flows.brainThresholds)}</KeyValue>
        <KeyValue label="退休">{formatNumber(flows.retired)}</KeyValue>
        <KeyValue label="在孕">{formatNumber(flows.pregnancies)}</KeyValue>
        <KeyValue label="监护成立">{formatNumber(flows.guardianships)}</KeyValue>
        <KeyValue label="继承托管">{formatNumber(flows.inheritancesInCustody)}</KeyValue>
      </div>
    </article>
  );
}

function UtilitiesCard({ w2a, currency }: { w2a: SocietyW2a; currency: string }) {
  const rows = utilityRows(w2a);
  if (rows.length === 0) return <EmptyNote>这份文档没有公用网接入或计量记录。</EmptyNote>;
  return (
    <article className="soc-card">
      <SectionTitle
        eyebrow="W2A UTILITIES"
        title="公用网负荷与配给状态"
        note="装表与包月分列；配给次数是已公示规则下的记录事件。"
      />
      <table className="soc-w2a-table">
        <thead>
          <tr>
            <th scope="col">接入</th>
            <th scope="col">载体 / 方式</th>
            <th scope="col">用量</th>
            <th scope="col">账单</th>
            <th scope="col">配给</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.connectionId}>
              <th scope="row">{row.connectionId}</th>
              <td>
                {row.carrier ?? '—'} · {row.mode ?? '—'}
              </td>
              <td className="soc-num">{formatNumber(row.quantity, 2)}</td>
              <td className="soc-num">{formatAmount(row.billed, currency)}</td>
              <td className="soc-num">
                {formatNumber(row.rationed)}
                {row.ruleId === undefined ? '' : ` · ${row.ruleId}`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </article>
  );
}

function EnvironmentCard({ w2a }: { w2a: SocietyW2a }) {
  const rows = environmentRows(w2a);
  const waste = wasteRows(w2a);
  if (rows.length === 0 && waste.length === 0)
    return <EmptyNote>这份文档没有地点级场读数或垃圾收运记录。</EmptyNote>;
  return (
    <article className="soc-card">
      <SectionTitle
        eyebrow="W2A ENVIRONMENT"
        title="地点级环境场与垃圾存量"
        note="客观物理读数并列，不合成宜居分、不排名。"
      />
      {rows.length > 0 ? (
        <table className="soc-w2a-table">
          <thead>
            <tr>
              <th scope="col">地点</th>
              <th scope="col">污染</th>
              <th scope="col">噪声</th>
              <th scope="col">垃圾堆积</th>
              <th scope="col">暴露</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.locationId}>
                <th scope="row">{row.locationId}</th>
                <td className="soc-num">
                  {row.pollution === undefined ? '—' : formatNumber(row.pollution, 2)}
                </td>
                <td className="soc-num">
                  {row.noise === undefined ? '—' : formatNumber(row.noise, 2)}
                </td>
                <td className="soc-num">
                  {row.wastePile === undefined ? '—' : formatNumber(row.wastePile, 2)}
                </td>
                <td className="soc-num">{formatNumber(row.exposures)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {waste.length > 0 ? (
        <ul className="soc-w2a-waste">
          {waste.map((row) => (
            <li key={row.locationId}>
              <span>{row.locationId}</span>
              <strong>收运 {formatNumber(row.collected, 2)}</strong>
              <strong>处理 {formatNumber(row.processed, 2)}</strong>
            </li>
          ))}
        </ul>
      ) : null}
    </article>
  );
}

function VisitorsCard({ w2a, currency }: { w2a: SocietyW2a; currency: string }) {
  const rows = visitorRows(w2a);
  if (rows.length === 0) return <EmptyNote>这份文档没有在镇非居民记录。</EmptyNote>;
  return (
    <article className="soc-card">
      <SectionTitle
        eyebrow="W2A VISITORS"
        title="在镇非居民与边界消费"
        note="过客不入选民与人口；镇内消费按记录金额列出，离镇余款留在边界钱包。"
      />
      <table className="soc-w2a-table">
        <thead>
          <tr>
            <th scope="col">过客</th>
            <th scope="col">到访 / 离镇</th>
            <th scope="col">镇内成交</th>
            <th scope="col">消费</th>
            <th scope="col">离镇余款</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.visitorId}>
              <th scope="row">{row.visitorId}</th>
              <td>
                {row.arrived ? '到访' : '—'} / {row.departed ? '离镇' : '在镇'}
              </td>
              <td className="soc-num">{formatNumber(row.trades)}</td>
              <td className="soc-num">{formatAmount(row.spending, currency)}</td>
              <td className="soc-num">
                {row.leftover === undefined ? '—' : formatAmount(row.leftover, currency)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </article>
  );
}

export function W2aLayer({ layer, w2a, currency }: W2aLayerProps) {
  if (layer === 'districts')
    return (
      <div className="soc-w2a">
        <MetricsCard w2a={w2a} currency={currency} />
        <DistrictsCard w2a={w2a} />
      </div>
    );
  if (layer === 'builtStock') return <BuiltStockCard w2a={w2a} />;
  if (layer === 'population') return <PopulationCard w2a={w2a} />;
  if (layer === 'utilities') return <UtilitiesCard w2a={w2a} currency={currency} />;
  if (layer === 'environment') return <EnvironmentCard w2a={w2a} />;
  if (layer === 'visitors') return <VisitorsCard w2a={w2a} currency={currency} />;
  return null;
}
