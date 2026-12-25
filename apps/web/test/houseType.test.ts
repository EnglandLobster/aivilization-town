import type { AtlasSite } from '@aivilization/observability';
import { expect, test } from 'vitest';
import { buildingOfSite } from '../client/society/atlas/city/buildings';

test('what was built from the catalogue is drawn as itself, whoever trades in it', () => {
  const firm = { status: 'active', name: '河边面馆', industryTag: 'catering' };
  const building = {
    id: 'bldg:lot',
    area: 80,
    parcel: 'lot',
    floors: 2,
    status: 'completed',
    houseType: { id: 'cn-shop-home-1-v2', name: '前店后宅小楼' },
  };
  const site = { id: 'place:x', slot: 1, name: '', kind: 'residence', firms: [firm], building };
  expect(buildingOfSite('cn', site as unknown as AtlasSite)).toMatchObject({
    id: 'cn-shop-home-1-v2',
    floors: 2,
    variants: 1,
  });
  const going = { ...site, building: { ...building, status: 'under-construction' } };
  expect(buildingOfSite('cn', going as unknown as AtlasSite).id).toBe('cn-worksite');
});
