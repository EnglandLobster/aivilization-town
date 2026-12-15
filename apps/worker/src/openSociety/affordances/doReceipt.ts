/**
 * The concise receipt every successful `affordances.do` returns (one shape for every capability,
 * including `feature.invoke`): the action's result first, then its time, any difference from the
 * resident's expectation and its source, then the current menu. Long lists are shortened here and
 * read on demand; the full menu and receipt stay under the wake's tool-result cap.
 */
export const DO_RECEIPT_RESULT_CHARS = 1_100;

type ShortenOptions = {
  readonly stringChars: number;
  readonly arrayItems: number;
  readonly objectKeys: number;
  readonly scalarsFirst: boolean;
};

const shorten = (value: unknown, options: ShortenOptions): unknown => {
  if (typeof value === 'string')
    return value.length > options.stringChars ? `${value.slice(0, options.stringChars)}…` : value;
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) {
    const items = value.slice(0, options.arrayItems).map((item) => shorten(item, options));
    if (value.length > options.arrayItems)
      return {
        total: value.length,
        items,
        more: `另有 ${value.length - options.arrayItems} 项：需要时用同一操作分页（limit/offset）或缩小范围再查`,
      };
    return items;
  }
  const entries = Object.entries(value);
  const ordered = options.scalarsFirst
    ? [
        ...entries.filter(([, entry]) => entry === null || typeof entry !== 'object'),
        ...entries.filter(([, entry]) => entry !== null && typeof entry === 'object'),
      ]
    : entries;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of ordered.slice(0, options.objectKeys))
    out[key] = shorten(entry, options);
  if (entries.length > options.objectKeys)
    out.more = `另有 ${entries.length - options.objectKeys} 个字段未展开`;
  return out;
};

/** A do result within `maxChars`: short results unchanged, long lists/strings shortened. */
export function compactDoResult(value: unknown, maxChars = DO_RECEIPT_RESULT_CHARS): unknown {
  const full = JSON.stringify(value ?? null) ?? 'null';
  if (full.length <= maxChars) return value ?? null;
  for (const options of [
    { stringChars: 120, arrayItems: 15, objectKeys: 10, scalarsFirst: true },
    { stringChars: 80, arrayItems: 10, objectKeys: 8, scalarsFirst: true },
    { stringChars: 60, arrayItems: 4, objectKeys: 8, scalarsFirst: true },
    { stringChars: 45, arrayItems: 2, objectKeys: 6, scalarsFirst: false },
    { stringChars: 40, arrayItems: 1, objectKeys: 4, scalarsFirst: false },
  ] as const) {
    const candidate = shorten(value, options);
    if ((JSON.stringify(candidate) ?? '').length <= maxChars) return candidate;
  }
  return {
    preview: full.slice(0, Math.max(20, maxChars - 140)),
    originalChars: full.length,
    note: '结果较长，这里只留开头；需要时用同一操作或 look 分页再查。',
  };
}

export type DoReceiptDifference = {
  readonly field: 'unitPrice';
  readonly from?: string;
  readonly to: string;
};

export type DoReceiptInput = {
  readonly result: unknown;
  readonly at: string | number;
  readonly differences: readonly DoReceiptDifference[];
  readonly source: string;
  readonly menuNow: readonly string[];
  /** A trade receipt always sits at the head of `data`, ahead of the action's other fields. */
  readonly receipt?: Readonly<Record<string, unknown>>;
};

/**
 * The receipt's `data` in order: the action's result fields first (compact; contract-compatible
 * with callers that read them directly, e.g. `proposed`/`id`), then time, differences, source,
 * and menuNow. A non-object result sits under `result`.
 */
export function doReceiptData(input: DoReceiptInput): Record<string, unknown> {
  const compact = compactDoResult(input.result);
  const base =
    compact !== null && typeof compact === 'object' && !Array.isArray(compact)
      ? (compact as Record<string, unknown>)
      : { result: compact };
  const existing =
    base.receipt !== null && typeof base.receipt === 'object' && !Array.isArray(base.receipt)
      ? (base.receipt as Readonly<Record<string, unknown>>)
      : undefined;
  const receipt = input.receipt ?? existing;
  const rest = { ...base };
  delete rest.receipt;
  return {
    ...(receipt === undefined ? {} : { receipt }),
    ...rest,
    at: input.at,
    differences: input.differences,
    source: input.source,
    menuNow: input.menuNow,
  };
}
