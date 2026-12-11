/**
 * W4 block Ⅱ's city-app read views (W4 block Ⅱ, RFC W4 §6 S11). `w4CityViews.ts` concatenates this
 * table with the other block's and never changes. Each view is a read a resident already has as a
 * `town feature` operation; listing it here only names it in the city apps of a town whose manifest
 * enables its key.
 */
import type { W4CityView } from '../w4CityViewTypes';

export const W4_METRO_CITY_VIEWS: readonly W4CityView[] = [
  {
    id: 'fiscal-ledger',
    feature: 'tax-collection-v1',
    title: 'Fiscal ledger',
    description:
      'Monthly committed tax revenue by base, the rolled twelve-month revenue the public debt reads, and outstanding arrears (tax.ledger).',
  },
  {
    id: 'public-services',
    feature: 'tiered-public-services-v1',
    title: 'Public services',
    description:
      'Care and schooling facilities by tier, with fees, seats and seats taken (services.directory).',
  },
  {
    id: 'district-offices',
    feature: 'district-administration-v1',
    title: 'District offices',
    description:
      'Each district office’s holders, appropriated budget, spending and public register (district.budget).',
  },
];
