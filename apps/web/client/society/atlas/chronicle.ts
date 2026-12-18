import type { AtlasFact, TownAtlas } from '@aivilization/observability';
import { formatAmount, simClock } from '../logic/format';
import { firmName, nameless, parcelName, placeName } from './labels';
import type { Selection } from './layout';

export const growth = ['出生', '去世', '新来', '新房', '新店'] as const;
export type Topic =
  | (typeof growth)[number]
  | '民意'
  | '参选'
  | '公报'
  | '抚养'
  | '求购'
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
const useNames: Record<string, string> = {
  commercial: '商用楼',
  residential: '住宅',
  public: '公共建筑',
  industrial: '厂房',
  storage: '仓库',
  mixed: '商住楼',
};
export const buildingUse = (uses?: readonly string[]) =>
  uses?.length ? [...new Set(uses.map((u) => useNames[u] ?? u))].join(' / ') : '';
const serviceSteps: Record<string, string> = {
  open: '已开单',
  accepted: '已接单',
  'in-progress': '正在履行',
  fulfilled: '已履约',
  confirmed: '已确认',
  cancelled: '已取消',
  disputed: '有争议',
  expired: '已过期',
};
const services: Record<string, string> = {
  build: '盖房',
  'restore-durability': '修理',
  renovate: '翻修',
  'add-floor': '加层',
  'change-use': '改建',
  demolish: '拆除',
  relocate: '货运',
  'knowledge-access': '授课',
  'use-right': '出租',
};
const assetKinds: Record<string, string> = {
  'durable-batch': '一批耐用品',
  building: '一栋房子',
  property: '一处房产',
  equipment: '一台设备',
  room: '一间房',
  space: '一处场地',
};
const causes = { 'old-age': '年老', illness: '疾病', starvation: '饥饿', exhaustion: '体力耗尽' };
const person = (id: string): Selection => ({ kind: 'person', id });
const site = (id: string): Selection => ({ kind: 'site', id });

/** Use only the requested prefix, never the scrubber's full index. Short labels describe
 * unnamed residents by recorded relationships, without assigning them fictional names. */
export function chronicle(data: TownAtlas) {
  const stories: Story[] = [];
  const names = new Map<string, string>();
  for (const p of data.people) if (p.displayName) names.set(p.residentId, p.displayName);
  // A migrant cohort serial is not a name: the record gives their trade only.
  const trades = new Map<string, string | undefined>();
  for (const frame of data.keyframes)
    for (const fact of frame.facts ?? []) {
      if (fact.kind === 'death' && fact.name !== fact.id) names.set(fact.id, fact.name);
      if (fact.kind === 'migrant') trades.set(fact.id, fact.occupation);
    }
  const roles = new Map<string, string[]>();
  const badge = (id: string, label: string) => roles.set(id, [...(roles.get(id) ?? []), label]);
  const firms = new Map(
    data.sites.flatMap((s) => s.firms.map((f) => [f.id, { firm: f, site: s }] as const)),
  );
  const name = (id: string, unnamed = nameless(trades.get(id))) =>
    names.get(id) ?? firms.get(id)?.firm.name ?? unnamed;
  const firm = (id: string) => firms.get(id)?.firm.name ?? firmName(data, id);
  const address = (id: string) => placeName(data, id);
  const lot = (id: string) => parcelName(data.map, id);
  const money = (n: number) => formatAmount(n, data.overview.currency);
  const additions = new Set<string>();
  const pregnancies = new Map<string, string>();
  const bills = new Map<
    string,
    (Extract<AtlasFact, { kind: 'bills' }> & { at: number; commit: number })[]
  >();
  const products = new Map<
    string,
    { label: string; author: string; story: Story; sales: number }
  >();
  const trials = new Map<string, Extract<AtlasFact, { kind: 'trial' }>>();
  const item = (key: string) =>
    products.get(key)?.label ?? (key.startsWith('pd:') ? '试制品' : key);
  const prototypes = new Map<string, string>();
  const inventoryLabel = (key: string) => products.get(key)?.label ?? prototypes.get(key) ?? key;
  const featured = new Set<Story>();
  let bulletin: Story | undefined;
  let intervened = false;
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
      if (fact.kind === 'bulletin') {
        add('公报', `第 ${fact.period} 期统计公报发布。`, site('institution:bank'));
        bulletin = stories.at(-1);
        intervened = false;
        continue;
      }
      if (fact.kind === 'election') {
        add(
          '民意',
          fact.id
            ? `${name(fact.id)}以 ${fact.votes} 票当选${fact.title}，共 ${fact.valid} 张有效票。`
            : `${fact.title}选举结束，本轮无人当选。`,
          fact.id ? person(fact.id) : site('place:county-office'),
        );
        continue;
      }
      const id = fact.id;
      const who = person(id);
      switch (fact.kind) {
        case 'birth': {
          const parents = fact.parents.map((p) => name(p));
          if (fact.pregnancyId) pregnancies.delete(fact.pregnancyId);
          if (!names.has(id)) names.set(id, parents.length ? parents[0] + '家的孩子' : '新生儿');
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
        case 'support':
          add(
            '抚养',
            `${name(id)}为${name(fact.ward, '孩子')}${fact.paid ? '支付' : '欠下'}抚养费 ${money(fact.amount)}。`,
            who,
            fact.ward,
          );
          break;
        case 'candidate':
          add('参选', `${name(id)}${fact.withdrawn ? '退出' : '报名参加'}${fact.title}竞选。`, who);
          break;
        case 'proposal': {
          const result = {
            voting: fact.ballotOpen ? '联名达标，进入全户表决' : '联名征集中',
            approved: '表决通过，等待执行',
            executed: '表决通过，已经执行',
            withdrawn: '提案已撤回',
            rejected: fact.ballotOpen ? '表决未通过' : '联名未达标，提案未通过',
            invalidated: '决定已撤销',
          }[fact.status];
          add(
            '民意',
            `${name(id)}提议${fact.subject}${fact.holder ? name(fact.holder) : ''}，${result}（支持 ${fact.signed} 户，联名门槛 ${fact.needed} 户）。`,
            who,
            ...(fact.holder ? [fact.holder] : []),
          );
          break;
        }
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
          if (fact.kind === 'construction' && fact.buildingId) {
            add(
              '建设',
              `${name(id)}${fact.principal && fact.principal !== id ? '替' + name(fact.principal) : ''}开工盖房。`,
              site('stock:' + fact.buildingId),
              fact.parcel,
              id,
              ...(fact.principal ? [fact.principal] : []),
            );
            break;
          }
          const action = {
            grant: '拿到了',
            permit: '拿到了开发许可，地块在',
            construction: '开工建设，地块在',
          }[fact.kind];
          add(
            '建设',
            name(id) +
              action +
              lot(fact.parcel) +
              (fact.price !== undefined ? '，地价 ' + money(fact.price) : '') +
              '。',
            firms.has(id) ? site(firms.get(id)!.site.id) : who,
            fact.parcel,
          );
          break;
        }
        case 'demand':
          add(
            '求购',
            `${name(id)}公开求购${fact.item ? item(fact.item) : '符合用途的货品或服务'} × ${fact.quantity}${fact.total !== undefined ? '，总预算 ' + money(fact.total) : ''}${fact.unit !== undefined ? '，单价上限 ' + money(fact.unit) : ''}。`,
            who,
          );
          break;
        case 'trial': {
          if (fact.trialId) trials.set(fact.trialId, fact);
          if (fact.displayName && fact.outcome !== 'failed') {
            const old = prototypes.get(fact.definitionId);
            prototypes.set(
              fact.definitionId,
              old && old !== fact.displayName ? '未登记试制品' : fact.displayName,
            );
          }
          const inputs = fact.inputs?.map(item).join('、');
          const outcome =
            fact.outcome === 'failed'
              ? '没做成'
              : fact.outcome === 'degraded'
                ? '成品有瑕疵'
                : '做成了';
          add(
            '工艺',
            `${name(id)}${inputs ? '用' + inputs : ''}试做「${fact.displayName || '新工艺'}」，${outcome}。`,
            who,
          );
          break;
        }
        case 'product': {
          const trial = fact.trialId ? trials.get(fact.trialId) : undefined;
          const existing = products.get(fact.definitionId);
          if (fact.change === 'registered') {
            const origin =
              trial?.id === id &&
              trial.displayName === fact.displayName &&
              trial.outcome === 'success'
                ? name(id) + '试做成功，登记了新产品'
                : trial
                  ? `${name(trial.id)}试做的「${trial.displayName || '新工艺'}」由${name(id)}登记，取名`
                  : `${name(id)}登记了新产品`;
            add(
              '工艺',
              origin + '「' + fact.displayName + '」。',
              who,
              ...(trial ? [trial.id] : []),
            );
            featured.add(stories.at(-1)!);
            products.set(fact.definitionId, {
              author: id,
              label: fact.displayName,
              story: stories.at(-1)!,
              sales: 0,
            });
          } else if (fact.change === 'relabeled') {
            add(
              '工艺',
              `${name(id)}把「${item(fact.definitionId)}」改名为「${fact.displayName}」。`,
              who,
            );
            if (existing) existing.label = fact.displayName;
          } else
            add(
              '工艺',
              `${name(id)}登记「${item(fact.definitionId)}」未通过${fact.reason === 'product:duplicate' ? '，已有同类登记' : ''}。`,
              who,
            );
          break;
        }
        case 'sale': {
          const product = products.get(fact.definitionId);
          if (!product) break;
          const buyer = fact.firm ? firms.get(fact.firm) : undefined;
          product.sales++;
          add(
            '工艺',
            `${fact.firm ? firm(fact.firm) : name(id)}买了${name(product.author)}登记的「${product.label}」 × ${fact.quantity}。`,
            buyer ? site(buyer.site.id) : who,
            product.author,
          );
          break;
        }
        case 'service': {
          const service = services[fact.effect ?? fact.status ?? ''];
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
                ? fact.assetKind === 'parcel'
                  ? lot(fact.assetId)
                  : (assetKinds[fact.assetKind ?? ''] ?? '一处场地')
                : '场地';
          const placeLink = fact.locationId === undefined ? [] : ['place:' + fact.locationId];
          switch (fact.change) {
            case 'offer-published':
              add(
                '服务',
                `${name(subject)}发布了${fact.status === 'use-right' ? assetName + '的使用权出租' : (service ?? '服务') + '报价'}${fact.amountCents === undefined ? '' : `，要价 ${money(fact.amountCents)}`}。`,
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
                          : (serviceSteps[fact.status ?? ''] ?? '有了新进展');
              add(
                '服务',
                `${name(customer ?? id)}与${name(provider ?? id)}的一笔${service ?? ''}服务订单${action}${fact.amountCents === undefined ? '' : `，金额 ${money(fact.amountCents)}`}。`,
                person(customer ?? id),
                ...relatedPeople,
              );
              break;
            }
            case 'use-right-granted':
              add(
                '服务',
                `${name(customer ?? id)}从${name(provider ?? id)}租到了${assetName}的使用权${fact.to === undefined ? '' : `，租到第 ${simClock(fact.to).day + 1} 天`}。`,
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
                `${name(provider ?? id)}修好了一台设备${fact.quantity === undefined ? '' : `，恢复 ${fact.quantity} 耐久`}。`,
                who,
                ...relatedPeople,
              );
              break;
            case 'equipment-worn':
              add(
                '服务',
                `一台设备在施工/服务中磨损了${fact.quantity === undefined ? '' : ` ${fact.quantity} 耐久`}。`,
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
            s.kind === 'bank'
              ? `存款年利率 ${(s.depositBps / 100).toFixed(2)}%，贷款年利率 ${(s.loanBps / 100).toFixed(2)}%，准备金率 ${Number((s.reserve * 100).toFixed(2))}%`
              : s.kind === 'aid'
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
                    : `${firm(s.firm)}的${s.commodity}价范围为每单位 ${money(s.min)} 至 ${money(s.max)}`;
          const afterReport = bulletin && fact.title === '镇长';
          if (afterReport && s.kind === 'bank') intervened = true;
          add(
            afterReport ? '公报' : '镇务',
            (afterReport ? '公报发布后，' : '') +
              actor +
              (fact.pending ? '发布公示，' : '的决定已生效，') +
              action +
              '。',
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
            c.residential || c.buildingId ? '新房' : '建设',
            (owner
              ? owner +
                (c.principal && c.principal !== c.owner ? '替' + name(c.principal) : '') +
                '建的'
              : '') +
              (buildingUse(c.uses) || c.name) +
              (c.buildingId ? '落成了。' : '出现在地图上。'),
            site(c.id),
            ...(c.parcel ? [c.parcel] : []),
            ...(c.principal ? [c.principal] : []),
            ...(c.owner ? [c.owner] : []),
          );
      }
    }
  }
  for (const product of products.values())
    product.story.text += product.sales
      ? `截至当前，已有 ${product.sales} 笔完成订单。`
      : '截至当前，未见完成订单。';
  if (bulletin && !intervened) bulletin.text += '截至当前，未见镇长公示或实施银行调息。';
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
    '新房',
    '民意',
    '工艺',
    '公报',
    '出生',
    '新店',
    '新来',
    '镇务',
    '参选',
    '求购',
    '服务',
    '水电',
    '孕讯',
    '去世',
    '建设',
    '务工',
    '抚养',
    '出行',
  ];
  // Give each beat one headline before filling empty columns from the remaining stories.
  const leads = order.flatMap((topic) => {
    const rows = daily.filter((s) => s.topic === topic);
    if (topic === '工艺') {
      const registrations = rows.filter((s) => featured.has(s));
      if (registrations.length) return registrations.slice(-1);
    }
    return rows.slice(-1);
  });
  const highlights = [...leads, ...daily.filter((s) => !leads.includes(s)).reverse()].slice(0, 5);
  return {
    roles,
    name: (id: string) => name(id),
    inventoryLabel,
    counts,
    bills,
    stories,
    daily,
    highlights,
    today,
    additions,
  };
}
