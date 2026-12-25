import type { AtlasPayment, AtlasSaying } from '@aivilization/observability';
import { formatAmount } from '../../logic/format';
import type { Labels } from './overlay';

/** Pixels a metre must take before people are heard and seen to pay. */
const near = 4.4;
/** So many bubbles are up at once, and for so long they stay by the town's clock. */
const most = 4,
  lingers = 20 * 60_000;
type Spot = { readonly x: number; readonly y: number };
type Head = {
  /** Over somebody's head, or over the house they are in; nothing where they are not to be seen. */
  readonly over: (id: string) => (Spot & { readonly indoors: boolean }) | undefined;
  readonly name: (id: string) => string;
};

/** The latest words of each who spoke, beginning with who spoke last. */
export function latest(sayings: readonly AtlasSaying[], at: number): AtlasSaying[] {
  const by = new Map<string, AtlasSaying>();
  for (const said of sayings)
    if (said.at <= at && at - said.at < lingers) {
      by.delete(said.resident);
      by.set(said.resident, said);
    }
  return [...by.values()].reverse();
}

/** Two short lines of what was said, numbers kept whole; the dots tell that there is more. */
export function brief(text: string, line = 14): readonly string[] {
  const words =
    text
      .replace(/\s+/gu, ' ')
      .trim()
      .match(/[\w.:%+-]+[，。：；、！？）]?|.[，。：；、！？）]*/gu) ?? [];
  const wide = (word: string) =>
    [...word].reduce((sum, c) => sum + (c.codePointAt(0)! < 0x2000 ? 0.55 : 1), 0);
  const lines = [''];
  let room = line;
  for (const [i, word] of words.entries()) {
    const last = lines.length === 2;
    // Room for the dots is kept until the last word.
    if (wide(word) > room - (last && i < words.length - 1 ? 1 : 0) && lines.at(-1)) {
      if (last) return [lines[0]!, lines[1] + '…'];
      lines.push('');
      room = line;
    }
    lines[lines.length - 1] += [...word].slice(0, line * 2).join('');
    room -= wide(word);
  }
  return lines;
}

/** `+12 元`, `-5.5 元`. */
export const signed = (cents: number) =>
  (cents > 0 ? '+' : '-') + formatAmount(Math.abs(cents)).replace(/(\.\d)0$/u, '$1') + ' 元';

export type Bubble = Spot & { readonly w: number; readonly h: number; readonly said: AtlasSaying };
/** Draws who speaks just now and returns where the bubbles are. */
export function speak(
  ctx: CanvasRenderingContext2D,
  labels: Labels,
  sayings: readonly AtlasSaying[],
  at: number,
  scale: number,
  { over, name }: Head,
): Bubble[] {
  const up: Bubble[] = [];
  if (scale < near) return up;
  for (const said of latest(sayings, at)) {
    if (up.length === most) break;
    const head = over(said.resident);
    if (!head) continue;
    const lines = brief(said.text);
    ctx.font = "600 12px system-ui, 'Noto Sans CJK SC', sans-serif";
    const title = name(said.resident) + (said.to.length ? '' : ' · 公开发布');
    let w = ctx.measureText(title).width;
    ctx.font = "500 14px system-ui, 'Noto Sans CJK SC', sans-serif";
    for (const line of lines) w = Math.max(w, ctx.measureText(line).width);
    w += 24;
    const h = 28 + lines.length * 19;
    // Several in one house speak above one another.
    const y = [0, 1, 2]
      .map((k) => head.y - h / 2 - 9 - k * (h + 8))
      .find((y) => labels.take(head.x, y, w, h));
    if (y === undefined) continue;
    ctx.save();
    ctx.shadowColor = 'rgba(20,16,40,.35)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = '#fffaf0';
    ctx.beginPath();
    ctx.roundRect(head.x - w / 2, y - h / 2, w, h, 11);
    ctx.moveTo(head.x - 6, y + h / 2 - 1);
    ctx.lineTo(head.x + 6, y + h / 2 - 1);
    ctx.lineTo(head.x, y + h / 2 + 7);
    ctx.fill();
    ctx.restore();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = "600 12px system-ui, 'Noto Sans CJK SC', sans-serif";
    ctx.fillStyle = '#0c7a68';
    ctx.fillText(title, head.x - w / 2 + 12, y - h / 2 + 15);
    ctx.font = "500 14px system-ui, 'Noto Sans CJK SC', sans-serif";
    ctx.fillStyle = '#2b2530';
    lines.forEach((line, i) => ctx.fillText(line, head.x - w / 2 + 12, y - h / 2 + 34 + i * 19));
    up.push({ x: head.x, y, w, h, said });
  }
  return up;
}

/** Money seen coming and going: every sum rises once over whom it belongs to, one after the other. */
export class Purse {
  private readonly queues = new Map<string, { amount: number; since?: number }[]>();
  /** What was paid between two frames; after a jump, what the last minutes before the new one brought. */
  turn(payments: readonly AtlasPayment[], before: number | undefined) {
    if (before === undefined) this.queues.clear();
    for (const { resident, amount, commit } of payments) {
      if (before !== undefined && commit <= before) continue;
      const queue = this.queues.get(resident) ?? [];
      queue.push({ amount });
      this.queues.set(resident, queue.slice(-3));
    }
  }
  draw(
    ctx: CanvasRenderingContext2D,
    scale: number,
    now: number,
    { over, name }: Head,
    bubbles: readonly Bubble[],
  ) {
    if (scale < near) return;
    const lasts = 2600;
    for (const [id, queue] of this.queues) {
      const first = queue[0],
        head = first && over(id);
      if (!head) continue;
      // Cut off at the edge of the picture a sum would read as another one.
      if (head.x < 110 || head.x > ctx.canvas.clientWidth - 110) continue;
      first.since ??= now;
      const t = (now - first.since) / lasts;
      if (t >= 1) {
        queue.shift();
        continue;
      }
      // It rises from above their words, or else from above the name.
      const bubble = bubbles.find((b) => b.said.resident === id);
      const from = bubble ? bubble.y - bubble.h / 2 - 4 : head.y - 30;
      const text = (head.indoors ? name(id) + ' ' : '') + signed(first.amount);
      ctx.save();
      ctx.globalAlpha = Math.min(1, t * 8, (1 - t) * 3);
      ctx.font = "700 17px system-ui, 'Noto Sans CJK SC', sans-serif";
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(28,20,34,.8)';
      const y = from - 40 * (1 - (1 - t) ** 2);
      ctx.strokeText(text, head.x, y);
      ctx.fillStyle = first.amount > 0 ? '#ffd873' : '#ffb3a0';
      ctx.fillText(text, head.x, y);
      ctx.restore();
    }
  }
}
