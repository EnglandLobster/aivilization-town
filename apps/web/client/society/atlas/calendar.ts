import type { TownAtlas } from '@aivilization/observability';
export function calendar(d: TownAtlas['marketDay']) {
  if (!d) return '';
  const f = d.festival ?? d.nextFestival;
  const fair = d.isMarketDay
    ? '今日赶集'
    : d.nextMarketDay
      ? `${d.nextMarketDay.daysUntil} 天后赶集`
      : '';
  const festival = f
    ? f.phase === 'after'
      ? f.name + '后 ' + -f.dayOffset + ' 天'
      : f.daysUntil > 0
        ? '距' + f.name + ' ' + f.daysUntil + ' 天'
        : '今日' + f.name
    : '';
  return [d.lunarText, fair, festival].filter(Boolean).join(' · ');
}
