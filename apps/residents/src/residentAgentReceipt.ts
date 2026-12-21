/**
 * Coding-Agent-native plain-text & compact TSV receipt formatter for the resident harness.
 *
 * Reads the Worker's single-layer `OpenToolResult` envelope BEFORE serializing `role: "tool"`
 * content fed to the LLM:
 * - Mutation success -> 1–4 concise Chinese lines with human times, key IDs, and effects (saves 60%–85%).
 * - `query_table` read -> compact TSV tables (header + rows, empty columns omitted) + `<system>` footer.
 * - Failure -> `Error [<code>]: <message>\nNext: <snake_case hint>\nCandidates:\n- <id>: ...`.
 *
 * Raw structured payloads remain untouched in telemetry / trace / turn logs.
 */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const NON_EMPTY_STR = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

const SKIP_RAW_META_KEYS = new Set([
  'ok',
  'tool',
  'revision',
  'simulationTime',
  'expectedRevision',
  'commandType',
  'envelope',
  'version',
]);

const RAW_MS_TIME_KEY_RE = /(?:At|Time|Timestamp|Until|Expires)$/u;

/**
 * Unwrap the Worker's single-layer `OpenToolResult` envelope into
 * `{ ok, data, effects, errorObj }`.
 */
export function unwrapWorkerEnvelope(raw: Record<string, unknown>): {
  readonly ok: boolean;
  readonly data: unknown;
  readonly effects: readonly string[];
  readonly errorObj: Record<string, unknown> | undefined;
} {
  if (raw.ok !== true) {
    return {
      ok: false,
      data: raw.data,
      effects: [],
      errorObj: raw,
    };
  }

  return {
    ok: true,
    data: raw.data !== undefined ? raw.data : raw,
    effects: Array.isArray(raw.effects)
      ? raw.effects.filter((x): x is string => typeof x === 'string' && x.trim() !== '')
      : [],
    errorObj: undefined,
  };
}

function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'string') return value.replace(/[\t\r\n]+/gu, ' ').trim();
  if (Array.isArray(value)) {
    if (value.length === 0) return '';
    if (value.every((v) => v === null || typeof v !== 'object')) {
      return value
        .map((v) => formatCellValue(v))
        .filter(Boolean)
        .join(',');
    }
    return value
      .map((item) =>
        isRecord(item)
          ? Object.entries(item)
              .filter(([, v]) => v !== null && v !== undefined && v !== '')
              .map(([k, v]) => `${k}:${formatCellValue(v)}`)
              .join('/')
          : formatCellValue(item),
      )
      .filter(Boolean)
      .join('; ');
  }
  if (isRecord(value)) {
    return Object.entries(value)
      .filter(([, v]) => v !== null && v !== undefined && v !== '')
      .map(([k, v]) => `${k}=${formatCellValue(v)}`)
      .join(',');
  }
  return '';
}

function isRawMsEpoch(key: string, value: unknown): boolean {
  return (
    typeof value === 'number' &&
    value >= 86_400_000 &&
    (RAW_MS_TIME_KEY_RE.test(key) || key === 'at' || key === 'timestamp')
  );
}

/** Format an array of homogeneous objects into a compact TSV table (header + 1 line per row). */
function renderCompactTsvTable(rows: readonly unknown[]): { text: string; count: number } {
  if (rows.length === 0) return { text: '(空)', count: 0 };
  const recordRows = rows.filter(isRecord);
  if (recordRows.length === 0) {
    return {
      text: rows.map((r) => `- ${formatCellValue(r)}`).join('\n'),
      count: rows.length,
    };
  }

  // Collect keys while skipping internal meta and raw ms timestamps when a human string exists.
  const allKeys: string[] = [];
  const keySet = new Set<string>();
  for (const row of recordRows) {
    for (const [key, val] of Object.entries(row)) {
      if (SKIP_RAW_META_KEYS.has(key)) continue;
      if (isRawMsEpoch(key, val) && (`${key}Text` in row || 'time' in row || 'atText' in row)) {
        continue;
      }
      if (!keySet.has(key)) {
        keySet.add(key);
        allKeys.push(key);
      }
    }
  }

  // Drop columns that are empty across every row.
  const activeKeys = allKeys.filter((k) =>
    recordRows.some((row) => formatCellValue(row[k]) !== ''),
  );
  if (activeKeys.length === 0) return { text: '(空)', count: 0 };

  const header = activeKeys.join('\t');
  const lines = recordRows.map((row) => activeKeys.map((k) => formatCellValue(row[k])).join('\t'));
  return { text: [header, ...lines].join('\n'), count: recordRows.length };
}

/** Render `query_table` structured output as compact TSV tables + `<system>` metadata footer. */
export function formatQueryTable(
  data: unknown,
  topic: string,
  args: Readonly<Record<string, unknown>> = {},
): string {
  const sections: string[] = [];
  let totalRows = 0;

  if (Array.isArray(data)) {
    const rendered = renderCompactTsvTable(data);
    sections.push(rendered.text);
    totalRows = rendered.count;
  } else if (isRecord(data)) {
    const scalars: string[] = [];
    const tables: { key: string; text: string; count: number }[] = [];

    for (const [key, val] of Object.entries(data)) {
      if (SKIP_RAW_META_KEYS.has(key)) continue;
      if (val === null || val === undefined || val === '') continue;
      if (isRawMsEpoch(key, val)) continue;

      if (Array.isArray(val)) {
        if (val.length === 0) continue;
        const rendered = renderCompactTsvTable(val);
        tables.push({ key, text: rendered.text, count: rendered.count });
        totalRows += rendered.count;
      } else if (isRecord(val)) {
        const entries = Object.entries(val).filter(
          ([k, v]) => !SKIP_RAW_META_KEYS.has(k) && v !== null && v !== undefined && v !== '',
        );
        if (entries.length === 0) continue;
        const allValuesRecords = entries.every(([, v]) => isRecord(v));
        if (allValuesRecords && entries.length >= 2) {
          const rows = entries.map(([k, v]) => ({ key: k, ...(v as Record<string, unknown>) }));
          const rendered = renderCompactTsvTable(rows);
          tables.push({ key, text: rendered.text, count: rendered.count });
          totalRows += rendered.count;
        } else {
          scalars.push(`${key}: ${formatCellValue(val)}`);
        }
      } else {
        scalars.push(`${key}=${formatCellValue(val)}`);
      }
    }

    if (scalars.length > 0) sections.push(scalars.join(' | '));
    for (const table of tables) {
      sections.push(`## ${table.key} (${table.count})\n${table.text}`);
    }
    if (sections.length === 0) sections.push('(无匹配记录)');
  } else if (data !== null && data !== undefined) {
    sections.push(formatCellValue(data));
  } else {
    sections.push('(无记录)');
  }

  const footerBits = [`topic=${topic}`, `rows=${totalRows}`];
  const scope = NON_EMPTY_STR(args.scope);
  const side = NON_EMPTY_STR(args.side);
  const filterTarget = NON_EMPTY_STR(args.filter_target) ?? NON_EMPTY_STR(args.target);
  const placeId = NON_EMPTY_STR(args.place_id) ?? NON_EMPTY_STR(args.place);
  if (scope !== undefined && scope !== 'all') footerBits.push(`scope=${scope}`);
  if (side !== undefined && side !== 'all') footerBits.push(`side=${side}`);
  if (filterTarget !== undefined) footerBits.push(`filter=${filterTarget}`);
  if (placeId !== undefined) footerBits.push(`place=${placeId}`);

  const body = sections.join('\n\n');
  return `${body}\n<system>${footerBits.join(' ')}</system>`;
}

const KEY_FACT_PRIORITY = [
  'id',
  'orderId',
  'offerId',
  'parcelId',
  'processId',
  'permitId',
  'enterpriseId',
  'firmId',
  'firmName',
  'caseId',
  'proposed',
  'agreementId',
  'obligationId',
  'loanId',
  'depositId',
  'postId',
  'messageId',
  'placeName',
  'placeId',
  'status',
  'commodity',
  'quantity',
  'unitPriceYuan',
  'priceYuan',
  'totalYuan',
  'amountYuan',
  'paidYuan',
  'balanceYuan',
  'cashYuan',
  'earnedYuan',
  'daysWorked',
  'alreadyHere',
  'alreadyAwake',
  'alreadySettled',
  'alreadyActive',
  'stopped',
  'choice',
  'candidateName',
  'office',
  'minutes',
  'hours',
  'wakeAtText',
  'arrivesAtText',
  'dueText',
  'summary',
  'message',
  'note',
] as const;

/** Render a mutation tool's success result as 1–4 concise Chinese plain-text lines. */
export function formatMutationReceipt(
  toolName: string,
  data: unknown,
  effects: readonly string[] = [],
): string {
  const lines: string[] = [];

  for (const eff of effects) {
    lines.push(eff.trim());
  }

  if (isRecord(data)) {
    const picked: string[] = [];
    const seenKeys = new Set<string>();
    for (const key of KEY_FACT_PRIORITY) {
      if (!(key in data)) continue;
      const val = data[key];
      if (val === null || val === undefined || val === '' || val === false) continue;
      if (isRawMsEpoch(key, val)) continue;
      seenKeys.add(key);
      const formatted = formatCellValue(val);
      if (formatted === '') continue;
      if (key === 'message' || key === 'note') {
        if (!lines.some((l) => l.includes(formatted))) lines.push(formatted);
      } else {
        picked.push(`${key}=${formatted}`);
      }
    }
    // Include up to 4 additional informative flat fields not already captured.
    let extra = 0;
    for (const [key, val] of Object.entries(data)) {
      if (seenKeys.has(key) || SKIP_RAW_META_KEYS.has(key)) continue;
      if (extra >= 4) break;
      if (val === null || val === undefined || val === '' || val === false) continue;
      if (isRawMsEpoch(key, val)) continue;
      if (typeof val === 'object') {
        if (key === 'routine' && isRecord(val)) {
          const rid = formatCellValue(val.id ?? val.routineId);
          if (rid !== '') {
            picked.push(`habit_id=${rid}`);
            extra++;
          }
        }
        continue;
      }
      const formatted = formatCellValue(val);
      if (formatted !== '') {
        picked.push(`${key}=${formatted}`);
        extra++;
      }
    }
    if (picked.length > 0) {
      const compactLine = picked.join(', ');
      if (lines.length === 0) lines.push(`${toolName} 完成：${compactLine}`);
      else if (lines.length < 3) lines.push(compactLine);
    }
  } else if (typeof data === 'string' && data.trim() !== '') {
    lines.push(data.trim());
  }

  if (lines.length === 0) return `${toolName} 完成。`;
  return lines.slice(0, 4).join('\n');
}

/** Render a failure envelope in crisp Coding-Agent style with `Next:` hints passed straight through. */
export function formatErrorReceipt(errObj: Readonly<Record<string, unknown>>): string {
  const code = NON_EMPTY_STR(errObj.error) ?? 'error';
  const rawMessage = NON_EMPTY_STR(errObj.message) ?? code;
  const rawNext = NON_EMPTY_STR(errObj.next);
  const lines = [`Error [${code}]: ${rawMessage}`];

  if (rawNext !== undefined) {
    lines.push(`Next: ${rawNext}`);
  }

  if (Array.isArray(errObj.candidates) && errObj.candidates.length > 0) {
    lines.push('Candidates:');
    for (const item of errObj.candidates.slice(0, 8)) {
      if (!isRecord(item)) continue;
      const id = formatCellValue(item.id);
      const name = formatCellValue(item.name);
      const detail = formatCellValue(item.detail);
      const label = [name, detail].filter(Boolean).join(' · ');
      lines.push(label === '' ? `- ${id}` : `- ${id}: ${label}`);
    }
  }

  if (errObj.current !== undefined && errObj.current !== null && isRecord(errObj.current)) {
    const summaryBits = Object.entries(errObj.current)
      .filter(
        ([k, v]) =>
          !SKIP_RAW_META_KEYS.has(k) && v !== null && v !== undefined && !isRawMsEpoch(k, v),
      )
      .slice(0, 6)
      .map(([k, v]) => `${k}=${formatCellValue(v)}`)
      .filter((s) => !s.endsWith('='));
    if (summaryBits.length > 0) lines.push(`Current: ${summaryBits.join(', ')}`);
  }

  return lines.join('\n');
}

/** Format a raw Worker tool response into concise plain text (or TSV table for `query_table`). */
export function formatWorkerReceipt(
  toolName: string,
  raw: Record<string, unknown>,
  v2Args: Readonly<Record<string, unknown>> = {},
): { readonly ok: boolean; readonly content: string } {
  const unwrapped = unwrapWorkerEnvelope(raw);
  if (!unwrapped.ok || unwrapped.errorObj !== undefined) {
    return {
      ok: false,
      content: formatErrorReceipt(unwrapped.errorObj ?? { error: 'error', message: '操作失败' }),
    };
  }
  if (toolName === 'query_table') {
    const topic = NON_EMPTY_STR(v2Args.topic) ?? 'query';
    return {
      ok: true,
      content: formatQueryTable(unwrapped.data, topic, v2Args),
    };
  }
  return {
    ok: true,
    content: formatMutationReceipt(toolName, unwrapped.data, unwrapped.effects),
  };
}

/** Format a plain-text error directly from Residents validation/routing. */
export function formatLocalError(
  code: string,
  message: string,
  next?: string,
  candidates?: readonly { readonly id: string; readonly name?: string; readonly detail?: string }[],
): { readonly ok: false; readonly content: string } {
  return {
    ok: false,
    content: formatErrorReceipt({
      error: code,
      message,
      ...(next === undefined ? {} : { next }),
      ...(candidates === undefined ? {} : { candidates }),
    }),
  };
}

/** Format a local `memory.recall` / `memory.remember` / `schedule.wait` outcome into crisp text. */
export function formatLocalReceipt(
  toolName: string,
  rawContent: string,
  fallbackOk: boolean,
): { readonly ok: boolean; readonly content: string } {
  if (rawContent.startsWith('Error [')) return { ok: false, content: rawContent };
  try {
    const parsed: unknown = JSON.parse(rawContent);
    if (!isRecord(parsed)) return { ok: fallbackOk, content: rawContent };
    if (parsed.ok === false || !fallbackOk) {
      return { ok: false, content: formatErrorReceipt(parsed) };
    }
    if (toolName === 'recall_memory') {
      const items = Array.isArray(parsed.items)
        ? parsed.items
        : isRecord(parsed.data) && Array.isArray(parsed.data.items)
          ? parsed.data.items
          : undefined;
      if (items !== undefined) {
        const total =
          typeof parsed.total === 'number'
            ? parsed.total
            : isRecord(parsed.data) && typeof parsed.data.total === 'number'
              ? parsed.data.total
              : items.length;
        const rendered = renderCompactTsvTable(items);
        return {
          ok: true,
          content: `${rendered.text}\n<system>topic=memory rows=${rendered.count} total=${total}</system>`,
        };
      }
      return { ok: true, content: formatQueryTable(parsed.data ?? parsed, 'memory') };
    }
    if (toolName === 'remember_note') {
      const id =
        NON_EMPTY_STR(parsed.id) ??
        NON_EMPTY_STR(isRecord(parsed.data) ? parsed.data.id : undefined) ??
        NON_EMPTY_STR(parsed.entryId) ??
        NON_EMPTY_STR(parsed.intentionId);
      return {
        ok: true,
        content: id !== undefined ? `已记入个人记忆（${id}）。` : '已记入个人记忆。',
      };
    }
    if (toolName === 'wait_until') {
      const data = isRecord(parsed.data) ? parsed.data : parsed;
      const wakeAt =
        NON_EMPTY_STR(data.wakeAtText) ??
        NON_EMPTY_STR(data.untilText) ??
        NON_EMPTY_STR(data.untilTime) ??
        NON_EMPTY_STR(data.until);
      const summary = NON_EMPTY_STR(data.summary);
      const bits = ['已安排结束本轮并等待'];
      if (wakeAt !== undefined) bits.push(`下次唤醒：${wakeAt}`);
      if (summary !== undefined) bits.push(`交接：${summary}`);
      return { ok: true, content: `${bits.join('；')}。` };
    }
    return {
      ok: true,
      content: formatMutationReceipt(toolName, parsed.data ?? parsed),
    };
  } catch {
    return { ok: fallbackOk, content: rawContent };
  }
}

/** Extract error code from either v2 plain-text (`Error [code]: ...`) or legacy JSON tool outputs. */
export function extractToolErrorCode(content: string): string | undefined {
  const plainMatch = /^Error \[([^\]]+)\]:/u.exec(content);
  if (plainMatch?.[1] !== undefined) return plainMatch[1];
  try {
    const parsed: unknown = JSON.parse(content);
    if (isRecord(parsed) && typeof parsed.error === 'string') return parsed.error;
  } catch {
    // Non-JSON without Error prefix
  }
  return undefined;
}
