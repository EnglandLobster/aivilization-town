/**
 * Coding-Agent-native plain-text & compact TSV receipt formatter for `ai-native-v2`.
 *
 * Unwraps the Worker's double-nested JSON envelope (`OpenToolResult { ok, data: AiToolOk | AiToolErr }`)
 * BEFORE serializing `role: "tool"` content fed to the LLM:
 * - Mutation success -> 1–4 concise Chinese lines with human times, key IDs, and effects (saves 60%–85%).
 * - `query_table` read -> compact TSV tables (header + rows, empty columns omitted) + `<system>` footer.
 * - Failure -> `Error [<code>]: <message>\nNext: <v2 snake_case hint>\nCandidates:\n- <id>: ...`.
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

const CAMEL_TO_SNAKE_PARAMS: readonly (readonly [RegExp, string])[] = [
  [/\basEnterpriseId\b/gu, 'as_enterprise_id'],
  [/\bmaxBudgetYuan\b/gu, 'max_budget_yuan'],
  [/\bmaxPriceYuan\b/gu, 'max_price_yuan'],
  [/\bmaxFareYuan\b/gu, 'max_fare_yuan'],
  [/\bamountYuan\b/gu, 'amount_yuan'],
  [/\bpriceYuan\b/gu, 'unit_price_yuan'],
  [/\bareaSqm\b/gu, 'area_sqm'],
  [/\brateBps\b/gu, 'rate_bps'],
  [/\bfirmId\b/gu, 'firm_id'],
  [/\bparcelId\b/gu, 'parcel_id'],
  [/\bbankId\b/gu, 'bank_id'],
  [/\breplyTo\b/gu, 'reply_to_id'],
  [/\bretailPriceYuan\b/gu, 'retail_price_yuan'],
  [/\btargetShelf\b/gu, 'target_shelf'],
  [/\btargetStock\b/gu, 'target_stock'],
  [/\bmaxBuyPriceYuan\b/gu, 'max_buy_price_yuan'],
  [/\bcashReserveYuan\b/gu, 'cash_reserve_yuan'],
  [/\bautoRestock\b/gu, 'auto_restock'],
  [/\bpreferLocal\b/gu, 'prefer_local'],
];

/** Rewrite legacy v1 `tool({act:...})` hints in Worker self-heal messages into exact v2 snake_case calls. */
export function rewriteV1HintsToV2(text: string): string {
  let out = text;

  // Query hints
  out = out.replace(/\bquery\(\{([^}]*)\}\)/gu, (_m, inner: string) => {
    const rewritten = inner
      .replace(/\btarget\s*:/gu, 'filter_target=')
      .replace(/\bplace\s*:/gu, 'place_id=')
      .replace(/\b(\w+)\s*:/gu, '$1=');
    return `query_table(${rewritten})`;
  });

  // Recall / Remember / Wait / Habit
  out = out.replace(/\brecall\(\{([^}]*)\}\)/gu, (_m, inner: string) => {
    const rewritten = inner.replace(/\bplace\s*:/gu, 'place_id=').replace(/\b(\w+)\s*:/gu, '$1=');
    return `recall_memory(${rewritten})`;
  });
  out = out.replace(/\bremember\(\{([^}]*)\}\)/gu, (_m, inner: string) => {
    const rewritten = inner.replace(/\bref\s*:/gu, 'ref_id=').replace(/\b(\w+)\s*:/gu, '$1=');
    return `remember_note(${rewritten})`;
  });
  out = out.replace(/\bwait\(\{([^}]*)\}\)/gu, (_m, inner: string) => {
    const rewritten = inner.replace(/\buntil\s*:/gu, 'until_time=').replace(/\b(\w+)\s*:/gu, '$1=');
    return `wait_until(${rewritten})`;
  });
  out = out.replace(/\bhabit\(\{([^}]*)\}\)/gu, (_m, inner: string) => {
    const rewritten = inner
      .replace(/\bat\s*:/gu, 'at_time=')
      .replace(/\buntil\s*:/gu, 'until_time=')
      .replace(/\bbelow\s*:/gu, 'below_threshold=')
      .replace(/\b(\w+)\s*:/gu, '$1=');
    return `manage_habit(${rewritten})`;
  });

  // Go
  out = out.replace(/\bgo\(\{([^}]*)\}\)/gu, (_m, inner: string) => {
    const rewritten = inner
      .replace(/\bto\s*:/gu, 'destination=')
      .replace(/\bhow\s*:/gu, 'mode=')
      .replace(/\b(\w+)\s*:/gu, '$1=');
    return `go_to(${rewritten})`;
  });

  // Live -> decomposed v2 tools
  out = out.replace(/\blive\(\{([^}]*)\}\)/gu, (_m, inner: string) => {
    const actMatch = /\bact\s*:\s*["']([^"']+)["']/u.exec(inner);
    const act = actMatch?.[1];
    const clean = inner.replace(/\bact\s*:\s*["'][^"']+["']\s*,?\s*/gu, '').trim();
    if (act === 'eat' || act === 'consume') {
      const args = clean.replace(/\btarget\s*:/gu, 'item=').replace(/\b(\w+)\s*:/gu, '$1=');
      return `eat_or_use(${args})`;
    }
    if (act === 'sleep' || act === 'wake' || act === 'play' || act === 'repair') {
      const args = clean
        .replace(/\bquantity\s*:/gu, 'hours=')
        .replace(/\btarget\s*:/gu, 'target_item=')
        .replace(/\b(\w+)\s*:/gu, '$1=');
      return `sleep_or_rest(action="${act}"${args ? `, ${args}` : ''})`;
    }
    if (act === 'doctor' || act === 'study' || act === 'exam') {
      const args = clean
        .replace(/\btarget\s*:/gu, 'subject_or_level=')
        .replace(/\bquantity\s*:/gu, 'hours=')
        .replace(/\bplace\s*:/gu, 'place_id=')
        .replace(/\b(\w+)\s*:/gu, '$1=');
      return `health_or_study(action="${act}"${args ? `, ${args}` : ''})`;
    }
    if (act === 'work' || act === 'stop') {
      const v2Act = act === 'work' ? 'start' : 'stop';
      const args = clean
        .replace(/\btarget\s*:/gu, 'recipe_id=')
        .replace(/\bquantity\s*:/gu, 'hours=')
        .replace(/\bplace\s*:/gu, 'firm_id=')
        .replace(/\b(\w+)\s*:/gu, '$1=');
      return `work_shift(action="${v2Act}"${args ? `, ${args}` : ''})`;
    }
    if (act === 'outwork_depart' || act === 'outwork_return' || act === 'outwork_leave') {
      const v2Act = act.replace(/^outwork_/u, '');
      const args = clean
        .replace(/\btarget\s*:/gu, 'destination_id=')
        .replace(/\b(\w+)\s*:/gu, '$1=');
      return `outwork_trip(action="${v2Act}"${args ? `, ${args}` : ''})`;
    }
    if (act === 'outwork_stay') {
      return 'wait_until(summary="继续在外打工")';
    }
    if (act === 'home_move' || act === 'home_leave' || act === 'utility_connect') {
      const args = clean
        .replace(/\b(?:place|target)\s*:/gu, 'parcel_id=')
        .replace(/\b(\w+)\s*:/gu, '$1=');
      return `manage_property(action="${act}"${args ? `, ${args}` : ''})`;
    }
    if (act === 'migrate' || act === 'naturalize') {
      const args = clean.replace(/\b(\w+)\s*:/gu, '$1=');
      return `civic_governance(action="${act}"${args ? `, ${args}` : ''})`;
    }
    return `work_shift(${clean.replace(/\b(\w+)\s*:/gu, '$1=')})`;
  });

  // Trade -> decomposed v2 tools
  out = out.replace(/\btrade\(\{([^}]*)\}\)/gu, (_m, inner: string) => {
    const actMatch = /\bact\s*:\s*["']([^"']+)["']/u.exec(inner);
    const act = actMatch?.[1];
    const clean = inner.replace(/\bact\s*:\s*["'][^"']+["']\s*,?\s*/gu, '').trim();
    if (act === 'buy' || act === 'online_buy') {
      const args = clean
        .replace(/\bitem\s*:/gu, 'item_or_offer_id=')
        .replace(/\bpriceYuan\s*:/gu, 'max_price_yuan=')
        .replace(/\bplace\s*:/gu, 'place_id=')
        .replace(/\b(\w+)\s*:/gu, '$1=');
      const online = act === 'online_buy' ? ', online=true' : '';
      return `market_buy(${args}${online})`;
    }
    if (act === 'sell' || act === 'reprice' || act === 'withdraw' || act === 'stall') {
      const v2Act = act === 'sell' ? 'list' : act;
      const args = clean
        .replace(
          /\bitem\s*:/gu,
          act === 'reprice' || act === 'withdraw' ? 'offer_id=' : 'commodity=',
        )
        .replace(/\bpriceYuan\s*:/gu, 'unit_price_yuan=')
        .replace(/\bplace\s*:/gu, 'place_id=')
        .replace(/\b(\w+)\s*:/gu, '$1=');
      return `market_sell(action="${v2Act}"${args ? `, ${args}` : ''})`;
    }
    if (
      act === 'import' ||
      act === 'export' ||
      act === 'intertown_buy' ||
      act === 'intertown_sell'
    ) {
      const args = clean
        .replace(/\bitem\s*:/gu, 'commodity=')
        .replace(/\bpriceYuan\s*:/gu, 'unit_price_yuan=')
        .replace(/\bplace\s*:/gu, 'partner_town_id=')
        .replace(/\b(\w+)\s*:/gu, '$1=');
      return `port_or_intertown_trade(action="${act}"${args ? `, ${args}` : ''})`;
    }
    if (
      act === 'order_deliver' ||
      act === 'order_confirm' ||
      act === 'order_refund' ||
      act === 'online_pickup' ||
      act === 'online_deliver' ||
      act === 'online_return'
    ) {
      const map: Record<string, string> = {
        order_deliver: 'deliver',
        order_confirm: 'confirm_receipt',
        order_refund: 'refund',
        online_pickup: 'pickup_online',
        online_deliver: 'deliver_gig',
        online_return: 'return_online',
      };
      const args = clean.replace(/\bitem\s*:/gu, 'order_id=').replace(/\b(\w+)\s*:/gu, '$1=');
      return `fulfill_order(action="${map[act]}"${args ? `, ${args}` : ''})`;
    }
    return `market_buy(${clean.replace(/\b(\w+)\s*:/gu, '$1=')})`;
  });

  // Business -> job_employment / set_shop_policy / manage_enterprise
  out = out.replace(/\bbusiness\(\{([^}]*)\}\)/gu, (_m, inner: string) => {
    const actMatch = /\bact\s*:\s*["']([^"']+)["']/u.exec(inner);
    const act = actMatch?.[1];
    const clean = inner.replace(/\bact\s*:\s*["'][^"']+["']\s*,?\s*/gu, '').trim();
    if (act === 'apply_job' || act === 'join' || act === 'leave' || act === 'claim_wage') {
      const v2Act = act === 'apply_job' ? 'apply' : act;
      const args = clean.replace(/\b(\w+)\s*:/gu, '$1=');
      return `job_employment(action="${v2Act}"${args ? `, ${args}` : ''})`;
    }
    if (act === 'set_policy') {
      const args = clean.replace(/\b(\w+)\s*:/gu, '$1=');
      return `set_shop_policy(${args})`;
    }
    const args = clean
      .replace(/\btarget\s*:/gu, act === 'layoff' ? 'employee_id=' : 'recipe_id=')
      .replace(/\bquantity\s*:/gu, 'open_slots=')
      .replace(/\bnote\s*:/gu, 'place_id=')
      .replace(/\b(\w+)\s*:/gu, '$1=');
    return `manage_enterprise(${act ? `action="${act}"${args ? ', ' : ''}` : ''}${args})`;
  });

  // Gov -> civic_governance / court_case
  out = out.replace(/\bgov\(\{([^}]*)\}\)/gu, (_m, inner: string) => {
    const actMatch = /\bact\s*:\s*["']([^"']+)["']/u.exec(inner);
    const act = actMatch?.[1];
    const clean = inner.replace(/\bact\s*:\s*["'][^"']+["']\s*,?\s*/gu, '').trim();
    if (
      act === 'case_file' ||
      act === 'file_case' ||
      act === 'case_answer' ||
      act === 'case_rule' ||
      act === 'case_withdraw'
    ) {
      const v2Act = act === 'file_case' ? 'case_file' : act;
      const mapped = v2Act.replace(/^case_/u, '') === 'file' ? 'file_case' : v2Act;
      const args = clean
        .replace(/\b(?:target|ref)\s*:/gu, 'target_id=')
        .replace(/\b(\w+)\s*:/gu, '$1=');
      return `court_case(action="${mapped}"${args ? `, ${args}` : ''})`;
    }
    if (act === 'elect') {
      const args = clean
        .replace(/\btarget\s*:/gu, 'office=')
        .replace(/\bvalue\s*:/gu, 'candidate_id=')
        .replace(/\b(\w+)\s*:/gu, '$1=');
      return `civic_governance(action="vote_election"${args ? `, ${args}` : ''})`;
    }
    if (act === 'vote') {
      const args = clean
        .replace(/\btarget\s*:/gu, 'bill_or_target_id=')
        .replace(/\bvalue\s*:/gu, 'choice=')
        .replace(/\b(\w+)\s*:/gu, '$1=');
      return `civic_governance(action="vote_bill"${args ? `, ${args}` : ''})`;
    }
    const v2Act =
      act === 'propose' ? 'propose_bill' : act === 'object' ? 'object_bill' : (act ?? undefined);
    const args = clean
      .replace(
        /\btarget\s*:/gu,
        act === 'stand' || act === 'withdraw_candidacy' ? 'office=' : 'bill_or_target_id=',
      )
      .replace(/\buntil\s*:/gu, 'until_time=')
      .replace(/\b(\w+)\s*:/gu, '$1=');
    return `civic_governance(${v2Act ? `action="${v2Act}"${args ? ', ' : ''}` : ''}${args})`;
  });

  // Social / Finance / Property
  out = out.replace(/\bsay\(\{([^}]*)\}\)/gu, (_m, inner: string) => {
    const rewritten = inner.replace(/\bto\s*:/gu, 'to_person=').replace(/\b(\w+)\s*:/gu, '$1=');
    return `speak_or_post(${rewritten})`;
  });
  out = out.replace(/\bpay\(\{([^}]*)\}\)/gu, (_m, inner: string) => {
    const rewritten = inner.replace(/\bto\s*:/gu, 'to_account=').replace(/\b(\w+)\s*:/gu, '$1=');
    return `transfer_pay(${rewritten})`;
  });
  out = out.replace(/\bpropose\(\{([^}]*)\}\)/gu, (_m, inner: string) => {
    const rewritten = inner
      .replace(/\bto\s*:/gu, 'to_person=')
      .replace(/\bcounter\s*:/gu, 'counter_ref_id=')
      .replace(/\bexpires\s*:/gu, 'expires_time=')
      .replace(/\b(\w+)\s*:/gu, '$1=');
    return `propose_agreement(${rewritten})`;
  });
  out = out.replace(/\brespond\(\{([^}]*)\}\)/gu, (_m, inner: string) => {
    const rewritten = inner
      .replace(/\bref\s*:/gu, 'ref_id=')
      .replace(/\bdue\s*:/gu, 'due_time=')
      .replace(/\bto\s*:/gu, 'to_person=')
      .replace(/\b(\w+)\s*:/gu, '$1=');
    return `respond_agreement(${rewritten})`;
  });
  out = out.replace(/\bproperty\(\{([^}]*)\}\)/gu, (_m, inner: string) => {
    const rewritten = inner
      .replace(/\bact\s*:/gu, 'action=')
      .replace(/\buse\s*:/gu, 'building_use=')
      .replace(/\bspec\s*:/gu, 'spec_or_decision=')
      .replace(/\bto\s*:/gu, 'to_person=')
      .replace(/\b(\w+)\s*:/gu, '$1=');
    return `manage_property(${rewritten})`;
  });
  out = out.replace(/\bbank\(\{([^}]*)\}\)/gu, (_m, inner: string) => {
    const rewritten = inner
      .replace(/\bact\s*:/gu, 'action=')
      .replace(/\btarget\s*:/gu, 'target_id=')
      .replace(/\b(\w+)\s*:/gu, '$1=');
    return `bank_account(${rewritten})`;
  });

  // Standalone snake_case parameter normalization in remaining prose
  for (const [pattern, replacement] of CAMEL_TO_SNAKE_PARAMS) {
    out = out.replace(pattern, replacement);
  }
  out = out.replace(/\border_confirm\b/gu, 'fulfill_order(action="confirm_receipt")');
  out = out.replace(/\border_deliver\b/gu, 'fulfill_order(action="deliver")');
  out = out.replace(/\border_refund\b/gu, 'fulfill_order(action="refund")');
  out = out.replace(/\bset_policy\b/gu, 'set_shop_policy');
  out = out.replace(/\bapply_job\b/gu, 'job_employment(action="apply")');

  return out;
}

/**
 * Unwrap the Worker's double-nested envelope:
 * `{ ok, data: { ok, tool, data, effects, error, message, next, candidates }, revision, simulationTime }`
 * -> `{ ok, payload, effects, errorObj }`.
 */
export function unwrapWorkerEnvelope(raw: Record<string, unknown>): {
  readonly ok: boolean;
  readonly innerOk: boolean;
  readonly data: unknown;
  readonly effects: readonly string[];
  readonly errorObj: Record<string, unknown> | undefined;
} {
  const outerOk = raw.ok === true;
  const inner = isRecord(raw.data) ? raw.data : undefined;

  if (inner !== undefined && typeof inner.ok === 'boolean') {
    const innerOk = inner.ok === true;
    const effects = Array.isArray(inner.effects)
      ? inner.effects.filter((x): x is string => typeof x === 'string' && x.trim() !== '')
      : [];
    if (!innerOk) {
      return {
        ok: false,
        innerOk: false,
        data: inner.data,
        effects,
        errorObj: inner,
      };
    }
    return {
      ok: outerOk && innerOk,
      innerOk: true,
      data: inner.data,
      effects,
      errorObj: undefined,
    };
  }

  if (!outerOk) {
    return {
      ok: false,
      innerOk: false,
      data: raw.data,
      effects: [],
      errorObj: raw,
    };
  }

  return {
    ok: true,
    innerOk: true,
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
export function formatQueryTableV2(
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

  const body = rewriteV1HintsToV2(sections.join('\n\n'));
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
export function formatMutationReceiptV2(
  toolName: string,
  data: unknown,
  effects: readonly string[] = [],
): string {
  const lines: string[] = [];

  for (const eff of effects) {
    lines.push(rewriteV1HintsToV2(eff.trim()));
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
        if (!lines.some((l) => l.includes(formatted))) lines.push(rewriteV1HintsToV2(formatted));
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
    lines.push(rewriteV1HintsToV2(data.trim()));
  }

  if (lines.length === 0) return `${toolName} 完成。`;
  return lines.slice(0, 4).join('\n');
}

/** Render a failure envelope in crisp Coding-Agent style with v2 snake_case `Next:` hints. */
export function formatErrorReceiptV2(errObj: Readonly<Record<string, unknown>>): string {
  const code = NON_EMPTY_STR(errObj.error) ?? 'error';
  const rawMessage = NON_EMPTY_STR(errObj.message) ?? code;
  const rawNext = NON_EMPTY_STR(errObj.next);
  const lines = [`Error [${code}]: ${rewriteV1HintsToV2(rawMessage)}`];

  if (rawNext !== undefined) {
    lines.push(`Next: ${rewriteV1HintsToV2(rawNext)}`);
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

/** Format a raw Worker tool response into concise v2 plain text (or TSV table for `query_table`). */
export function formatWorkerReceiptV2(
  toolName: string,
  raw: Record<string, unknown>,
  v2Args: Readonly<Record<string, unknown>> = {},
): { readonly ok: boolean; readonly content: string } {
  const unwrapped = unwrapWorkerEnvelope(raw);
  if (!unwrapped.ok || unwrapped.errorObj !== undefined) {
    return {
      ok: false,
      content: formatErrorReceiptV2(unwrapped.errorObj ?? { error: 'error', message: '操作失败' }),
    };
  }
  if (toolName === 'query_table') {
    const topic = NON_EMPTY_STR(v2Args.topic) ?? 'query';
    return {
      ok: true,
      content: formatQueryTableV2(unwrapped.data, topic, v2Args),
    };
  }
  return {
    ok: true,
    content: formatMutationReceiptV2(toolName, unwrapped.data, unwrapped.effects),
  };
}

/** Format a plain-text error directly from Residents validation/routing. */
export function formatLocalErrorV2(
  code: string,
  message: string,
  next?: string,
  candidates?: readonly { readonly id: string; readonly name?: string; readonly detail?: string }[],
): { readonly ok: false; readonly content: string } {
  return {
    ok: false,
    content: formatErrorReceiptV2({
      error: code,
      message,
      ...(next === undefined ? {} : { next }),
      ...(candidates === undefined ? {} : { candidates }),
    }),
  };
}

/** Format a local `memory.recall` / `memory.remember` / `schedule.wait` outcome into crisp text. */
export function formatLocalReceiptV2(
  toolName: string,
  rawContent: string,
  fallbackOk: boolean,
): { readonly ok: boolean; readonly content: string } {
  if (rawContent.startsWith('Error [')) return { ok: false, content: rawContent };
  try {
    const parsed: unknown = JSON.parse(rawContent);
    if (!isRecord(parsed)) return { ok: fallbackOk, content: rawContent };
    if (parsed.ok === false || !fallbackOk) {
      return { ok: false, content: formatErrorReceiptV2(parsed) };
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
      return { ok: true, content: formatQueryTableV2(parsed.data ?? parsed, 'memory') };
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
      content: formatMutationReceiptV2(toolName, parsed.data ?? parsed),
    };
  } catch {
    return { ok: fallbackOk, content: rewriteV1HintsToV2(rawContent) };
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
