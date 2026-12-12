/**
 * The `metro-town-2024-v4` opening generator (W4 Wave 0 skeleton, RFC W4 §9).
 *
 * Pure and seeded: the same (N, seed) always yields the same residents. Residents are split over
 * the five districts by their shares and housed round-robin in their district's residences.
 * Balances and education scores come from a sha256 stream of the seed, never a clock. Wave 0
 * founds no private sector, no households and no opening banks: block Ⅱ's calibration
 * (`calibration/`, `clauses/w3Adapt.ts`) and block Ⅰ's clauses add them; the skeleton founds with
 * every W3 and W4 key off, so block Ⅲ can load-test the engine on it.
 */
import { canonicalJsonDigest } from '@aivilization/sim-core';
import type { ExplicitResident } from '@aivilization/world';
import { deepFreeze } from '../deepFreeze';
import { isMetroV4Size, type MetroV4Size } from './scale';
import {
  METRO_V4_DISTRICTS,
  metroV4Places,
  metroV4ResidencesOf,
  metroV4ResidentsPerDistrict,
  type MetroV4DistrictId,
} from './spatial';

export const METRO_V4_DEFINITION_ID = 'metro-town-2024-v4';
export const METRO_V4_DEFAULT_SEED = 'metro-town-2024-v4';
export const METRO_V4_CANONICAL_SIZE: MetroV4Size = 500;

const SURNAMES = [
  '王',
  '李',
  '张',
  '刘',
  '陈',
  '杨',
  '黄',
  '赵',
  '吴',
  '周',
  '徐',
  '孙',
  '马',
  '朱',
  '胡',
  '郭',
  '何',
  '林',
  '罗',
  '高',
];
const GIVEN = [
  '建国',
  '秀英',
  '志强',
  '丽娟',
  '海峰',
  '晓燕',
  '国平',
  '桂兰',
  '永刚',
  '春梅',
  '文斌',
  '玉珍',
  '家豪',
  '雨欣',
  '浩然',
  '梓涵',
  '子轩',
  '欣怡',
  '俊杰',
  '思琪',
];

export type MetroV4OpeningResident = ExplicitResident & { readonly districtId: MetroV4DistrictId };

export type MetroV4Opening = {
  readonly n: MetroV4Size;
  readonly seed: string;
  readonly residents: readonly MetroV4OpeningResident[];
};

/** The definition id of one (N, seed): the canonical slice carries no suffix. */
export function metroV4DefinitionId(n: MetroV4Size, seed: string = METRO_V4_DEFAULT_SEED): string {
  return n === METRO_V4_CANONICAL_SIZE && seed === METRO_V4_DEFAULT_SEED
    ? METRO_V4_DEFINITION_ID
    : `${METRO_V4_DEFINITION_ID}:n${n}:${seed}`;
}

/** The opening residents of one (N, seed). */
export function metroV4Opening(n: number, seed: string = METRO_V4_DEFAULT_SEED): MetroV4Opening {
  if (!isMetroV4Size(n)) throw new Error(`metro-v4-unsupported-size:${n}`);
  const places = metroV4Places(n);
  const counts = metroV4ResidentsPerDistrict(n);
  const residents: MetroV4OpeningResident[] = [];
  METRO_V4_DISTRICTS.forEach((district, districtIndex) => {
    const homes = metroV4ResidencesOf(places, district.districtId);
    for (let index = 0; index < counts[districtIndex]!; index += 1) {
      const ordinal = residents.length + 1;
      const draw = canonicalJsonDigest({ seed, ordinal });
      const word = (offset: number) => Number.parseInt(draw.slice(offset, offset + 8), 16);
      const home = homes[index % homes.length]!;
      residents.push({
        id: `mtv4-r${String(ordinal).padStart(5, '0')}`,
        displayName: `${SURNAMES[word(0) % SURNAMES.length]!}${GIVEN[word(8) % GIVEN.length]!}`,
        background: district.name,
        districtId: district.districtId,
        locationId: home,
        residenceLocationId: home,
        educationScore: 20 + (word(16) % 70),
        // Drawn in whole yuan, recorded in cents.
        balance: (3_000 + (word(24) % 37_000)) * 100,
        residentialTier: 1,
        job: null,
        inventory: {},
      });
    }
  });
  return deepFreeze({ n, seed, residents });
}
