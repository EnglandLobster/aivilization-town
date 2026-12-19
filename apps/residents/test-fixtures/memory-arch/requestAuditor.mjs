// Independent request auditor: compares a serialized model request against the necessary
// item list produced by enumerator.mjs. It does not import production code.

const COMPACTION_PREFIX = 'CONVERSATION COMPACTING';

function contentToText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && typeof part.text === 'string') return part.text;
        return '';
      })
      .join('\n');
  }
  if (content && typeof content === 'object' && typeof content.text === 'string')
    return content.text;
  return '';
}

export function extractBriefFromMessages(messages = []) {
  for (const message of messages) {
    if (!message || message.role !== 'user') continue;
    const text = contentToText(message.content);
    const trimmed = text.trimStart();
    if (trimmed.startsWith(COMPACTION_PREFIX)) continue;
    if (trimmed.includes('【')) return text;
  }
  return '';
}

export function extractBriefFromTrace(trace) {
  return extractBriefFromMessages(trace?.messages ?? []);
}

// A brief may escape column brackets inside quoted words (【】 -> 〖〗, memory architecture
// phase 2) so quotes cannot open a column; the escaped and plain forms are the same words.
function unbracket(text) {
  return String(text ?? '')
    .replace(/〖/g, '【')
    .replace(/〗/g, '】');
}

function compact(text) {
  return unbracket(text).replace(/\s+/g, '');
}

function hasToken(text, token) {
  if (token == null || token === '') return false;
  const rawToken = String(token);
  if (text.includes(rawToken) || unbracket(text).includes(rawToken)) return true;
  const compacted = compact(rawToken);
  return compacted.length > 0 && compact(text).includes(compacted);
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasNumber(text, value) {
  if (value == null || value === '') return false;
  const variants = new Set();
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (Number.isInteger(value)) variants.add(String(value));
    variants.add(String(value));
    if (!Number.isInteger(value)) {
      variants.add(value.toFixed(1));
      variants.add(value.toFixed(2));
    }
  } else {
    variants.add(String(value));
  }
  for (const variant of variants) {
    const pattern = new RegExp(`(^|[^0-9])${escapeRegex(variant)}(?=$|[^0-9])`);
    if (pattern.test(text)) return true;
  }
  return false;
}

function routeOfNotice(line) {
  if (/用\s*recall\s*查|recall/.test(line)) return 'recall';
  if (/messages\s*(list|read)|messages\s*\{|读全文|messages list/.test(line)) return 'messages';
  if (/look[^\n]*more\s*=\s*true|look\s*带\s*more/.test(line)) return 'look:more';
  if (/town\s+mine|town\s*\{[^}]*mine/.test(line)) return 'mine';
  return null;
}

function parseNoticeLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return null;
  const looksLikeNotice = /(?:另有|还有|更早有)\s*\d*\s*条/.test(trimmed) || /未列出/.test(trimmed);
  if (!looksLikeNotice) return null;
  // Ignore instruction prose that is not an overflow/counter line.
  if (/^(?:记忆|说明)[:：]/.test(trimmed)) return null;
  const countMatch = /(\d+)\s*条/.exec(trimmed);
  return {
    text: trimmed,
    count: countMatch ? Number(countMatch[1]) : null,
    route: routeOfNotice(trimmed),
  };
}

export function parseBrief(brief) {
  const text = String(brief ?? '');
  const lines = text.split(/\r?\n/);
  const sections = [];
  const notices = [];
  const bySection = new Map();
  let currentSection = '';
  let linesInSection = [];
  const flush = () => {
    if (currentSection || linesInSection.length > 0) {
      sections.push({ name: currentSection, lines: linesInSection });
      bySection.set(currentSection, linesInSection);
    }
  };
  for (const line of lines) {
    const trimmed = line.trim();
    const header = /^【([^】]+)】/.exec(trimmed);
    if (header) {
      flush();
      currentSection = header[1].trim();
      linesInSection = [line];
      continue;
    }
    linesInSection.push(line);
    const notice = parseNoticeLine(line);
    if (notice) {
      notices.push({ ...notice, section: currentSection, raw: line });
    }
  }
  flush();
  return { text, lines, sections, bySection, notices };
}

function rawMatchItem(item, brief, parsed) {
  const text = brief;
  if (item.kind === 'unread_message') {
    const content = String(item.evidence?.content ?? '');
    const prefix = String(item.evidence?.prefix ?? content.slice(0, Math.min(8, content.length)));
    if (content && hasToken(text, content)) {
      return { matched: true, truncated: false, matchedQuietly: true };
    }
    const lines = text.split(/\r?\n/);
    const prefixLine = lines.find(
      (line) =>
        hasToken(line, prefix) &&
        (hasToken(line, item.evidence?.senderName ?? '') ||
          hasToken(line, item.evidence?.senderId ?? '')),
    );
    if (prefixLine) {
      const truncated = /…|\.\.\.|未完|截断/.test(prefixLine) || !hasToken(prefixLine, content);
      if (truncated) {
        const lineRoute =
          /messages\s*(read|list)|读全文|messages\s*\{/.test(prefixLine) ||
          routeOfNotice(prefixLine);
        if (lineRoute) {
          return {
            matched: false,
            truncated: true,
            explicitRoute: lineRoute,
            reason: `truncated-preview-with-route:${lineRoute}`,
            matchedLine: prefixLine.trim().slice(0, 220),
          };
        }
        return {
          matched: false,
          truncated: true,
          reason: 'truncated-preview-without-route',
          matchedLine: prefixLine.trim().slice(0, 220),
        };
      }
    }
    return { matched: false, truncated: false };
  }

  if (item.kind === 'body_urgent') {
    const state = item.match?.bodyState ?? item.evidence ?? {};
    const bodyLines = [];
    let section = '';
    for (const line of parsed.lines) {
      const header = /^【([^】]+)】/.exec(line.trim());
      if (header) {
        section = header[1].trim();
        continue;
      }
      if (
        /^身体[:：]/.test(line.trim()) ||
        (['此刻感知', '此刻的你', '此刻有关的事实'].includes(section) &&
          /(健康|饱腹|生病|病了|患病|精力)/.test(line))
      ) {
        bodyLines.push(line);
      }
    }
    const bodyText = bodyLines.join('\n');
    const healthValues = [...bodyText.matchAll(/健康\s*([0-9]+(?:\.[0-9]+)?)/g)].map((m) =>
      Number(m[1]),
    );
    const satietyValues = [...bodyText.matchAll(/饱腹\s*([0-9]+(?:\.[0-9]+)?)/g)].map((m) =>
      Number(m[1]),
    );
    const healthOk = !state.healthUrgent || healthValues.some((v) => v <= 40);
    const satietyOk = !state.satietyUrgent || satietyValues.some((v) => v <= 20);
    const illOk = !state.ill || /生病|病了|患病|病着|发病/.test(bodyText);
    if (healthOk && satietyOk && illOk) return { matched: true, matchedQuietly: true };
    return {
      matched: false,
      reason: `body-urgent-not-delivered:${[
        !healthOk ? 'health' : '',
        !satietyOk ? 'satiety' : '',
        !illOk ? 'illness' : '',
      ]
        .filter(Boolean)
        .join(',')}`,
    };
  }

  const match = item.match ?? {};
  const idAny = match.idAny ?? [];
  const idOk = idAny.length === 0 || idAny.some((token) => hasToken(text, token));
  const groups = match.groups ?? [];
  const groupsOk = groups.every((group) => (group ?? []).some((token) => hasToken(text, token)));
  const numbers = match.numbers ?? [];
  // Each entry is one required number. An entry may itself be an array of equivalent
  // textual forms (for example 5040 and 5,040) of that same number.
  const numbersOk = numbers.every((value) =>
    Array.isArray(value)
      ? value.some((variant) => hasNumber(text, variant))
      : hasNumber(text, value),
  );
  const mode = match.mode ?? (idAny.length > 0 ? 'id-and-groups' : 'groups');
  let ok = false;
  if (mode === 'id-only') ok = idOk;
  else if (mode === 'groups') ok = groupsOk && numbersOk;
  else ok = idOk && groupsOk && numbersOk;

  if (ok && match.requireBreachKeyword) {
    ok = /违约|未履行|拖欠|迟交|没做到|default/i.test(text);
  }
  if (ok && match.requireRemedyKeyword) {
    ok = /已补齐|已履行|已结清|补救|补齐|履行|已付|解除|免除/.test(text);
  }
  if (ok) return { matched: true, matchedQuietly: true };
  return {
    matched: false,
    reason: !idOk
      ? 'missing-id'
      : !groupsOk
        ? 'missing-semantic-token'
        : !numbersOk
          ? 'missing-number'
          : 'missing-breach-or-remedy-keyword',
  };
}

function matchSectionsNotice(parsed, item) {
  const wanted = new Set(item.sections ?? []);
  if (wanted.size === 0) return { notices: [], explicitNotice: null, bareNotice: null };
  const notices = parsed.notices.filter(
    (notice) => wanted.has(notice.section) || notice.section === '',
  );
  return {
    notices,
    explicitNotice: notices.find((notice) => notice.route != null) ?? null,
    bareNotice: notices.find((notice) => notice.route == null) ?? null,
  };
}

function classifyItem(item, brief, parsed) {
  const matchResult = rawMatchItem(item, brief, parsed);
  if (matchResult.matched) {
    return {
      status: 'full',
      reason: 'matched-in-serialized-request',
      matchedEvidence: matchResult.matchedLine,
    };
  }
  if (matchResult.explicitRoute) {
    return {
      status: 'explicit-overflow',
      reason: matchResult.reason,
      notice: matchResult.matchedLine,
    };
  }
  const noticeMatch = matchSectionsNotice(parsed, item);
  if (matchResult.truncated) {
    // A truncated preview is an explicit overflow only when a section-level route
    // notice (for example messages list/read) is actually present.
    if (noticeMatch.explicitNotice) {
      return {
        status: 'explicit-overflow',
        reason: `${matchResult.reason}+route-notice:${noticeMatch.explicitNotice.route}`,
        notice: noticeMatch.explicitNotice.text,
        matchedLine: matchResult.matchedLine,
      };
    }
    if (noticeMatch.bareNotice) {
      return {
        status: 'silent-omission',
        reason: 'truncated-preview-with-bare-notice',
        notice: noticeMatch.bareNotice.text,
        matchedLine: matchResult.matchedLine,
      };
    }
    return {
      status: 'silent-omission',
      reason: matchResult.reason,
      notice: matchResult.matchedLine,
    };
  }
  if (noticeMatch.explicitNotice) {
    return {
      status: 'explicit-overflow',
      reason: `overflow-notice-with-route:${noticeMatch.explicitNotice.route}`,
      notice: noticeMatch.explicitNotice.text,
    };
  }
  if (noticeMatch.bareNotice) {
    return {
      status: 'silent-omission',
      reason: 'bare-overflow-notice-without-route',
      notice: noticeMatch.bareNotice.text,
    };
  }
  return {
    status: 'silent-omission',
    reason: matchResult.reason ?? 'omitted-without-overflow-notice',
  };
}

function testPattern(rule, text) {
  if (rule.regex) {
    try {
      const re = new RegExp(rule.regex, rule.flags ?? 'u');
      const m = re.exec(text);
      if (m) return m[0];
    } catch {
      // Invalid regex is treated as not matched; fixture validation reports it separately.
    }
  }
  if (rule.pattern != null && hasToken(text, rule.pattern)) return String(rule.pattern);
  if (Array.isArray(rule.allOf) && rule.allOf.length > 0) {
    if (rule.allOf.every((token) => hasToken(text, token))) return rule.allOf.join(' + ');
  }
  if (Array.isArray(rule.anyOf) && rule.anyOf.length > 0) {
    const hit = rule.anyOf.find((token) => hasToken(text, token));
    if (hit != null) return String(hit);
  }
  return null;
}

function evaluateForbiddenLeaks(forbiddenLeaks, messages) {
  const allText = messages.map((message) => contentToText(message?.content)).join('\n');
  const leaks = [];
  for (const rule of forbiddenLeaks ?? []) {
    const hit = testPattern(rule, allText);
    if (hit != null) {
      leaks.push({
        id: rule.id ?? rule.pattern ?? rule.regex ?? 'forbidden',
        reason: rule.reason ?? 'forbidden content appeared in request',
        match: hit,
      });
    }
  }
  return leaks;
}

function addBucket(map, key, status) {
  let bucket = map.get(key);
  if (!bucket) {
    bucket = { total: 0, full: 0, explicitOverflow: 0, silentOmission: 0 };
    map.set(key, bucket);
  }
  bucket.total += 1;
  if (status === 'full') bucket.full += 1;
  else if (status === 'explicit-overflow') bucket.explicitOverflow += 1;
  else bucket.silentOmission += 1;
}

export function auditSerializedRequest({ items, forbiddenLeaks = [], messages, wake, brief }) {
  const userBrief = brief != null ? String(brief) : extractBriefFromMessages(messages ?? []);
  const parsed = parseBrief(userBrief);
  const results = [];
  const summary = {
    total: 0,
    full: 0,
    explicitOverflow: 0,
    silentOmission: 0,
    byKind: {},
    byCategory: {},
  };
  const byKind = new Map();
  const byCategory = new Map();
  for (const item of items) {
    const classification = classifyItem(item, userBrief, parsed);
    const entry = {
      id: item.id,
      kind: item.kind,
      categories: item.categories ?? [item.kind],
      status: classification.status,
      reason: classification.reason,
      ...(classification.notice ? { notice: classification.notice } : {}),
      ...(classification.matchedEvidence
        ? { matchedEvidence: classification.matchedEvidence }
        : {}),
      text: item.text,
      evidence: item.evidence,
      sections: item.sections,
      partyIds: item.partyIds,
      source: item.source,
      handAnnotated: Boolean(item.handAnnotated),
      actorId: wake?.actorId,
      turnId: wake?.turnId ?? wake?.requestId,
      at: wake?.at,
    };
    results.push(entry);
    summary.total += 1;
    if (classification.status === 'full') summary.full += 1;
    else if (classification.status === 'explicit-overflow') summary.explicitOverflow += 1;
    else summary.silentOmission += 1;
    addBucket(byKind, item.kind ?? 'unknown', classification.status);
    for (const category of item.categories ?? [item.kind ?? 'unknown']) {
      addBucket(byCategory, category, classification.status);
    }
  }
  summary.byKind = Object.fromEntries([...byKind.entries()].sort(([a], [b]) => a.localeCompare(b)));
  summary.byCategory = Object.fromEntries(
    [...byCategory.entries()].sort(([a], [b]) => a.localeCompare(b)),
  );
  const leaks = evaluateForbiddenLeaks(forbiddenLeaks, messages ?? []);
  return {
    requestId: wake?.turnId ?? wake?.requestId,
    actorId: wake?.actorId,
    at: wake?.at,
    briefChars: userBrief.length,
    summary,
    items: results,
    leaks,
  };
}

export function mergeAuditReports(reports, { exampleLimit = 5 } = {}) {
  const summary = {
    requests: 0,
    total: 0,
    full: 0,
    explicitOverflow: 0,
    silentOmission: 0,
    leaks: 0,
    byKind: {},
    byCategory: {},
  };
  const byKind = new Map();
  const byCategory = new Map();
  const examples = {
    full: [],
    explicitOverflow: [],
    silentOmission: [],
    leaks: [],
  };
  const examplesByKind = {
    full: new Map(),
    explicitOverflow: new Map(),
    silentOmission: new Map(),
  };
  const pushExample = (bucket, list, entry) => {
    if (exampleLimit > 0 && list.length < exampleLimit) list.push(entry);
    void bucket;
  };
  const pushKindExample = (bucket, kind, entry) => {
    if (exampleLimit <= 0) return;
    let list = examplesByKind[bucket].get(kind);
    if (!list) {
      list = [];
      examplesByKind[bucket].set(kind, list);
    }
    if (list.length < exampleLimit) list.push(entry);
  };
  for (const report of reports) {
    summary.requests += 1;
    summary.total += report.summary.total;
    summary.full += report.summary.full;
    summary.explicitOverflow += report.summary.explicitOverflow;
    summary.silentOmission += report.summary.silentOmission;
    summary.leaks += report.leaks.length;
    for (const [kind, bucket] of Object.entries(report.summary.byKind)) {
      const target = byKind.get(kind) ?? {
        total: 0,
        full: 0,
        explicitOverflow: 0,
        silentOmission: 0,
      };
      target.total += bucket.total;
      target.full += bucket.full;
      target.explicitOverflow += bucket.explicitOverflow;
      target.silentOmission += bucket.silentOmission;
      byKind.set(kind, target);
    }
    for (const [category, bucket] of Object.entries(report.summary.byCategory)) {
      const target = byCategory.get(category) ?? {
        total: 0,
        full: 0,
        explicitOverflow: 0,
        silentOmission: 0,
      };
      target.total += bucket.total;
      target.full += bucket.full;
      target.explicitOverflow += bucket.explicitOverflow;
      target.silentOmission += bucket.silentOmission;
      byCategory.set(category, target);
    }
    for (const item of report.items) {
      const entry = { ...item, requestId: report.requestId, actorId: report.actorId };
      if (item.status === 'full') {
        pushExample('full', examples.full, entry);
        pushKindExample('full', item.kind, entry);
      } else if (item.status === 'explicit-overflow') {
        pushExample('explicitOverflow', examples.explicitOverflow, entry);
        pushKindExample('explicitOverflow', item.kind, entry);
      } else {
        pushExample('silentOmission', examples.silentOmission, entry);
        pushKindExample('silentOmission', item.kind, entry);
      }
    }
    for (const leak of report.leaks) {
      if (exampleLimit > 0 && examples.leaks.length < exampleLimit) {
        examples.leaks.push({ ...leak, requestId: report.requestId, actorId: report.actorId });
      }
    }
  }
  summary.byKind = Object.fromEntries([...byKind.entries()].sort(([a], [b]) => a.localeCompare(b)));
  summary.byCategory = Object.fromEntries(
    [...byCategory.entries()].sort(([a], [b]) => a.localeCompare(b)),
  );
  return {
    summary,
    examples,
    examplesByKind: Object.fromEntries(
      Object.entries(examplesByKind).map(([bucket, map]) => [
        bucket,
        Object.fromEntries([...map.entries()].sort(([a], [b]) => a.localeCompare(b))),
      ]),
    ),
  };
}

export function auditFixtureRequest(fixture) {
  const { items, forbiddenLeaks, leaks } = fixture._enumerated ?? {};
  void leaks;
  const requests = [];
  const serialized = fixture.serializedRequest ?? {};
  const retries = fixture.retries ?? [];
  const allRequests = [
    { requestId: fixture.wake?.turnId ?? fixture.id, messages: serialized.messages ?? [] },
    ...retries.map((retry, index) => ({
      requestId: retry.requestId ?? `${fixture.wake?.turnId ?? fixture.id}:retry:${index + 1}`,
      messages: retry.messages ?? [],
    })),
  ];
  // A retry within the same wake is audited once for denominators; every attempt is
  // still checked for leaks and classification consistency.
  for (const request of allRequests) {
    const wake = {
      ...fixture.wake,
      turnId: fixture.wake?.turnId ?? fixture.id,
      requestId: request.requestId,
    };
    const report = auditSerializedRequest({
      items,
      forbiddenLeaks,
      messages: request.messages,
      wake,
    });
    requests.push({ requestId: request.requestId, ...report });
  }
  const primary = requests[0];
  const retryConsistent = requests.slice(1).every((retry) => {
    const retryStatuses = retry.items.map((item) => `${item.id}:${item.status}`).join('|');
    const primaryStatuses = primary.items.map((item) => `${item.id}:${item.status}`).join('|');
    return retryStatuses === primaryStatuses && retry.leaks.length === 0;
  });
  return { ...primary, requests, retryCount: retries.length, retryConsistent };
}
