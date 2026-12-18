import type { AtlasEntry, AtlasMoment } from '@aivilization/observability';
import { simClock, formatDuration, formatAmount } from '../logic/format';
import { nameOf } from './county/model';

export function dates(frames: readonly AtlasMoment[], day: number) {
  const indexes = frames.map((f) => simClock(f.at).day + 1);
  return {
    prev: indexes.lastIndexOf(day - 1),
    end: indexes.lastIndexOf(day),
    next: indexes.lastIndexOf(day + 1),
  };
}
export function partner(entry: AtlasEntry, id: string) {
  return entry.resident === id ? entry.other : entry.other === id ? entry.resident : undefined;
}
export function describe(
  e: AtlasEntry,
  id: string,
  place: (id: string) => string,
  name: (id: string) => string,
  item: (key: string) => string,
  currency: string,
) {
  const other = partner(e, id);
  const where = e.location ? place(e.location) : '未知';
  const duration = e.durationMs === undefined ? '时长未知' : ' ' + formatDuration(e.durationMs);
  const goods = (e.item ? item(e.item) : '未知') + ' × ' + (e.quantity ?? '未知');
  const label = (title: string, detail: string) => ({ title, detail });
  switch (e.kind) {
    case 'depart':
      return label('从' + where + '出发', '前往' + (e.destination ? place(e.destination) : '未知'));
    case 'arrive':
      return label('抵达', where);
    case 'talk':
      return label('与' + (other ? name(other) : '未知') + '当面交谈', where);
    case 'work':
    case 'rest': {
      const work = e.kind === 'work';
      return label(
        e.phase === 'start'
          ? work
            ? '开始工作'
            : '开始休息'
          : (work ? '工作' : '休息') + duration + (e.phase === 'interrupted' ? ' · 中断' : ''),
        where,
      );
    }
    case 'buy':
    case 'sell':
      return label(
        (e.kind === 'buy' && e.resident === id ? '买入' : '售出') + goods,
        (e.amount === undefined ? '金额未知' : formatAmount(e.amount, currency)) +
          (other ? ' · ' + name(other) : ''),
      );
    case 'meal':
      return label('用餐', goods);
    case 'move':
      return label('变更住所', where);
    case 'enterTown':
    case 'leaveTown':
      return label(
        e.kind === 'enterTown' ? '到镇' : '离镇',
        e.townFrom && e.townTo ? nameOf(e.townFrom) + ' → ' + nameOf(e.townTo) : where,
      );
    case 'naturalize':
      return label('入籍', where);
    case 'death':
      return label('去世', '');
    case 'birth':
      return label('出生', '');
    case 'open':
      return label('开业', where);
    default:
      return label(
        { grant: '取得土地', permit: '获批建设', build: '开工', complete: '竣工' }[e.kind],
        e.parcel ? place('parcel:' + e.parcel) : '未知',
      );
  }
}
