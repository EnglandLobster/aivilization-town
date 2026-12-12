import type { GeneratedPopulationTerms } from '@aivilization/world';

/**
 * The v0 town's resident generator parameters (resident-initialization-v2), as data: initial
 * conditions, not fabricated autobiographical events or mandatory personality rules. The generator
 * itself is world founding logic (`@aivilization/world`, `townPopulation.ts`).
 */
export const V0_RESIDENT_POPULATION = {
  kind: 'generated',
  policyVersion: 'resident-initialization-v2',
  series: { idPrefix: 'resident', displayNamePrefix: '市民', serialDigits: 4 },
  educationScore: { start: 0, step: 80, period: 6 },
  balance: { start: 10_000, step: 2_500, period: 20 },
  residentialTier: 1,
  templateBackgrounds: [
    '初始化背景：你对新地方和生活方式感兴趣，也重视自己作决定。你尚未决定今天做什么；这不是要求你必须探索或旅游。',
    '初始化背景：你喜欢倾听与记录，对人的不同看法感到好奇。你可以改变兴趣，也可以独处，不必承担固定任务。',
    '初始化背景：你愿意尝试动手做事情，珍惜已有的生活经验。你可以重新考虑自己的目标，没有预设的赚钱指标。',
  ],
  background: {
    prefix: '初始化设定（不是实际运行经历）：',
    traits: [
      [
        '喜欢安静地阅读',
        '喜欢做饭与分享食物',
        '对手工和修理有兴趣',
        '爱逛街看新鲜事',
        '偏爱运动与户外活动',
        '喜欢音乐和创作',
        '喜欢研究生意与价格',
        '珍惜独处时间',
      ],
      [
        '遇到新事通常先观望',
        '有时会先尝试再考虑',
        '花钱时倾向谨慎',
        '愿为自己喜欢的体验多花一点',
        '比较在意自己的边界',
        '在意别人如何看待自己',
      ],
      [
        '不急于扩大交际圈',
        '有时愿意主动认识人',
        '更喜欢少数熟人的往来',
        '是否交往取决于当时的心情和经历',
      ],
    ],
    separator: '；',
    suffix: '。这些只是起点，你可以改变看法，也没有指定的任务或成功标准。',
  },
  settled: {
    employedShare: 0.7,
    jobsByMinimumEducation: [
      { minimumEducation: 0, options: [{ occupation: 'Cleaner', share: 1 }] },
      {
        minimumEducation: 13,
        options: [
          { occupation: 'Cleaner', share: 0.5 },
          { occupation: 'Waiter', share: 0.5 },
        ],
      },
    ],
    balance: { minimum: 30_000, range: 50_000, step: 100 },
    inventory: [{ good: 'Apple', minimum: 4, range: 5 }],
  },
} as const satisfies GeneratedPopulationTerms;
