/**
 * What residents read is social language, not the control plane's: no policy versions, rule
 * revision numbers or wake-reason codes. In the 48h run the share of residents' face-to-face words
 * carrying `rev`, revision numbers and protocol terms rose from 15% to 27% between the run's two
 * halves (audit C, 2026-12-12): what the prompt showed them, they repeated to each other. These
 * pure functions render the dossier's text in plain words; tool results keep their fields (a call
 * still needs `expectedRevision`), and nothing here changes what a tool does.
 */

/** A parenthesis that only names versions or revisions: `(employment rules revision 3, open-labor-v1)`. */
const VERSION_PARENTHESIS = /\s*\((?=[^()]*(?:-v\d+|\brevision \d+))[^()]*\)/gu;
/**
 * A bare policy or catalog id outside parentheses: `town-reference-v1`, `open-capabilities-v93`;
 * not the head of a longer id (`county-v2-g01`, a recipe, was cut to "-g01").
 */
const VERSION_TOKEN = /\b[a-z][a-z0-9]*(?:-[a-z0-9]+)*-v\d+\b(?!-)/gu;

/**
 * The town reference without its revision header and version tags. The facts, the commands that
 * show them and every number stay; the text is byte-identical for every resident of a town while
 * its rules are unchanged, so it can lead the shared prefix.
 */
export function plainReference(text: string): string {
  const [first, ...rest] = text.split('\n');
  const header = first?.startsWith('TOWN REFERENCE') ? ['TOWN REFERENCE'] : [first ?? ''];
  return [...header, ...rest]
    .map((line) =>
      line
        .replace(VERSION_PARENTHESIS, '')
        .replace(VERSION_TOKEN, '')
        .replace(/ as of these revisions/gu, '')
        .replace(/\(\s*\)/gu, '')
        .replace(/ {2,}/gu, ' ')
        .replace(/ +([,.;:])/gu, '$1'),
    )
    .join('\n');
}

const BODY_AXIS: Readonly<Record<string, string>> = {
  energy: '精力',
  satiety: '饱腹',
  health: '健康',
  mood: '心情',
  stress: '压力',
};
const ADDRESSED: Readonly<Record<string, string>> = {
  message: '有人给你发了私信',
  'group-mention': '群里有人点了你的名',
  'group-invitation': '有人邀请你入群',
  'group-join-request': '有人申请加入你管的群',
  proposal: '有一份提议等你同意或拒绝',
  'collective-charter': '有一份社团章程等你表态',
  'collective-application': '有人申请加入你所在的社团',
  'collective-join': '社团通过了接纳你，等你加入',
  'register-nomination': '有人提名你接管一份登记',
  'program-mandate': '有一份程序要你授权',
  'court-case': '有人对你立了案',
  'court-ruling': '你的案子有了裁决',
  order: '有一笔订单轮到你处理',
  'payment-request': '有人向你收款',
  parcel: '有你的包裹',
};

/**
 * Why a resident is awake, in plain words. `nameOf` gives a person's name for an id; codes this
 * does not know are said as "其他原因" with the code's first word, never as the raw id chain.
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
      return `身体到了线：${BODY_AXIS[third ?? ''] ?? third ?? ''}过低`;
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
    if (second === 'wage-unpaid') return '有工资没付给你';
    if (second === 'wage-voided') return '你有一笔工资作废了';
    if (second === 'governance-vote')
      return '有与你利害相关的提案或选举即将截止投票（投不投由你定）';
    if (second === 'firm-stockout') return '你名下的店铺有原料或货架用完了（进不进货由你定）';
    if (second === 'habit-exception') return '你设的买入习惯遇到例外停下了（改不改由你定）';
    if (second === 'event') return '你身上发生了要紧的事';
    return '有事打断了你';
  }
  if (head === 'message') return ADDRESSED.message!;
  if (head?.startsWith('addressed-'))
    return ADDRESSED[head.slice('addressed-'.length)] ?? '有事点名找你';
  if (head === 'reminder') return `你给自己定的提醒到了：${parts.slice(1).join(':')}`;
  if (head === 'plan-stopped') return '身体按你的意图做事时停下了，交回给你';
  if (head === 'transit-cancelled') return '你订的车次取消了';
  const plain: Readonly<Record<string, string>> = {
    'free-activity': lifeScheduler
      ? '此刻空闲，没有必须完成的事'
      : '到了你给自己约定的醒来时间，或一段空闲',
    'activity-completed': '手上的事做完了',
    arrived: '到达了目的地',
    'arrived-from-town': '你刚从别的镇来到这里',
    birth: '你出生了',
    naturalized: '你成了本镇居民',
    'plan-step': '身体按你的意图走到了下一步',
    'plan-completed': '身体做完了你交代的意图',
    routine: '你自己定的惯性到点了',
    wait: '你约定的醒来时间到了',
  };
  return plain[head ?? ''] ?? `其他原因（${head}）`;
}

/** A reference topic line: an upper-case name, then its commands in brackets or a colon. */
export const TOPIC = /^([A-Z][A-Z ]*[A-Z])(?: (\[[^\]]*\]))?/u;

/**
 * The town reference as an index, for a small prefix: one line per topic with the commands that
 * show it, and the names of the rows under it (places, sources, recipes) without their figures.
 * Every fact stays one command away; nothing is chosen or reworded.
 */
export function referenceIndex(text: string): string {
  const lines = plainReference(text).split('\n');
  const out = [
    'TOWN REFERENCE (index): each topic of the town’s stable facts with the commands in brackets that show it in full; read_guide explains the rules.',
  ];
  let topic: { head: string; rows: string[] } | undefined;
  const flush = () => {
    if (topic === undefined) return;
    out.push(topic.rows.length === 0 ? topic.head : `${topic.head}: ${topic.rows.join(', ')}`);
    topic = undefined;
  };
  for (const line of lines.slice(1)) {
    const match = TOPIC.exec(line);
    if (match !== null && (match[2] !== undefined || line.startsWith(`${match[1]}:`))) {
      flush();
      topic = { head: [match[1], match[2]].filter(Boolean).join(' '), rows: [] };
    } else if (topic !== undefined && line.trim() !== '' && !line.startsWith('In force')) {
      // A row's name: what precedes its figures, or its first word when that is long.
      const field = line.split(/[:;]/u, 1)[0]!.trim();
      const name = field.length <= 48 ? field : (field.split(/\s/u, 1)[0] ?? '');
      if (name.length > 0) topic.rows.push(name);
    } else if (line.trim() === '') flush();
  }
  flush();
  return out.join('\n');
}
