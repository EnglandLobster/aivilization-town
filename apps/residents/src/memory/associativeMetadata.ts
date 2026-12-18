/**
 * Shared pure text-cue metadata for `resident-associative-recall-v1` (memory P1): season,
 * festival, weather and activity words derived only from text the resident already wrote, plus
 * goods taxonomy aliases from the town's definition (never from a model or a wall clock).
 * Both the read-only associative index and the gated extended `recall` use it, so lookup by
 * time/activity/goods finds the same experiences without changing any old path.
 */
export type AssociativeTextCues = {
  readonly season?: string;
  readonly seasonWords: readonly string[];
  readonly festival?: string;
  readonly weather?: string;
  readonly weatherWords: readonly string[];
  readonly activity?: string;
  readonly activityWords: readonly string[];
};

export type AssociativeGoodsCatalogEntry = {
  readonly name: string;
  readonly category?: string;
  readonly subcategory?: string;
};

export type AssociativeGoodsMatch = {
  readonly category?: string;
  readonly subcategory?: string;
  readonly product?: string;
};

const WEATHER_WORDS: readonly (readonly [RegExp, string, readonly string[]])[] = [
  [/暴风雨|雷雨/u, 'stormy', ['暴风雨', '雷雨', 'stormy']],
  [/下雪|雪/u, 'snowy', ['下雪', '雪', 'snowy']],
  [/下雨|雨天|雨/u, 'rainy', ['下雨', '雨天', '雨', 'rainy']],
  [/有雾|起雾|雾/u, 'foggy', ['有雾', '起雾', '雾', 'foggy']],
  [/有风|刮风|大风/u, 'windy', ['有风', '刮风', '大风', 'windy']],
  [/多云|阴天/u, 'cloudy', ['多云', '阴天', 'cloudy']],
  [/晴天|放晴|大太阳/u, 'sunny', ['晴天', '放晴', '大太阳', 'sunny']],
];
const SEASON_WORDS: readonly (readonly [RegExp, string, readonly string[]])[] = [
  [/春天|春季|开春/u, '春', ['春', '春天', '春季', '开春']],
  [/夏天|夏季|盛夏/u, '夏', ['夏', '夏天', '夏季', '盛夏']],
  [/秋天|秋季|深秋/u, '秋', ['秋', '秋天', '秋季', '深秋']],
  [/冬天|冬季|寒冬|入冬/u, '冬', ['冬', '冬天', '冬季', '寒冬', '入冬']],
];
const FESTIVAL_WORDS = [
  '春节',
  '元宵节',
  '元宵',
  '清明节',
  '清明',
  '端午节',
  '端午',
  '中秋节',
  '中秋',
  '重阳节',
  '重阳',
  '腊八节',
  '腊八',
  '七夕',
  '冬至',
  '小年',
] as const;
const ACTIVITY_WORDS: readonly (readonly [RegExp, string, readonly string[]])[] = [
  [
    /赶路|走路|步行|散步|走回|走去|逛/u,
    'walking',
    ['walking', '赶路', '走路', '步行', '散步', '逛'],
  ],
  [/乘车|坐车|搭车|骑车/u, 'riding', ['riding', '乘车', '坐车', '搭车', '骑车']],
  [/上班|工作|做工|干活/u, 'working', ['working', '上班', '工作', '做工', '干活']],
  [/学习|上学|看书|听课/u, 'studying', ['studying', '学习', '上学', '看书', '听课']],
  [/吃饭|用餐|吃/u, 'eating', ['eating', '吃饭', '用餐', '吃']],
  [/睡觉|睡前|休息|睡/u, 'sleeping', ['sleeping', '睡觉', '睡前', '休息', '睡']],
  [/取货|采购|买菜/u, 'fetching', ['fetching', '取货', '采购', '买菜']],
  [/摆摊|做买卖|交易|卖东西/u, 'trading', ['trading', '摆摊', '做买卖', '交易', '卖东西']],
  [/送货/u, 'delivering', ['delivering', '送货']],
];

const CATEGORY_LABELS: Readonly<Record<string, readonly string[]>> = {
  food: ['食物', '食品', '吃的'],
  'non-food': ['非食物', '用品', '日用品'],
};
const SUBCATEGORY_LABELS: Readonly<Record<string, readonly string[]>> = {
  grain: ['粮食', '谷物'],
  vegetable: ['蔬菜'],
  livestock: ['牲畜', '家畜'],
  'food-final': ['熟食', '成品食物'],
  'food-intermediate': ['食品原料'],
  meal: ['饭菜', '餐食'],
  medicine: ['药品', '药'],
  tool: ['工具'],
  consumable: ['日用品', '消耗品'],
  fabric: ['布料', '布'],
  timber: ['木材', '木料'],
  'building-material': ['建材', '建筑材料'],
  energy: ['能源'],
  fuel: ['燃料'],
  'farm-input': ['农资', '农用物资'],
  durable: ['耐用品'],
  service: ['服务'],
  utility: ['公用事业'],
  waste: ['废料', '垃圾'],
};

const firstMatch = <T>(
  patterns: readonly (readonly [RegExp, T, readonly string[]])[],
  text: string,
) => patterns.find(([pattern]) => pattern.test(text));

export function associativeTextCues(text: string): AssociativeTextCues {
  const season = firstMatch(SEASON_WORDS, text);
  const weather = firstMatch(WEATHER_WORDS, text);
  const activity = firstMatch(ACTIVITY_WORDS, text);
  const festival = FESTIVAL_WORDS.find((name) => text.includes(name));
  return {
    ...(season === undefined ? {} : { season: season[1] }),
    seasonWords: season === undefined ? [] : season[2],
    ...(festival === undefined ? {} : { festival }),
    ...(weather === undefined ? {} : { weather: weather[1] }),
    weatherWords: weather === undefined ? [] : weather[2],
    ...(activity === undefined ? {} : { activity: activity[1] }),
    activityWords: activity === undefined ? [] : activity[2],
  };
}

export function associativeTextCueWords(cues: AssociativeTextCues): string[] {
  return [
    ...(cues.season === undefined ? [] : [cues.season]),
    ...cues.seasonWords,
    ...(cues.festival === undefined ? [] : [cues.festival]),
    ...(cues.weather === undefined ? [] : [cues.weather]),
    ...cues.weatherWords,
    ...(cues.activity === undefined ? [] : [cues.activity]),
    ...cues.activityWords,
  ];
}

export function goodsCatalogEntryTerms(entry: AssociativeGoodsCatalogEntry): string[] {
  const out = [entry.name];
  if (entry.category !== undefined) {
    out.push(entry.category, ...(CATEGORY_LABELS[entry.category] ?? []));
  }
  if (entry.subcategory !== undefined) {
    out.push(entry.subcategory, ...(SUBCATEGORY_LABELS[entry.subcategory] ?? []));
  }
  return [...new Set(out.filter((value) => value !== ''))];
}

/** Goods named in `text`, with category/subcategory taxonomy from the town's own catalog. */
export function associativeGoodsMatches(
  text: string,
  catalog: readonly AssociativeGoodsCatalogEntry[],
): AssociativeGoodsMatch[] {
  const hay = text.toLowerCase();
  const out: AssociativeGoodsMatch[] = [];
  const seen = new Set<string>();
  for (const entry of catalog) {
    const nameHit = entry.name !== '' && hay.includes(entry.name.toLowerCase());
    const catTerms =
      entry.category === undefined
        ? []
        : [entry.category, ...(CATEGORY_LABELS[entry.category] ?? [])];
    const subTerms =
      entry.subcategory === undefined
        ? []
        : [entry.subcategory, ...(SUBCATEGORY_LABELS[entry.subcategory] ?? [])];
    const catHit = catTerms.some((term) => term !== '' && hay.includes(term.toLowerCase()));
    const subHit = subTerms.some((term) => term !== '' && hay.includes(term.toLowerCase()));
    if (!nameHit && !catHit && !subHit) continue;
    const key = `${entry.category ?? ''}|${entry.subcategory ?? ''}|${nameHit ? entry.name : ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      ...(nameHit ? { product: entry.name } : {}),
      ...(entry.category === undefined ? {} : { category: entry.category }),
      ...(entry.subcategory === undefined ? {} : { subcategory: entry.subcategory }),
    });
  }
  return out;
}

export function associativeGoodsCatalogTerms(matches: readonly AssociativeGoodsMatch[]): string[] {
  const out: string[] = [];
  for (const match of matches) {
    if (match.product !== undefined) out.push(match.product);
    if (match.category !== undefined)
      out.push(match.category, ...(CATEGORY_LABELS[match.category] ?? []));
    if (match.subcategory !== undefined)
      out.push(match.subcategory, ...(SUBCATEGORY_LABELS[match.subcategory] ?? []));
  }
  return [...new Set(out.filter((value) => value !== ''))];
}
