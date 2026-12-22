import type {
  AtlasEntry,
  AtlasFlow,
  AtlasOccupant,
  AtlasParty,
  AtlasStreet,
  TownAtlas,
} from '@aivilization/observability';
import { formatAmount, simClock } from '../logic/format';
import { nameOf } from './county/model';
import { firmName, nameless } from './labels';

export type StreetLayer = AtlasStreet['layer'];
export const streetLayers = ['homes', 'shops', 'money'] as const;
export const isStreet = (layer: string): layer is StreetLayer =>
  (streetLayers as readonly string[]).includes(layer);
export const layerTitle: Record<StreetLayer, string> = {
  homes: '谁住进来',
  shops: '谁来做买卖',
  money: '钱花到哪',
};
export const scopeTitle: Record<AtlasFlow['scope'], string> = {
  town: '镇内',
  neighbour: '邻镇',
  outside: '县外',
};

const reasons: Record<string, string> = {
  'orders.buy-now': '当场成交',
  'offers.take-own': '店主自家取货',
  'payments.transfer': '转账',
  'resident-earned-labor-payment': '工钱',
  'public-labor-earned-net': '公共岗位工钱',
  'public-labor-reserve': '公共岗位预留',
  'public-labor-unearned-refund': '公共岗位退回',
  'resident-study-earned-public': '学习补贴',
  'resident-study-reserve-public': '学习补贴预留',
  'external-trade-import': '从县外进货',
  'external-trade-export': '卖到县外',
  'pension-transfer': '养老金',
  'clinic-fee': '诊费',
  'agreement-filing-fee': '约定登记费',
  'agreement-agreement-leg': '按约定付款',
  'agreement-obligation': '按约定付款',
  'cross-district-transit-fare': '车费',
  'public-office-salary': '公职薪水',
  'land-lease-rent': '地租',
  'nonresident-rent': '外来务工房租',
  'inter-town-escrow': '邻镇货款（托管）',
  'inter-town-freight': '跨镇运费',
  'inter-town-settlement': '邻镇货款到账',
  'travel-cash': '随身带的钱',
  'travel-fare': '客运车费',
  'agreement-case': '案件费用',
  'bundle-sale': '套餐成交',
  'personal-cash-preserved-on-departure': '离镇时留下的现金',
  'custody-deposit': '托管押金',
  'naturalization-capital-transfer': '入籍带入的钱',
};
export function reasonLabel(reason: string) {
  if (reasons[reason]) return reasons[reason];
  if (reason.startsWith('land-grant:')) return '买地';
  if (reason.startsWith('utility-bill:')) return reason.slice(13) + '费';
  if (reason.startsWith('state-owned-subsidy:')) return '国营补贴';
  return '其他记账';
}

export type Names = {
  name: (id: string) => string;
  firm: (id: string) => string;
};
export function namesOf(data: TownAtlas, name: (id: string) => string): Names {
  const firms = new Map(data.sites.flatMap((s) => s.firms).map((f) => [f.id, f.name]));
  return { name, firm: (id) => firms.get(id) ?? firmName(data, id) };
}

export function partyName(p: AtlasParty, names: Names): string {
  switch (p.kind) {
    case 'resident':
      return names.name(p.id);
    case 'firm':
      return names.firm(p.id);
    case 'migrant': {
      // The chronicle names a migrant by trade when it saw them arrive; the serial is not a name.
      const known = names.name(p.id);
      return known === nameless() ? '外来务工者' : known;
    }
    case 'public':
      return p.id.startsWith('treasury')
        ? '镇财政'
        : p.id.includes('public-labor')
          ? '镇公共岗位'
          : p.id.includes('land-fund')
            ? '土地基金'
            : p.id.startsWith('estate')
              ? '遗产账户'
              : p.id.startsWith('collective')
                ? '集体账户'
                : '公共账户';
    case 'bank':
      return '银行';
    case 'neighbour':
      return p.town ? nameOf(p.town) : '县内客货运';
    case 'outside':
      return '县外';
    default:
      return '未知';
  }
}

export function originText(o: AtlasOccupant, place: (id: string) => string) {
  const when = o.since ? simClock(o.since.at).label + ' ' : '';
  switch (o.origin.kind) {
    case 'founding':
      return '开镇时就住这里';
    case 'unseen':
      return '住在这里，未见搬入记录';
    case 'birth':
      return when + '在这里出生';
    case 'address':
      return when + '从' + (o.origin.location ? place(o.origin.location) : '未知住处') + '搬来';
    case 'town':
      return when + '从' + (o.origin.town ? nameOf(o.origin.town) : '外镇') + '迁来定居';
    case 'county-outside':
      return when + (o.kind === 'migrant' ? '县外来务工，租住' : '从县外来');
  }
}

/** A move-in on the shown day is news; older ones are the street's standing state. */
export function movedToday(o: AtlasOccupant, day: number) {
  return !!o.since && simClock(o.since.at).day + 1 === day;
}

export const money = (n: number) => formatAmount(n) + ' 元';

/** The parcel's own story, in the order the log committed it. */
export function lotLabel(
  e: AtlasEntry,
  place: (id: string) => string,
  here: (location?: string) => boolean,
) {
  switch (e.kind) {
    case 'grant':
      return '取得土地' + (e.amount !== undefined ? ' · ' + money(e.amount) : '');
    case 'permit':
      return '获批建设';
    case 'build':
      return '开工';
    case 'complete':
      return '竣工，取得门牌';
    case 'move':
      return here(e.location)
        ? e.from
          ? '从' + place(e.from) + '搬进来'
          : '搬进来'
        : '搬走' + (e.location ? '，去' + place(e.location) : '');
    case 'open':
      return '开业';
    case 'enterTown':
      return e.stay === 'settle' ? '外镇迁来，落户这里' : '到镇';
    case 'naturalize':
      return '入籍，登记住这里';
    case 'arrive':
      return '到达';
    case 'depart':
      return '离开';
    case 'buy':
    case 'sell':
      return '成交';
    default:
      return e.kind;
  }
}
