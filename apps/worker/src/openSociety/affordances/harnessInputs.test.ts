import { describe, expect, test } from 'vitest';
import { ToolRefusal } from '../arguments';
import { resolvePlaceWritten } from '../body/bodyIntent';
import { readCents, readQuantity, readTime } from '../units/humanUnits';
import { handleOf, resolveHandle, type Affordance } from './affordances';

const locations = {
  'county-grocery': { name: '日杂店' },
  'county-market': { name: '县城菜市场' },
  'county-supermarket': { name: '惠民超市' },
  'county-noodle-shop': { name: '陈记面馆' },
  'county-home-3': { name: '西街三号院' },
  'county-home-6': { name: '北巷六号院' },
  'county-clinic': { name: '镇卫生院' },
  'county-gate': { name: '镇口' },
  'county-office': { name: '镇人民政府' },
  'county-school': { name: '中心小学' },
  'county-middle': { name: '镇中学' },
};
const people = [
  {
    id: 'r1',
    displayName: '孙永强',
    locationId: 'county-supermarket',
    residenceLocationId: 'county-home-6',
  },
  {
    id: 'r2',
    displayName: '李明辉',
    locationId: 'county-noodle-shop',
    residenceLocationId: 'county-home-3',
  },
];

describe('wide place input for go', () => {
  test('IDs, ID with kind, names, shops, home numbers and resident places resolve', () => {
    expect(resolvePlaceWritten(locations, 'county-grocery', people)).toEqual({
      kind: 'match',
      id: 'county-grocery',
    });
    expect(resolvePlaceWritten(locations, 'county-grocery market', people)).toEqual({
      kind: 'match',
      id: 'county-grocery',
    });
    expect(resolvePlaceWritten(locations, 'county-grocery（market）', people)).toEqual({
      kind: 'match',
      id: 'county-grocery',
    });
    expect(resolvePlaceWritten(locations, '惠民超市', people)).toEqual({
      kind: 'match',
      id: 'county-supermarket',
    });
    expect(resolvePlaceWritten(locations, '面馆', people)).toEqual({
      kind: 'match',
      id: 'county-noodle-shop',
    });
    expect(resolvePlaceWritten(locations, '6号院', people)).toEqual({
      kind: 'match',
      id: 'county-home-6',
    });
    expect(resolvePlaceWritten(locations, 'home-3', people)).toEqual({
      kind: 'match',
      id: 'county-home-3',
    });
    expect(resolvePlaceWritten(locations, '孙永强', people)).toEqual({
      kind: 'match',
      id: 'county-supermarket',
    });
    expect(resolvePlaceWritten(locations, '孙永强家', people)).toEqual({
      kind: 'match',
      id: 'county-home-6',
    });
    expect(resolvePlaceWritten(locations, 'market', people)).toEqual({
      kind: 'match',
      id: 'county-market',
    });
    expect(resolvePlaceWritten(locations, '医院', people)).toEqual({
      kind: 'match',
      id: 'county-clinic',
    });
  });

  test('spoken names, decorated IDs resolve; ambiguity lists candidates instead of guessing', () => {
    expect(resolvePlaceWritten(locations, '学校', people)).toEqual({
      kind: 'match',
      id: 'county-school',
    });
    expect(resolvePlaceWritten(locations, '广场', people)).toEqual({
      kind: 'match',
      id: 'county-gate',
    });
    expect(resolvePlaceWritten(locations, 'county-plaza-1', people)).toEqual({
      kind: 'match',
      id: 'county-gate',
    });
    expect(resolvePlaceWritten(locations, 'county-townhall', people)).toEqual({
      kind: 'match',
      id: 'county-office',
    });
    const bank = resolvePlaceWritten(locations, '银行', people);
    expect(bank?.kind).toBe('unknown');
    expect(bank?.kind === 'unknown' ? bank.note : '').toContain('look app=银行');
    const multiple = resolvePlaceWritten(locations, '号院', people);
    expect(multiple?.kind).toBe('ambiguous');
    expect(multiple?.kind === 'ambiguous' ? multiple.ids : []).toEqual([
      'county-home-3',
      'county-home-6',
    ]);
    const twins = resolvePlaceWritten(locations, '同名', [
      {
        id: 'r3',
        displayName: '同名',
        locationId: 'county-supermarket',
        residenceLocationId: 'county-home-6',
        job: '店员',
      },
      {
        id: 'r4',
        displayName: '同名',
        locationId: 'county-noodle-shop',
        residenceLocationId: 'county-home-3',
        job: '厨师',
      },
    ]);
    expect(twins?.kind).toBe('ambiguous');
    expect(twins?.kind === 'ambiguous' ? twins.residents : []).toEqual([
      {
        id: 'r3',
        name: '同名',
        placeId: 'county-supermarket',
        place: '惠民超市（county-supermarket）',
        residence: '北巷六号院（county-home-6）',
        job: '店员',
      },
      {
        id: 'r4',
        name: '同名',
        placeId: 'county-noodle-shop',
        place: '陈记面馆（county-noodle-shop）',
        residence: '西街三号院（county-home-3）',
        job: '厨师',
      },
    ]);
    expect(twins?.kind === 'ambiguous' ? twins.note : '').toContain('r3');
    expect(twins?.kind === 'ambiguous' ? twins.note : '').toContain('厨师');
    const old = resolvePlaceWritten(locations, 'g2-r07', people);
    expect(old?.kind).toBe('unknown');
    expect(old?.kind === 'unknown' ? old.note : '').toContain('旧版居民编号');
  });
});

describe('wide number and time input', () => {
  test('money accepts commas, currency words and simple Chinese numerals', () => {
    expect(readCents('1,200 元')).toBe(120_000);
    expect(readCents('500 块')).toBe(50_000);
    expect(readCents('五百元')).toBe(50_000);
    expect(readCents('¥12.5')).toBe(1_250);
    expect(readCents(0)).toBeUndefined();
  });

  test('quantity accepts Chinese numerals and units', () => {
    expect(readQuantity('2 碗')).toBe(2);
    expect(readQuantity('1.5')).toBe(1.5);
    expect(readQuantity('三份')).toBe(3);
    expect(readQuantity('0')).toBeUndefined();
  });

  test('time accepts period words and trailing reminder text', () => {
    const day = 86_400_000;
    const at = 20 * 3_600_000; // Day 1 20:00
    expect(readTime('今晚 21:30', at, day)).toBe(21.5 * 3_600_000);
    expect(readTime('下午 13:30', at, day)).toBe(13.5 * 3_600_000 + day);
    expect(readTime('明天 8:00 处理茶馆污染', at, day)).toBe(day + 8 * 3_600_000);
    expect(readTime('明晚 8:00', at, day)).toBe(day + 20 * 3_600_000);
  });
});

describe('stable handles and tolerant amount fields', () => {
  const item = (unitPrice: number, revision: number): Affordance => ({
    identity: ['counter', 'offer-1'],
    snapshot: [revision, unitPrice],
    unitPriceCents: unitPrice * 100,
    label: '把 棉布 摆上柜台卖（库存 40；amount=每份价格（元），quantity=摆几份）',
    needs: 'amount',
    call: ({ amountCents, quantity }) => ({
      name: 'offers.publish',
      arguments: { unitPrice: amountCents / 100, quantity },
    }),
  });

  test('the handle is the same action while price and revision move', () => {
    expect(handleOf(item(12, 1))).toBe(handleOf(item(12, 1)));
    expect(handleOf(item(12, 1))).toBe(handleOf(item(14, 2)));
  });

  test('an amount written in quantity with 元 or in text is accepted; true ambiguity is refused', () => {
    const withHandle = { ...item(0, 1), handle: handleOf(item(0, 1)) };
    expect(
      resolveHandle({
        items: [withHandle],
        handle: withHandle.handle,
        quantity: '3 元',
        requestId: 'r1',
        actorId: 'a',
      }).call.arguments,
    ).toMatchObject({ unitPrice: 3 });
    expect(
      resolveHandle({
        items: [withHandle],
        handle: withHandle.handle,
        text: '5',
        requestId: 'r2',
        actorId: 'a',
      }).call.arguments,
    ).toMatchObject({ unitPrice: 5 });
    // quantity=40 on a line that also uses quantity is genuinely ambiguous: refused with the line.
    let refused: ToolRefusal | undefined;
    try {
      resolveHandle({
        items: [withHandle],
        handle: withHandle.handle,
        quantity: '40',
        requestId: 'r3',
        actorId: 'a',
      });
    } catch (error) {
      if (error instanceof ToolRefusal) refused = error;
    }
    expect(refused?.reason).toBe('amount-in-yuan-required');
    expect(refused?.data?.next).toContain('amount');
  });
});
