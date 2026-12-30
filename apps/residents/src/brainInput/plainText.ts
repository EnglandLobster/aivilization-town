const BODY_AXIS: Readonly<Record<string, string>> = {
  energy: '精力',
  satiety: '饱腹',
  health: '健康',
  mood: '心情',
  stress: '压力',
};
const ADDRESSED: Readonly<Record<string, string>> = {
  message: '有人给你发了私信',
  'court-case': '有人对你立了案',
  'court-ruling': '你的案子有了裁决',
  order: '有一笔订单轮到你处理',
  'payment-request': '有人向你收款',
  parcel: '有你的包裹',
};
/** What the body finished last (`BodyLeg['kind']`). */
const BODY_DONE: Readonly<Record<string, string>> = {
  go: '你到了要去的地方',
  sleep: '你睡醒了',
  work: '你下工了',
  study: '你学完了',
  eat: '你吃完了',
  gather: '你采完了',
  produce: '你手上的活干完了',
  fetch: '你要取的东西取到了',
  stash: '你要存的东西存好了',
  give: '你要给的东西给出去了',
  deliver: '你的货交到了',
  'buy-counter': '你要买的东西买到了',
  'buy-outside': '你要买的东西买到了',
  'sell-outside': '你要卖的东西卖掉了',
};
/** What ended (`AgentActivityKind`). */
const ACTIVITY_DONE: Readonly<Record<string, string>> = {
  travel: '你到了要去的地方',
  sleep: '你睡醒了',
  labor: '你下工了',
  education: '你学完了',
  production: '你手上的活干完了',
  healthcare: '你看完病了',
};
/** Why the body stopped half way (`BodyStopReason`). */
const BODY_STOP: Readonly<Record<string, string>> = {
  expired: '：时间过了',
  'terms-changed': '：条件变了',
  'price-out-of-bounds': '：价钱超出了你定的范围',
  'seats-full': '：车坐满了',
  'service-suspended': '：车停运了',
  'departure-cancelled': '：班次取消了',
  'bus-missed': '：班车已经开走了，要坐就再 go_to 一次，等下一班',
  'out-of-stock': '：没有货了',
  'insufficient-funds': '：钱不够',
  'state-drifted': '：情况变了',
  'route-unavailable': '：去不了那里',
  'ebike-unavailable': '：没有电动车可用',
  'place-full': '：那里人满了，进不去',
  interrupted: '：被别的事打断了',
};

/** What is said when the town does not know why it woke somebody: true of any wake, so no reason. */
const SOMETHING_INTERRUPTED = '有事打断了你';
/** Why the body did not buy what a habit asked it to. */
const HABIT_STOP: Readonly<Record<string, string>> = {
  'price-out-of-bounds': '价钱高过你写的上限',
  'out-of-stock': '柜台上没货',
  'insufficient-funds': '你的钱不够',
};
const TIME_TO_LOOK = '到了该看看情况的时候';
const SOMETHING_DONE = '你要做的事做完了';
const SOMETHING_ENDED = '手上的事做完了';
export const UNSAID_WAKE_REASONS: readonly string[] = [
  '原因不明',
  SOMETHING_INTERRUPTED,
  TIME_TO_LOOK,
  SOMETHING_DONE,
  SOMETHING_ENDED,
];

/**
 * Why a resident is awake, in plain words. `nameOf` gives a person's name for an id; codes this
 * does not know are said in general words: no part of a code ever reaches the resident.
 */
export function wakeReasonText(
  reason: unknown,
  nameOf: (id: string) => string,
  lifeScheduler = false,
): string {
  if (typeof reason !== 'string' || reason === '') return '原因不明';
  const parts = reason.split(':');
  const [head, second, third, fourth] = parts;
  if (head === 'interrupt') {
    if (second === 'in-person' && third === 'speaker' && fourth !== undefined)
      return `${nameOf(fourth)}当面对你说了话`;
    if (second === 'addressed') return ADDRESSED[third ?? ''] ?? '有事点名找你';
    if (second === 'body-threshold') {
      if (third === 'starving') return '危急：你快饿死了，手上没有能吃的食物或买不起食物';
      return `身体到了线：${BODY_AXIS[third ?? ''] ?? '状况'}过低`;
    }
    if (second === 'household-care') {
      if (
        (third === 'ward-hungry' ||
          third === 'ward-starving' ||
          third === 'ward-critical' ||
          third === 'ward-dying') &&
        fourth !== undefined
      )
        return `危急：你照看的孩子 ${nameOf(fourth)} 饿得需要你立刻照料`;
      if (third === 'ward-sick' && fourth !== undefined)
        return `你照看的孩子 ${nameOf(fourth)} 身体不适或疲惫，需要照料`;
      if (third === 'care' && parts[4] !== undefined) {
        const patientId = parts[4];
        const patientName = nameOf(patientId);
        return patientName === patientId
          ? `家人 ${patientId} 身体不适或挨饿，需要照料`
          : `家人 ${patientName}（${patientId}）身体不适或挨饿，需要照料`;
      }
      return '家里有人身体不适或挨饿，需要照料';
    }
    if (second === 'food-out') return '你饿了，手上和自己存货里没有吃的';
    if (second === 'daily-reflection') return '每天一次的自省时间';
    if (second === 'illness') return '你生病了';
    if (second === 'governance-vote')
      return '有与你利害相关的提案或选举即将截止投票（投不投由你定）';
    if (second === 'firm-stockout') return '你名下的店铺有原料或货架用完了（进不进货由你定）';
    if (second === 'building-finished') return '楼盖好了';
    if (second === 'building-stalled') return '工地缺东西，停着';
    if (second === 'mortgage-short') return '房贷这一期没还够';
    if (second === 'lease-ended') return '你的店租的铺面到期了，店已经搬出来';
    if (second === 'habit-exception') {
      const [why, good] = parts.slice(-2);
      const named = good === undefined || good === '' ? '' : good.replace(/#.*$/u, '');
      return `你设的自动买${named === '' ? '入' : `「${named}」`}今天没买成：${HABIT_STOP[why ?? ''] ?? '那边的条件变了'}。不要它了：manage_habit(action="cancel", kind="buy"${named === '' ? '' : `, item="${named}"`})，要改条件就用 action="set" 重设`;
    }
    if (second === 'event') return '你身上发生了要紧的事';
    return SOMETHING_INTERRUPTED;
  }
  if (head === 'message') return ADDRESSED.message!;
  if (head?.startsWith('addressed-'))
    return ADDRESSED[head.slice('addressed-'.length)] ?? '有事点名找你';
  if (head === 'reminder') return `你给自己定的提醒到了：${parts.slice(1).join(':')}`;
  if (head === 'body-completed') return BODY_DONE[second ?? ''] ?? SOMETHING_DONE;
  if (head === 'activity-completed') return ACTIVITY_DONE[second ?? ''] ?? SOMETHING_ENDED;
  if (head === 'body-stopped')
    return `你要做的事中途停下了${BODY_STOP[second ?? ''] ?? '，没有办成'}`;
  const plain: Readonly<Record<string, string>> = {
    'free-activity': lifeScheduler
      ? '此刻空闲，没有必须完成的事'
      : '到了你给自己约定的醒来时间，或一段空闲',
    arrived: '到达了目的地',
    'going-on': '刚才的事还没办完，接着办。镇上的时间往前走了一点，下面是现在的情形',
    'arrived-from-town': '你刚从别的镇来到这里',
    'affairs-elsewhere': '你在别的镇的事有了新消息',
    birth: '你出生了',
    'moved-in': '你刚从外地搬来，到了镇口',
    'scheduled-wake': '你约定的醒来时间到了',
  };
  return plain[head ?? ''] ?? TIME_TO_LOOK;
}
