/**
 * Presentation helpers for the six W2a cards.
 *
 * These functions only order and label values the document already recorded. They never combine
 * readings into a score, never rank neighbourhoods, and never fill a missing number with zero.
 */
import type { SocietyW2a } from '../model';

export const THIRD_PLACE_NOTE = '第三空间按地点用途记录，不含任何评分';

export const DAILY_DOMAIN_LABELS: Readonly<Record<string, string>> = {
  sleep: '睡眠',
  work: '工作 / 生产',
  chores: '家务 / 照护',
  shopping: '购物 / 消费',
  leisure: '第三空间休闲 / 社交',
  other: '移动 / 其他',
};

export const BUILT_STOCK_CHANGE_LABELS: Readonly<Record<string, string>> = {
  completed: '建成',
  renovated: '翻修',
  'added-floor': '加层',
  'use-changed': '改用途',
  demolished: '拆除',
};

export function districtRows(layer: SocietyW2a) {
  return [...layer.districts].sort(
    (left, right) =>
      right.arrivals - left.arrivals || left.locationId.localeCompare(right.locationId),
  );
}

export function builtStockRows(layer: SocietyW2a) {
  return [...layer.builtStock].sort((left, right) =>
    left.buildingId.localeCompare(right.buildingId),
  );
}

export function populationRows(layer: SocietyW2a) {
  return [...layer.population.stages].sort((left, right) => left.stage.localeCompare(right.stage));
}

export function utilityRows(layer: SocietyW2a) {
  return [...layer.utilities].sort((left, right) =>
    left.connectionId.localeCompare(right.connectionId),
  );
}

export function environmentRows(layer: SocietyW2a) {
  return [...layer.environment].sort((left, right) =>
    left.locationId.localeCompare(right.locationId),
  );
}

export function wasteRows(layer: SocietyW2a) {
  return [...layer.waste].sort((left, right) => left.locationId.localeCompare(right.locationId));
}

export function visitorRows(layer: SocietyW2a) {
  return [...layer.visitors].sort((left, right) => left.visitorId.localeCompare(right.visitorId));
}

export function dailyDomainRows(layer: SocietyW2a) {
  return layer.metrics.sixSource.dailyDomains.domains.map((row) => ({
    ...row,
    label: DAILY_DOMAIN_LABELS[row.domain] ?? row.domain,
  }));
}

export function incomeRows(layer: SocietyW2a) {
  const income = layer.metrics.sixSource.valueComposition.income;
  if (income === null) return [];
  return [
    { id: 'wages', label: '工资', amount: income.wages },
    { id: 'business-income', label: '经营', amount: income.businessIncome },
    { id: 'transfers', label: '转移', amount: income.transfers },
    { id: 'property', label: '财产', amount: income.property },
  ].filter((row) => row.amount !== 0);
}

export function orgScaleRows(layer: SocietyW2a) {
  return [...layer.metrics.organicMaturity.organisationScale].sort(
    (left, right) =>
      right.employeeCount - left.employeeCount ||
      left.enterpriseId.localeCompare(right.enterpriseId),
  );
}
