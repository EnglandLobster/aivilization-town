/**
 * What people are called. A county's towns share out the given names between them, so that no two
 * people of the county bear one name whatever their surname: a town draws only from its own share,
 * and those who come to it later from a part of it nobody opens with. Each town has a few surnames
 * most of its families go by.
 */
export type NameShare = { readonly share: number; readonly of: number };
export type Gender = 'female' | 'male';

const chars = (text: string) => [...text.replaceAll(' ', '')];
const FIRST: Readonly<Record<Gender, readonly string[]>> = {
  male: chars('建志国永明大振海卫德文俊浩宇博金树红立新保庆学成家天世少光宏兴占玉正克元士景绍传'),
  female: chars('秀桂海玉春丽淑红雪月慧美晓翠凤欣雨梓思佳素巧爱冬彩小静惠云艳亚银莲杏婉若诗瑞凌'),
};
const SECOND: Readonly<Record<Gender, readonly string[]>> = {
  male: chars('国强华军平民杰林江兵涛辉勇刚东生福山峰波亮伟明龙宝贵良才根武斌宁安松义年泉成康和'),
  female: chars('兰英燕梅霞娟珍芳玲花琴怡萱琪云华红芬香莲凤琳敏静娥月萍洁莉珠蓉菊秋雯娜妹清玉叶芝'),
};
const pairs = (gender: Gender): readonly string[] =>
  // Read across the table, so that names next to each other share no character.
  Array.from({ length: SECOND[gender].length }, (_, shift) =>
    FIRST[gender].map((first, i) => {
      const second = SECOND[gender][(i + shift) % SECOND[gender].length]!;
      return first === second ? '' : first + second;
    }),
  )
    .flat()
    .filter((name) => name !== '');
const NAMES: Readonly<Record<Gender, readonly string[]>> = {
  male: pairs('male'),
  // The few names both would give are his.
  female: pairs('female').filter((name) => !pairs('male').includes(name)),
};
/** One in so many of a town's names is kept for those who come later. */
const KEPT = 4;

/** The given names of a town's own people, or of those who come to it from outside. */
export function givenNames(
  gender: Gender,
  { share, of }: NameShare,
  whose: 'own' | 'newcomers' = 'own',
): readonly string[] {
  return NAMES[gender]
    .filter((_, i) => i % of === share)
    .filter((_, i) => (i % KEPT === KEPT - 1) === (whose === 'newcomers'));
}

const SURNAMES = [
  ...'王李张刘陈杨赵黄周吴徐孙胡朱高林何郭马罗梁宋郑谢韩唐冯于董萧程曹袁邓许傅沈曾彭吕苏卢蒋蔡贾丁魏薛叶阎余潘杜戴夏钟汪田任姜范方石姚谭廖邹熊金陆郝孔白崔康毛邱秦江史顾侯邵孟龙万段雷钱汤尹黎易常武乔贺赖龚文',
];
/** A town's surnames, the ones it has most of several times over. */
export const surnamesOf = (common: string): readonly string[] => {
  const own = [...common];
  return [
    ...own.flatMap((one) => Array.from({ length: 12 }, () => one)),
    ...SURNAMES.filter((one) => !own.includes(one)),
  ];
};
/** Every surname there is, for people from anywhere. */
export const ALL_SURNAMES: readonly string[] = SURNAMES;
