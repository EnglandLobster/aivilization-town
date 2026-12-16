import type { OnlineTradeTerms } from '@aivilization/world';

/**
 * Online shopping, online selling and parcel stations for `county-town-2024-g2`
 * (`online-trade-v1`).
 *
 * 2024 county-town facts: packages take about three days; delivery is a few yuan (4元 base plus
 * 1元 per kilogram); packaging is about 1.5元 a parcel; platforms take roughly 5% of the sale;
 * returns are accepted for seven days with the buyer paying about 6元 return shipping. With no
 * station open, online purchases wait at the county pickup point at the town gate (镇口车站,
 * on the real street map). The station trade's name and occupation labels are data.
 */
export const COUNTY_G2_ONLINE_TRADE: OnlineTradeTerms = {
  version: 'online-trade-v1',
  platformName: '网上商城',
  platformFeeBps: 500,
  packagingFeeCents: 150,
  deliveryBaseFeeCents: 400,
  deliveryPerKgFeeCents: 100,
  deliveryDays: 3,
  returnWindowMs: 7 * 86_400_000,
  returnShippingFeeCents: 600,
  saleAt: '15:00',
  countyPickupLocationId: 'county-gate',
  stationIndustryTag: 'express-station',
  stationBusinessName: '快递驿站',
  stationOccupationName: '快递驿站站长',
  courierOccupationName: '快递员',
};
