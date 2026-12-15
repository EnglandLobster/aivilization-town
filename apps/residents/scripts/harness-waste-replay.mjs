#!/usr/bin/env node
// Offline replay of a live run's wakes against the harness waste fixes. Read-only on the archive;
// no model and no network. It loads the recorded calls exactly as harness-probe does, runs the
// new pure parsers/resolvers on the recorded arguments where that decides acceptance, and marks
// the calls a fix prevents (a call after the child/reply call budget; a call whose handle the new
// menuNow/status replaces). For refusals that stay refused it records whether the reply now
// carries a reason and the current menu, and whether the original wake's next call was a look
// (the step the added menuNow makes unnecessary).
//
//   node apps/residents/scripts/harness-waste-replay.mjs ROOT [--from-sim MS] [--until-sim MS]
//        [--json OUT] [--md OUT]
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareTownCommand, parseTownCommand, g2Call } from '../dist/index.js';
import { resolvePlaceWritten, readCents, readQuantity } from '../../worker/dist/index.js';

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = argv.indexOf(name);
  return i < 0 ? fallback : argv[i + 1];
};
const roots = argv.filter((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'));
const fromSim = Number(flag('--from-sim', 0));
const untilSim = Number(flag('--until-sim', Number.MAX_SAFE_INTEGER));
const jsonOut = flag('--json');
const mdOut = flag('--md');
if (roots.length === 0) {
  console.error(
    'usage: harness-waste-replay.mjs ROOT [--from-sim MS] [--until-sim MS] [--json OUT]',
  );
  process.exit(2);
}
const root = roots[0];
const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

function* journal(dir) {
  const seg = join(dir, 'journal-segments');
  const files = existsSync(seg)
    ? readdirSync(seg)
        .filter((f) => f.endsWith('.jsonl'))
        .sort()
        .map((f) => join(seg, f))
    : [];
  files.push(join(dir, 'journal.jsonl'));
  for (const file of files) {
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, 'utf8').split('\n')) if (line) yield JSON.parse(line);
  }
}
function load(dir) {
  const manifest = parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) ?? {};
  const names = Object.fromEntries((manifest.residents ?? []).map((r) => [r.id, r.displayName]));
  const turnSim = new Map();
  for (const o of journal(dir))
    for (const t of o.turns ?? []) if (!turnSim.has(t.id)) turnSim.set(t.id, t.startedAt ?? o.at);
  const agentDir = join(dir, 'agent');
  const shared = {};
  for (const f of readdirSync(agentDir)) {
    if (f.startsWith('system-prompt-')) shared.system = readFileSync(join(agentDir, f), 'utf8');
  }
  const wakes = [];
  for (const actor of readdirSync(agentDir)) {
    if (!Object.hasOwn(names, actor)) continue;
    const residentDir = join(agentDir, actor);
    let files;
    try {
      files = readdirSync(residentDir);
    } catch {
      continue;
    }
    for (const f of files) {
      if (!/^turn-.*\.json$/u.test(f)) continue;
      const d = parse(readFileSync(join(residentDir, f), 'utf8'));
      if (d === undefined) continue;
      const sim = turnSim.get(d.turnId);
      if (sim === undefined || sim < fromSim || sim >= untilSim) continue;
      const user = (d.messages ?? []).find(
        (m) => m.role === 'user' && typeof m.content === 'string',
      );
      const tools = (d.messages ?? []).filter(
        (m) => m.role === 'tool' && typeof m.tool === 'string',
      );
      wakes.push({
        actor,
        turnId: d.turnId,
        sim,
        end: d.end,
        promptVersion: d.promptVersion,
        brief: user?.content ?? '',
        tools,
      });
    }
  }
  wakes.sort((a, b) => a.sim - b.sim || a.turnId.localeCompare(b.turnId));
  return { manifest, names, wakes, shared };
}

const errorOf = (m) => {
  const o = parse(m.output);
  if (o && typeof o === 'object') return { code: String(o.error ?? ''), data: o.data, out: o };
  const text = String(m.output ?? '');
  const head = /^(?:error: |town: )?([^\n]*)/u.exec(text)?.[1] ?? text;
  return { code: head, data: undefined, out: undefined };
};
const failed = (m) => {
  if (m.ok === false || m.ok === 'False') return true;
  if (m.tool === 'town' || m.tool === 'org' || m.tool === 'read_guide') {
    const text = String(m.output ?? '');
    return /^(error:|town: (cannot|no area|.* has no operation|.* is a group))/u.test(text);
  }
  return false;
};

function maxCallsOf(wake) {
  if (wake.promptVersion?.includes('child')) return 4;
  const brief = wake.brief;
  const reply = /最多\s*(\d+)\s*步/u.exec(brief);
  if (reply !== null) return Math.min(12, Number(reply[1]));
  return 40;
}

function categoryOf(m, f) {
  const code = f.code;
  if (
    (m.tool === 'do' || m.capability === 'affordances.do') &&
    (code === 'handle-not-here' || code === 'terms-changed')
  )
    return 'handle';
  if (
    (m.tool === 'go' || m.capability === 'body.plan') &&
    (code === 'state-drifted' || /unknown-(location|place)/u.test(code)) &&
    (f.data?.missing === true || /unknown/u.test(code))
  )
    return 'go';
  if (m.tool === 'note' || m.capability === 'cognition.update') return 'note';
  if (/amount-in-yuan-required|quantity-unreadable|max-price-in-yuan/u.test(code)) return 'amount';
  if (
    (m.tool === 'town' || m.tool === 'org') &&
    /^(town: (no area|.* has no operation|.* is a group|cannot read the command)|error: expected-flag)/u.test(
      String(m.output),
    )
  )
    return 'town-path';
  if (
    /employment-required|is busy with|insufficient [^:-]|not-at-a-place|already at|insufficient-labor-effort|wait-must-be-in-future/u.test(
      code,
    )
  )
    return 'own-status';
  return 'other';
}

function menuLineFor(wake, index, handle) {
  for (let j = index - 1; j >= 0; j -= 1) {
    const out = String(wake.tools[j]?.output ?? '');
    if (!out.includes(`[${handle}]`)) continue;
    try {
      const o = JSON.parse(out);
      const lines = [...(o.data?.menu ?? []), ...(o.data?.menuNow ?? [])];
      const found = lines.find((line) => line.includes(`[${handle}]`));
      if (found) return found;
    } catch {
      // not JSON tool output
    }
  }
  return wake.brief.split('\n').find((line) => line.includes(`[${handle}]`));
}

const loaded = load(root);
const locations = loaded.manifest.initialWorld?.locations ?? {};
const people = (loaded.manifest.residents ?? []).map((r) => ({
  id: r.id,
  displayName: r.displayName,
  locationId: loaded.manifest.initialWorld?.agents?.[r.id]?.locationId ?? null,
  residenceLocationId: loaded.manifest.initialWorld?.agents?.[r.id]?.residenceLocationId ?? null,
}));

const beforeByCategory = {};
const afterByCategory = {};
let beforeFailures = 0;
let fixed = 0;
let refusedWithHelp = 0;
let stepSaves = 0;
let lookAfterDoSameApp = 0;
let lookAfterDoAny = 0;
let lookTotal = 0;
let noteTotal = 0;
const fixedBy = {};
const helpBy = {};
const stepSavesBy = {};
const details = [];

const inc = (bucket, key, n = 1) => {
  bucket[key] = (bucket[key] ?? 0) + n;
};

for (const wake of loaded.wakes) {
  const maxCalls = maxCallsOf(wake);
  let runtimeCalls = 0;
  for (let index = 0; index < wake.tools.length; index += 1) {
    const m = wake.tools[index];
    const prev = index > 0 ? wake.tools[index - 1] : undefined;
    if (m.tool === 'look') {
      lookTotal += 1;
      if (prev && (prev.tool === 'do' || prev.capability === 'affordances.do') && !failed(prev)) {
        lookAfterDoAny += 1;
        try {
          const a = JSON.parse(prev.arguments ?? '{}');
          if (typeof a.app === 'string') lookAfterDoSameApp += 1;
        } catch {
          // ignore
        }
      }
    }
    if (m.tool === 'note' || m.capability === 'cognition.update') noteTotal += 1;
    if (m.capability != null) runtimeCalls += 1;
    if (!failed(m)) continue;
    const { code, data } = errorOf(m);
    const f = { code, data };
    const args = parse(m.arguments) ?? {};
    const category = categoryOf(m, f);
    beforeFailures += 1;
    inc(beforeByCategory, category);
    let outcome = 'remaining';
    let why = '';
    let help = false;

    if (category === 'go') {
      const found = resolvePlaceWritten(locations, String(args.to ?? ''), people);
      if (found?.kind === 'match') {
        outcome = 'fixed';
        why = `go: ${args.to} → ${found.id}`;
      } else if (found?.kind === 'ambiguous' || found?.kind === 'unknown') {
        help = true;
        why = 'go: 候选/说明';
      }
    } else if (code === 'turn-budget-exhausted') {
      // The call after a full call budget is not sent by the fixed wake loop.
      if (runtimeCalls > maxCalls) {
        outcome = 'fixed';
        why = `budget: 第 ${runtimeCalls} 个调用不会再发出（上限 ${maxCalls}）`;
      }
    } else if (category === 'note') {
      const call = g2Call('note', args);
      if (!('error' in call)) {
        outcome = 'fixed';
        why = 'note: 参数写法已接受';
      } else help = true;
    } else if (category === 'amount') {
      const line = String(data?.line ?? '');
      const usesQuantity = /quantity\s*[=：]/u.test(line);
      const currencyIn = (v) =>
        typeof v === 'string' && /[¥￥]|元|块|yuan|CNY/iu.test(v) ? readCents(v) : undefined;
      const fallback =
        currencyIn(args.quantity) ??
        currencyIn(args.text) ??
        (!usesQuantity ? readCents(args.quantity) : undefined);
      const acceptedAmount =
        code === 'amount-in-yuan-required' &&
        (readCents(args.amount) !== undefined || fallback !== undefined);
      const acceptedQty =
        code === 'quantity-unreadable' &&
        args.quantity !== undefined &&
        readQuantity(args.quantity) !== undefined;
      if (acceptedAmount || acceptedQty) {
        outcome = 'fixed';
        why = 'amount/quantity: 宽松解析已接受';
      } else help = true;
    } else if (category === 'town-path') {
      let command = String(args.command ?? '');
      if (m.tool === 'org' && /^\s*组织(?:\s+.*)?$/u.test(command) && args.args === undefined) {
        outcome = 'fixed';
        why = 'org 组织 → look app=组织';
      } else {
        const prepared = prepareTownCommand(command);
        const parsed = parseTownCommand(prepared.command);
        if (parsed.kind === 'operation') {
          const enumProps = parsed.operation.definition.inputSchema.properties.section?.enum;
          const flagsOnly = parsed.rest.every((w) => w.startsWith('-'));
          const positionalOk = parsed.rest.some(
            (w) =>
              enumProps?.includes(w) ||
              parsed.operation.definition.inputSchema.properties.id !== undefined,
          );
          if (flagsOnly || positionalOk || Object.keys(prepared.inlineArgs).length > 0) {
            outcome = 'fixed';
            why = `town: ${command} → ${prepared.command}`;
          } else help = true;
        } else help = true;
      }
    } else if (category === 'handle') {
      const handle = String(args.handle ?? '')
        .trim()
        .replace(/^\[|\]$/gu, '');
      const label = menuLineFor(wake, index, handle) ?? '';
      if (code === 'terms-changed') {
        // A changed price is no longer silently accepted: a worse price is refused with the new
        // price/current menu line (unless the resident gave a covering maxPrice on a buy).
        const newPrice = String(data?.currentPrice ?? '');
        const maxPrice = typeof args.maxPrice === 'string' ? args.maxPrice : undefined;
        if (newPrice !== '' && maxPrice !== undefined) {
          outcome = 'fixed';
          why = 'handle: 给了 maxPrice 覆盖现价';
        } else {
          help = true;
          why = 'handle: 价格变化已拒并给新价/当前菜单';
        }
      } else if (m.tool === 'do' && index > 0) {
        // A retried handle right after a success in the same wake that started travel/busy: the
        // success's menuNow/status used to leave the handle in view without saying it was busy.
        const prior = wake.tools[index - 1];
        const po = parse(prior.output);
        const activity = po?.data?.activity?.activity;
        if (
          (prior.tool === 'do' || prior.capability === 'affordances.do') &&
          prior.ok &&
          activity === 'travel'
        ) {
          outcome = 'fixed';
          why = 'state: 成功出发后的 menuNow 不再列旧句柄并写明在路上';
        } else help = true;
      } else help = true;
      if (label && /清运/.test(label)) why = why || 'handle: 垃圾已清完/数量变了';
    } else if (category === 'own-status') {
      if (
        /is busy with travel/u.test(code) &&
        index > 0 &&
        (wake.tools[index - 1].tool === 'do' ||
          wake.tools[index - 1].capability === 'affordances.do') &&
        wake.tools[index - 1].ok
      ) {
        outcome = 'fixed';
        why = 'state: 出发后的菜单/简报写明在路上并不再列该句柄';
      } else help = true;
    }

    if (outcome === 'fixed') {
      fixed += 1;
      inc(fixedBy, category);
      inc(afterByCategory, 'fixed');
    } else {
      inc(afterByCategory, category);
      if (help) {
        refusedWithHelp += 1;
        inc(helpBy, category);
      }
    }
    const next = wake.tools[index + 1];
    const nextIsLook = next?.tool === 'look';
    if (help && nextIsLook) {
      stepSaves += 1;
      inc(stepSavesBy, category);
    }
    if (outcome === 'fixed' && !why.startsWith('budget')) {
      stepSaves += 1;
      inc(stepSavesBy, category);
    }
    details.push({
      wake: `${wake.actor}/${wake.turnId}`,
      category,
      code,
      outcome,
      why,
      nextIsLook,
    });
  }
}

const result = {
  root,
  fromSim,
  untilSim,
  wakes: loaded.wakes.length,
  calls: loaded.wakes.reduce((sum, w) => sum + w.tools.length, 0),
  before: { failures: beforeFailures, byCategory: beforeByCategory, meanSteps: null },
  after: {
    failures: beforeFailures - fixed,
    remainingRefusedWithHelp: refusedWithHelp,
    fixed,
    fixedBy,
    refusedWithHelpBy: helpBy,
    byCategory: afterByCategory,
    estimatedStepsSaved: stepSaves,
    estimatedStepsSavedBy: stepSavesBy,
  },
  structure: {
    lookTotal,
    lookAfterSuccessfulDo: lookAfterDoAny,
    lookAfterDoWithApp: lookAfterDoSameApp,
    noteTotal,
  },
  details,
};
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(result, null, 2));
if (mdOut) {
  const md = [
    '# 第二十五轮醒来实录离线重放（Harness 步数整改）',
    '',
    `来源：\`${root}\`，模拟窗口 ${fromSim}–${untilSim}，${result.wakes} 次醒来、${result.calls} 次工具调用。离线重放只按原参数调用新解析器/路由与原录菜单对照，不调真模型。`,
    '',
    '| 项 | 改前（实录） | 改后（离线重放预计） |',
    '| --- | ---: | ---: |',
    `| 被拒工具调用 | ${beforeFailures} | ${result.after.failures}（另 ${refusedWithHelp} 次仍拒但带原因/当前菜单） |`,
    `| 可避免/已接受的调用 | — | ${fixed} |`,
    `| 预计节省步数 | — | 约 ${stepSaves} |`,
    '',
    '改前分类：',
    ...Object.entries(beforeByCategory).map(([k, v]) => `- ${k}: ${v}`),
    '',
    '改后固定：',
    ...Object.entries(fixedBy).map(([k, v]) => `- ${k}: ${v}`),
    '',
    `查看调用共 ${lookTotal} 次，其中 ${lookAfterDoAny} 次紧跟在成功 do 之后（同一 app 用 app 参数的 ${lookAfterDoSameApp} 次，改后 do 会带回同一 app 的 menuNow）；note 调用 ${noteTotal} 次。`,
    '',
  ].join('\n');
  writeFileSync(mdOut, md);
}
if (!jsonOut && !mdOut) console.log(JSON.stringify(result, null, 2));
