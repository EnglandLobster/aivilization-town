import type { AtlasFact, TownAtlas } from '@aivilization/observability';
import { formatAmount, simClock } from '../logic/format';
import type { Selection } from './layout';

export const growth = ['出生', '去世', '新来', '新房', '新店'] as const;
export type Topic =
  | (typeof growth)[number]
  | '镇务'
  | '工艺'
  | '水电'
  | '孕讯'
  | '务工'
  | '服务'
  | '建设'
  | '出行';
export type Story = {
  at: number;
  commit: number;
  topic: Topic;
  text: string;
  target: Selection;
  related: string[];
};
export type Chronicle = ReturnType<typeof chronicle>;
const causes = { 'old-age': '年老', illness: '疾病', starvation: '饥饿', exhaustion: '体力耗尽' };
const person = (id: string): Selection => ({ kind: 'person', id });
const site = (id: string): Selection => ({ kind: 'site', id });

/** Use only the requested prefix, never the scrubber's full index. Short labels describe
 * unnamed residents by recorded relationships, without assigning them fictional names. */
export function chronicle(data: TownAtlas) {
  const stories: Story[] = [];
  const names = new Map(data.people.map((p) => [p.residentId, p.displayName ?? p.residentId]));
  for (const frame of data.keyframes)
    for (const fact of frame.facts ?? []) {
      if (fact.kind === 'death') names.set(fact.id, fact.name);
    }
  const roles = new Map<string, string[]>();
  const badge = (id: string, label: string) => roles.set(id, [...(roles.get(id) ?? []), label]);
  const name = (id: string) => names.get(id) ?? id;
  const firms = new Map(
    data.sites.flatMap((s) => s.firms.map((f) => [f.id, { firm: f, site: s }] as const)),
  );
  const address = (id: string) => data.sites.find((s) => s.id === 'place:' + id)?.name ?? id;
  const money = (n: number) => formatAmount(n, data.overview.currency);
  const additions = new Set<string>();
  const pregnancies = new Map<string, string>();
  const bills = new Map<
    string,
    (Extract<AtlasFact, { kind: 'bills' }> & { at: number; commit: number })[]
  >();
  const today = simClock(data.at).day;
  const counts = { 出生: 0, 去世: 0, 新来: 0, 新房: 0, 新店: 0 };
  const journeys = new Map<string, { at: number; commit: number; count: number }>();
  for (const p of data.people) if (p.office) badge(p.residentId, p.office);
  for (const frame of data.keyframes) {
    const { at, commit } = frame;
    if (simClock(at).day === today)
      for (const id of frame.departures ?? []) {
        const day = journeys.get(id) ?? { at, commit, count: 0 };
        day.count++;
        journeys.set(id, day);
      }
    if (!frame.facts && !frame.changes) continue;
    const add = (topic: Topic, text: string, target: Selection, ...related: string[]) => {
      stories.push({ at, commit, topic, text, target, related });
      if (topic in counts) counts[topic as keyof typeof counts]++;
    };
    for (const fact of frame.facts ?? []) {
      if (fact.kind === 'bills') {
        const f = firms.get(fact.firm);
        const rows = bills.get(fact.firm) ?? [];
        rows.push({ ...fact, at, commit });
        bills.set(fact.firm, rows);
        if (f)
          add(
            '水电',
            fact.count
              ? `${f.firm.name}收到 ${fact.count} 笔${fact.commodity}费，合计 ${money(fact.paid)}。`
              : `${f.firm.name}有 ${money(fact.unpaid)} ${fact.commodity}费未收。`,
            site(f.site.id),
          );
        continue;
      }
      const id = fact.id;
      const who = person(id);
      switch (fact.kind) {
        case 'birth': {
          const parents = fact.parents.map(name);
          if (fact.pregnancyId) pregnancies.delete(fact.pregnancyId);
          if (name(id) === id) names.set(id, parents.length ? parents[0] + '家的孩子' : '新生儿');
          badge(id, simClock(at).day === today ? '今天出生' : `第 ${simClock(at).day + 1} 天出生`);
          add(
            '出生',
            parents.length ? parents.join('和') + '家添了一个孩子。' : name(id) + '出生了。',
            who,
            ...fact.parents,
          );
          break;
        }
        case 'pregnancy':
          pregnancies.set(fact.pregnancyId, id);
          add('孕讯', `${name(id)}怀孕了，预产期在第 ${simClock(fact.dueAt).day + 1} 天。`, who);
          break;
        case 'death':
          add('去世', name(id) + '因' + causes[fact.cause] + '去世了。', who);
          break;
        case 'migrant':
          if (name(id) === id) {
            const suffix = id.split('-').at(-1);
            names.set(id, (fact.occupation ?? '务工者') + '（' + (suffix || id) + '）');
          }
          add('务工', name(id) + '来到镇上务工。', who);
          break;
        case 'hired':
          add(
            '务工',
            name(fact.employer) +
              '雇了' +
              name(id) +
              (fact.wage === undefined ? '' : '，日薪 ' + money(fact.wage)) +
              '。',
            who,
            fact.employer,
          );
          break;
        case 'rented':
          add(
            '务工',
            name(id) + '在' + address(fact.location) + '租了房，月租 ' + money(fact.rent) + '。',
            who,
            'place:' + fact.location,
          );
          break;
        case 'naturalized':
          badge(id, '新入籍');
          add(
            '新来',
            name(id) +
              (fact.days === undefined ? '' : '在镇上住了 ' + fact.days + ' 天，') +
              '正式入籍了。',
            who,
          );
          break;
        case 'office':
          add(
            '镇务',
            fact.appointed
              ? '上级任命' + name(id) + '担任' + fact.title + '。'
              : name(id) + '就任' + fact.title + '。',
            who,
          );
          break;
        case 'petition':
          add(
            '镇务',
            name(id) +
              '向' +
              fact.title +
              name(fact.official) +
              '反映了「' +
              fact.topic +
              '」问题。',
            who,
            fact.official,
          );
          break;
        case 'answer':
          add(
            '镇务',
            fact.title +
              name(fact.official) +
              '答复了' +
              name(id) +
              '关于「' +
              fact.topic +
              '」的信访。',
            person(fact.official),
            id,
          );
          break;
        case 'grant':
        case 'permit':
        case 'construction': {
          const action = {
            grant: '拿到了地块',
            permit: '拿到了开发许可，地块为',
            construction: '开工建设，地块为',
          }[fact.kind];
          add(
            '建设',
            name(id) + action + ' ' + fact.parcel + '。',
            firms.has(id) ? site(firms.get(id)!.site.id) : who,
            fact.parcel,
          );
          break;
        }
        case 'trial':
          add(
            '工艺',
            `${name(id)}试做了 ${fact.methodId}，${
              fact.outcome === 'failed'
                ? '这回没做成'
                : fact.outcome === 'degraded'
                  ? '做出来不太理想'
                  : '做成了'
            }${fact.quantity > 0 ? `，得了 ${fact.quantity} 件` : ''}。`,
            who,
          );
          break;
        case 'product':
          add(
            '工艺',
            fact.change === 'registered'
              ? `${name(id)}登记了新产品「${fact.displayName}」。`
              : fact.change === 'refused'
                ? `${name(id)}登记产品「${fact.displayName}」被拒（${fact.reason ?? '不符合规律'}）。`
                : `${name(id)}把产品改名为「${fact.displayName}」。`,
            who,
          );
          break;
        case 'service': {
          const customer = fact.customerId ?? fact.actorId;
          const provider = fact.providerId;
          const subject = customer ?? provider ?? id;
          const subjectTarget = person(subject);
          const relatedPeople = [customer, provider, fact.actorId].filter(
            (value): value is string => value !== undefined && value !== subject,
          );
          const assetName =
            fact.locationId !== undefined
              ? address(fact.locationId)
              : fact.assetId !== undefined
                ? fact.assetId
                : '场地';
          const placeLink = fact.locationId === undefined ? [] : ['place:' + fact.locationId];
          switch (fact.change) {
            case 'offer-published':
              add(
                '服务',
                `${name(subject)}发布了${assetName}的使用权出租${fact.amountCents === undefined ? '' : `，要价 ${money(fact.amountCents)}`}。`,
                subjectTarget,
                ...relatedPeople,
                ...placeLink,
              );
              break;
            case 'order-changed': {
              const action =
                fact.orderChange === 'fulfilled'
                  ? '成交了'
                  : fact.orderChange === 'confirmed'
                    ? '确认完成了'
                    : fact.orderChange === 'expired'
                      ? '过期了'
                      : fact.orderChange === 'cancelled'
                        ? '取消了'
                        : fact.orderChange === 'disputed'
                          ? '有争议了'
                          : `状态变为 ${fact.status ?? '新状态'}`;
              add(
                '服务',
                `${name(customer ?? id)}与${name(provider ?? fact.orderId ?? id)}的一笔服务订单${action}${fact.amountCents === undefined ? '' : `，金额 ${money(fact.amountCents)}`}。`,
                person(customer ?? id),
                ...relatedPeople,
              );
              break;
            }
            case 'use-right-granted':
              add(
                '服务',
                `${name(customer ?? id)}从${name(provider ?? fact.orderId ?? id)}租到了${assetName}的使用权${fact.to === undefined ? '' : `，租到第 ${simClock(fact.to).day + 1} 天`}。`,
                person(customer ?? id),
                ...relatedPeople,
                ...placeLink,
              );
              break;
            case 'use-right-expired':
              add(
                '服务',
                `${name(customer ?? id)}租的${assetName}到期了。`,
                person(customer ?? id),
                ...relatedPeople,
              );
              break;
            case 'used':
              add(
                '服务',
                `${name(fact.actorId ?? id)}使用了租来的${assetName}。`,
                person(fact.actorId ?? id),
                ...relatedPeople,
              );
              break;
            case 'occupied':
              add(
                '服务',
                `${name(provider ?? id)}在${assetName}开始授课并占用了场地。`,
                person(provider ?? id),
                ...relatedPeople,
                ...placeLink,
              );
              break;
            case 'shipment-started':
              add(
                '服务',
                `${name(provider ?? id)}承接了${name(customer ?? id)}的货运，从${assetName}出发。`,
                person(provider ?? id),
                ...relatedPeople,
                ...placeLink,
              );
              break;
            case 'shipment-delivered':
              add(
                '服务',
                `一批托运货物送达${assetName}。`,
                person(provider ?? customer ?? id),
                ...relatedPeople,
                ...placeLink,
              );
              break;
            case 'equipment-restored':
              add(
                '服务',
                `设备 ${fact.assetId ?? id} 被修好了${fact.quantity === undefined ? '' : `，恢复 ${fact.quantity} 耐久`}。`,
                who,
                ...relatedPeople,
              );
              break;
            case 'equipment-worn':
              add(
                '服务',
                `设备 ${fact.assetId ?? id} 在施工/服务中磨损了${fact.quantity === undefined ? '' : ` ${fact.quantity} 耐久`}。`,
                who,
                ...relatedPeople,
              );
              break;
          }
          break;
        }
        case 'relief':
          add('镇务', `镇上向 ${fact.count} 人发放了 ${money(fact.amount)} 救济金。`, who);
          break;
        case 'policy': {
          const s = fact.setting;
          const actor = fact.title + name(id);
          const action =
            s.kind === 'aid'
              ? s.amount
                ? '救济标准为每人 ' + money(s.amount)
                : '暂停救济'
              : s.kind === 'payment'
                ? '向' + name(s.recipient) + '拨付 ' + money(s.amount)
                : s.kind === 'jobs'
                  ? '调整公益岗招聘名额' +
                    Object.entries(s.quotas)
                      .map(([job, n]) => `，${job}每轮 ${n} 人`)
                      .join('')
                  : `${firms.get(s.firm)?.firm.name ?? s.firm}的${s.commodity}价范围为每单位 ${money(s.min)} 至 ${money(s.max)}`;
          add(
            '镇务',
            actor + (fact.pending ? '发布公示，' : '的决定已生效，') + action + '。',
            who,
            ...(s.kind === 'utility'
              ? [firms.get(s.firm)?.site.id ?? s.firm]
              : s.kind === 'payment'
                ? [s.recipient]
                : []),
          );
          break;
        }
      }
    }
    for (const c of frame.changes ?? []) {
      if (c.kind === 'resident') {
        if (
          !frame.facts?.some(
            (f) => (f.kind === 'naturalized' || f.kind === 'birth') && f.id === c.id,
          )
        ) {
          badge(c.id, '新居民');
          add('新来', c.name + '成为镇上的居民。', person(c.id));
        }
      } else {
        additions.add(c.id);
        const owner = c.owner ? name(c.owner) : '';
        if (c.kind === 'shop')
          add(
            '新店',
            owner ? owner + '开了一家新店，叫「' + c.name + '」。' : c.name + '开张了。',
            site(c.id),
            ...(c.owner ? [c.owner] : []),
          );
        else
          add(
            c.residential ? '新房' : '建设',
            (owner ? owner + '建的' : '') + c.name + (c.buildingId ? '落成了。' : '出现在地图上。'),
            site(c.id),
            ...(c.owner ? [c.owner] : []),
          );
      }
    }
  }
  for (const id of pregnancies.values()) badge(id, '怀孕记录');
  const daily = stories.filter((s) => simClock(s.at).day === today);
  const traveller = [...journeys].sort((a, b) => b[1].count - a[1].count)[0];
  if (traveller) {
    const [id, { at, commit, count }] = traveller;
    daily.push({
      at,
      commit,
      topic: '出行',
      text: `${name(id)}今天已经出发 ${count} 次，点这里回看第一次出门。`,
      target: person(id),
      related: [],
    });
  }
  const order: Topic[] = [
    '出生',
    '新店',
    '新房',
    '新来',
    '镇务',
    '工艺',
    '服务',
    '水电',
    '孕讯',
    '去世',
    '建设',
    '务工',
    '出行',
  ];
  // Give each beat one headline before filling empty columns from the remaining stories.
  const leads = order.flatMap((topic) => daily.filter((s) => s.topic === topic).slice(-1));
  const highlights = [...leads, ...daily.filter((s) => !leads.includes(s)).reverse()].slice(0, 5);
  return { roles, name, counts, bills, stories, daily, highlights, today, additions };
}
