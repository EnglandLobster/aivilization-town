/** What the streets of a town are called: after what stands along them, else in the manner of its land. */
import type { Facing, Landform } from './landforms';

type StreetNames = {
  readonly main: readonly string[];
  readonly water: readonly string[];
  readonly others: readonly string[];
};
const words = (text: string) => text.split(' ');

export const STREET_NAMES: Readonly<Record<Landform, StreetNames>> = {
  plain: {
    main: words('中山街 人民街 解放街 和平街 鼓楼街 红旗街'),
    water: words('河沿 南河沿 柳堤 河堤路'),
    others: words(
      '建设路 新华街 文化路 民主路 团结巷 胜利街 光明巷 幸福巷 米市巷 盐店巷 布市巷 书院巷 文庙街 东岳巷 槐荫巷 双井巷 四牌楼 钟楼巷 粮站巷 青年路 向阳巷 永安街 太平巷 仁和巷 福寿巷 枣园巷 大井巷 兴隆街 顺城街 石桥巷 梧桐巷 甜水巷 打铜巷 皂角巷 平安里 如意巷 百子巷 观前街 会馆巷 长春巷',
    ),
  },
  bend: {
    main: words('临河街 上塘街 下塘街 沿河大街 水门街 南塘街'),
    water: words('对河街 隔水街 渡头街 芦荡沿'),
    others: words(
      '竹行弄 蚕桑弄 染坊弄 桥西弄 桥东弄 柳巷 鱼行弄 米行弄 船坊弄 油车弄 花楼弄 井亭弄 石皮弄 廊棚弄 莲花弄 菱塘弄 灯草弄 芦席弄 渔歌弄 藕巷 乌桕弄 橹摇弄 水月弄 荷池弄 桂花弄 踏渡弄 鹅行弄 蒲草弄 烟雨弄 白荡弄 新塘街 青石弄 杏花弄 梅家弄 观音弄 听水弄 酱园弄 篾竹弄 双桥弄 三官弄',
    ),
  },
  valley: {
    main: words('溪边街 上坡街 老街 石板街 傍溪街 山门街'),
    water: words('对溪街 隔溪街 溪南街 水磨沿'),
    others: words(
      '半坡街 台上街 石阶巷 松风巷 杉树坡 云脚巷 望山巷 泉眼巷 枫树坡 山货巷 猎户巷 药铺巷 柴门巷 高台巷 岩下巷 竹林坡 茶山巷 雾里巷 栗树坡 山神巷 石墙巷 背阴坡 向阳坡 梯田巷 马帮巷 温泉巷 老井坡 银杏坡 滴水巷 鹰嘴坡 樱树坡 崖边巷 石磨巷 青苔巷 回风巷 三道坎 五级巷 盘山巷 顶上巷 瞭望坡',
    ),
  },
};

/** The roads out of the town, by where they lead. */
export const ROAD_NAMES = {
  farm: '农场路',
  wood: '林场路',
  kiln: '窑厂路',
  cement: '料场路',
  away: '出镇公路',
} as const;

export const COMPASS: Readonly<Record<Facing, string>> = {
  east: '东',
  south: '南',
  west: '西',
  north: '北',
};

/** 「一」 to 「九十九」. */
export function counted(n: number): string {
  const digits = '零一二三四五六七八九';
  const [tens, ones] = [Math.floor(n / 10), n % 10];
  return `${tens > 1 ? digits[tens] : ''}${tens > 0 ? '十' : ''}${ones > 0 ? digits[ones] : ''}`;
}
