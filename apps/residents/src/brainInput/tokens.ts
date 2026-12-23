/**
 * A conservative prompt-token estimate for budgeting text before it is sent: one token per CJK
 * character and one per 3.2 other characters. Real tokenizers count fewer (DeepSeek and the Qwen
 * family about 0.6–0.7 per CJK character, 3.5–4 Latin characters per token), so a text within a
 * budget by this estimate is within it on any of them. Calibration against the 48h run's provider
 * usage is in the track ② report; providers' own usage stays the measure of record.
 */
const range = (from: number, to: number) =>
  `${String.fromCodePoint(from)}-${String.fromCodePoint(to)}`;
/** CJK ideographs and radicals, compatibility ideographs, full-width forms, CJK punctuation. */
const CJK = new RegExp(
  `[${range(0x2e80, 0x9fff)}${range(0xf900, 0xfaff)}${range(0xff00, 0xffef)}${range(0x3000, 0x303f)}]`,
  'gu',
);

export function estimateTokens(text: string): number {
  if (text === '') return 0;
  const cjk = text.match(CJK)?.length ?? 0;
  return Math.ceil(cjk + (text.length - cjk) / 3.2);
}

/**
 * The first `chars` characters without half of an ID or of a written call at the end: a resident
 * acts on both as they stand.
 */
export function cutCleanly(text: string, chars: number): string {
  if (chars >= text.length) return text;
  const head = text.slice(0, Math.max(0, chars));
  const call = /(?:[a-z]+(?:_[a-z]+)+|talk|vote)\([^()]*$/u.exec(head);
  if (call !== null) return head.slice(0, call.index);
  return /[\w-]/u.test(text[chars] ?? '') ? head.replace(/[A-Za-z][\w-]*$/u, '') : head;
}

/** The longest prefix of `text` within `tokens`, cut at a line or sentence end when one is near. */
export function cutToTokens(text: string, tokens: number): string {
  if (estimateTokens(text) <= tokens) return text;
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (estimateTokens(text.slice(0, mid)) <= tokens) low = mid;
    else high = mid - 1;
  }
  const head = cutCleanly(text, low);
  const end = Math.max(head.lastIndexOf('\n'), head.lastIndexOf('。'), head.lastIndexOf('. '));
  return `${end > low * 0.6 ? head.slice(0, end + 1) : head}…`;
}
