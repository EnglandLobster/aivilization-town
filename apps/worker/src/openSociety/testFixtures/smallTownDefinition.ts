/**
 * Small generated-population town definition for tests and verification scripts that need a
 * 1–6 resident town without founding the full explicit county population.
 *
 * Production founding (`createOpenSocietyManifest`) never synthesizes a smaller population on
 * mismatch; callers that want a tiny synthetic county pass this fixture explicitly.
 */
import { COUNTY_TOWN_2024_G2_DEFINITION } from '@aivilization/content/countyTown2024G2';
import {
  RESIDENT_INITIALIZATION_VERSION,
  type GeneratedPopulationTerms,
  type TownDefinition,
} from '@aivilization/world';

const SMALL_TEST_POPULATION: GeneratedPopulationTerms = {
  kind: 'generated',
  policyVersion: RESIDENT_INITIALIZATION_VERSION,
  series: { idPrefix: 'resident', displayNamePrefix: '市民', serialDigits: 4 },
  educationScore: { start: 0, step: 80, period: 6 },
  balance: { start: 10_000, step: 2_500, period: 20 },
  residentialTier: 1,
  templateBackgrounds: [
    '初始化背景：你对新地方和生活方式感兴趣，也重视自己作决定。',
    '初始化背景：你喜欢倾听与记录，对人的不同看法感到好奇。',
    '初始化背景：你愿意尝试动手做事情，珍惜已有的生活经验。',
  ],
  background: {
    prefix: '初始化设定（不是实际运行经历）：',
    traits: [
      ['喜欢安静地阅读', '喜欢做饭与分享食物', '对手工和修理有兴趣', '偏爱运动与户外活动'],
      ['遇到新事通常先观望', '有时会先尝试再考虑', '花钱时倾向谨慎', '比较在意自己的边界'],
      ['不急于扩大交际圈', '有时愿意主动认识人', '更喜欢少数熟人的往来'],
    ],
    separator: '；',
    suffix: '。这些只是起点，你可以改变看法。',
  },
  settled: {
    employedShare: 0.7,
    jobsByMinimumEducation: [
      {
        minimumEducation: 0,
        options: [
          {
            occupation:
              COUNTY_TOWN_2024_G2_DEFINITION.society?.occupations.occupations[0]?.name ?? '农民',
            share: 1,
          },
        ],
      },
    ],
    balance: { minimum: 30_000, range: 50_000, step: 100 },
    inventory: [],
  },
};

function buildSmallCountyTestDefinition(): TownDefinition {
  const { gen2: rawGen2, w2: _w2, w2b: _w2b, ...baseDef } = COUNTY_TOWN_2024_G2_DEFINITION;
  void _w2;
  void _w2b;
  const cleanGen2 =
    rawGen2 === undefined
      ? undefined
      : (() => {
          const {
            opening: _opening,
            scheduling: _scheduling,
            lifeScheduler: _lifeScheduler,
            temperament: _temperament,
            intentions: _intentions,
            ...restGen2
          } = rawGen2;
          void _opening;
          void _scheduling;
          void _lifeScheduler;
          void _temperament;
          void _intentions;
          return restGen2;
        })();
  return {
    ...baseDef,
    id: 'small-county-test',
    ...(cleanGen2 === undefined ? {} : { gen2: cleanGen2 }),
    founding: {
      ...baseDef.founding,
      population: SMALL_TEST_POPULATION,
    },
  };
}

export const SMALL_COUNTY_TEST_DEFINITION: TownDefinition = buildSmallCountyTestDefinition();
