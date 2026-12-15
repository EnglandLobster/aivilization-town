#!/usr/bin/env node
// Harness probe: classify every failure of a real resident run by the layer of the agent harness
// that let the model make it, from the full trajectory (what the model saw before it erred).
//
//   node apps/residents/scripts/harness-probe.mjs ROOT [ROOT2 ...] [--from-sim MS] [--until-sim MS]
//        [--examples N] [--json OUT.json] [--md OUT.md]
//
// Read-only. ROOT is a town directory after (or during) a run: agent/<resident>/turn-*.json (each
// wake: dossier, brief, every tool call with its arguments and result), agent/system-prompt-*.txt,
// tools-*.json and town-reference-*.txt (the shared prefix by digest), agent/<resident>/memory.jsonl
// (episodes and folds), journal-segments/*.jsonl + journal.jsonl (committed facts) and manifest.json.
// With several roots the summary tables are side by side (same simulated window).
//
// Layers: tool-shape (the schema or form the model naturally writes does not match), feedback (a
// refusal that did not tell the model its next step: the same refusal again in the same wake),
// perception (a fact needed for the decision was missing from the dossier/brief or misleading),
// memory (folds that drop repeated acts, keep settled debts open, swap people), world-rule (the rule
// itself refused a well-formed, well-informed call), infra (provider tail, wake time limit).
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = argv.indexOf(name);
  return i < 0 ? fallback : argv[i + 1];
};
const roots = argv.filter((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'));
const fromSim = Number(flag('--from-sim', 0));
const untilSim = Number(flag('--until-sim', Number.MAX_SAFE_INTEGER));
const exampleCount = Number(flag('--examples', 2));
const jsonOut = flag('--json');
const mdOut = flag('--md');
if (roots.length === 0) {
  console.error(
    'usage: harness-probe.mjs ROOT [ROOT2] [--from-sim MS] [--until-sim MS] [--md OUT]',
  );
  process.exit(2);
}

const LAYERS = {
  'tool-shape': '工具形状',
  feedback: '工具结果反馈',
  perception: '感知与上下文',
  memory: '记忆',
  'world-rule': '世界规则',
  infra: '后端与时限（非 Harness）',
};
const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
const clip = (text, n = 240) => {
  const flat = String(text ?? '').replace(/\s+/gu, ' ');
  return flat.length <= n ? flat : `${flat.slice(0, n - 1)}…`;
};
const simLabel = (ms) =>
  `第 ${Math.floor(ms / 86400000) + 1} 天 ${String(Math.floor((ms % 86400000) / 3600000)).padStart(2, '0')}:${String(Math.floor((ms % 3600000) / 60000)).padStart(2, '0')}`;

/** Sections of the dossier + brief (the first user message), by their 【title】. */
function sectionsOf(text) {
  const out = {};
  const re = /^【([^】]+)】[^\n]*\n([\s\S]*?)(?=^【|(?![\s\S]))/gmu;
  for (const m of String(text ?? '').matchAll(re)) out[m[1]] = m[2].trim();
  return out;
}

/** Every committed journal line, oldest first. */
function* journal(root) {
  const seg = join(root, 'journal-segments');
  const files = existsSync(seg)
    ? readdirSync(seg)
        .filter((f) => f.endsWith('.jsonl'))
        .sort()
        .map((f) => join(seg, f))
    : [];
  files.push(join(root, 'journal.jsonl'));
  for (const file of files) {
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, 'utf8').split('\n')) if (line) yield JSON.parse(line);
  }
}

function load(root) {
  const manifest = parse(readFileSync(join(root, 'manifest.json'), 'utf8')) ?? {};
  const names = Object.fromEntries((manifest.residents ?? []).map((r) => [r.id, r.displayName]));
  const turnSim = new Map();
  const commits = [];
  for (const o of journal(root)) {
    for (const t of o.turns ?? []) if (!turnSim.has(t.id)) turnSim.set(t.id, t.startedAt ?? o.at);
    commits.push(o);
  }
  const agentDir = join(root, 'agent');
  const shared = {};
  for (const f of readdirSync(agentDir)) {
    if (f.startsWith('tools-')) shared.tools = parse(readFileSync(join(agentDir, f), 'utf8'));
    if (f.startsWith('town-reference-')) shared.reference = readFileSync(join(agentDir, f), 'utf8');
    if (f.startsWith('system-prompt-')) shared.system = readFileSync(join(agentDir, f), 'utf8');
  }
  const wakes = [];
  const memory = {};
  for (const actor of readdirSync(agentDir)) {
    const dir = join(agentDir, actor);
    // Every resident's directory (g2-r07, ctv2-r114, …); not the shared prefix files.
    if (!Object.hasOwn(names, actor)) continue;
    let files;
    try {
      files = readdirSync(dir);
    } catch {
      continue;
    }
    for (const f of files) {
      if (f === 'memory.jsonl') {
        memory[actor] = readFileSync(join(dir, f), 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((l) => JSON.parse(l));
        continue;
      }
      if (!/^turn-.*\.json$/u.test(f)) continue;
      const d = parse(readFileSync(join(dir, f), 'utf8'));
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
        file: join(actor, f),
        sim,
        end: typeof d.end === 'string' ? d.end : 'other',
        steps: (d.steps ?? []).length,
        maxSteps: d.budget?.maxSteps,
        brief: user?.content ?? '',
        sections: sectionsOf(user?.content ?? ''),
        tools,
        handoff: [...(d.messages ?? [])].reverse().find((m) => m.role === 'assistant' && m.content)
          ?.content,
      });
    }
  }
  wakes.sort((a, b) => a.sim - b.sim || a.turnId.localeCompare(b.turnId));
  return { root, manifest, names, commits, wakes, memory, shared };
}

// ---------------------------------------------------------------------------------------------
// Failure rules: each tool call that failed (ok false, or a `town`/`read_guide` call that returned
// an error or usage text instead of running) gets a layer, a cause and evidence from what the model
// saw. `diagnose` returns {layer, cause, evidence} refining the rule's default.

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
const isHelp = (m) =>
  (m.tool === 'town' || m.tool === 'org' || m.tool === 'read_guide') &&
  (m.capability === null || m.capability === undefined) &&
  !failed(m);

/** Where in what the model saw before this call a string appears (prefix, brief, earlier results). */
function seenWhere(probe, wake, index, shared) {
  if (!probe) return [];
  const where = [];
  if (shared.system?.includes(probe)) where.push('system');
  if (JSON.stringify(shared.tools ?? '').includes(probe)) where.push('tools');
  if (shared.reference?.includes(probe) || wake.brief.slice(0, 6000).includes(probe)) {
    for (const [title, body] of Object.entries(wake.sections))
      if (body.includes(probe)) where.push(`brief:${title}`);
    if (shared.reference?.includes(probe) || /TOWN REFERENCE/u.test(wake.brief))
      if (wake.brief.split('【')[0].includes(probe)) where.push('reference');
  }
  for (let i = 0; i < index; i += 1)
    if (String(wake.tools[i].output).includes(probe))
      where.push(`step${i + 1}:${wake.tools[i].tool}`);
  return where;
}

const peopleHere = (wake) => {
  const body = wake.sections['身边所见'] ?? '';
  const line = /在这里的人[^：]*：([^\n]*)/u.exec(body)?.[1] ?? '';
  return [...line.matchAll(/g\d-r\d+|r\d+/gu)].map((m) => m[0]);
};

const RULES = [
  {
    id: 'unknown-tool',
    label: '调用不存在的工具名',
    layer: 'tool-shape',
    test: (f) => /^unknown-tool:/u.test(f.code) || f.code.startsWith('unknown-function'),
    diagnose: (f, w, s) => ({
      cause: seenWhere(f.tool, w, f.index, s).length
        ? `名字出现在模型看到的文字里（${seenWhere(f.tool, w, f.index, s).join('、')}）：说明有误导`
        : '模型把已有工具名写错（note→nook/noot 等）',
    }),
  },
  {
    id: 'handle-not-here',
    label: 'do 的句柄不在当前菜单',
    layer: 'tool-shape',
    test: (f) => f.code === 'handle-not-here' || f.code === 'terms-changed',
    diagnose: (f, w) => {
      const h = String(f.args.handle ?? '').replace(/^\[|\]$/gu, '');
      let lookIndex = -1;
      let lookApp;
      for (let i = f.index - 1; i >= 0; i -= 1) {
        const m = w.tools[i];
        if (String(m.output).includes(`[${h}]`)) {
          lookIndex = i;
          lookApp = parse(m.arguments)?.app;
          break;
        }
      }
      const inBrief = w.brief.includes(`[${h}]`);
      const moved = w.tools
        .slice(Math.max(0, lookIndex), f.index)
        .some(
          (m) => m.tool === 'go' || m.capability === 'body.plan' || m.capability === 'world.move',
        );
      if (lookIndex >= 0 && (lookApp ?? undefined) !== (f.args.app ?? undefined))
        return {
          cause:
            '句柄在一个菜单里看到，do 时写了另一个菜单（或没写 app）：句柄绑在菜单上，模型自然只写句柄',
          detail: `看到于「${lookApp ?? '此处'}」，do 写「${f.args.app ?? '此处'}」`,
        };
      if (lookIndex >= 0 && moved)
        return { layer: 'perception', cause: '看到句柄后走动了，菜单随地点变' };
      if (lookIndex >= 0 || inBrief)
        return {
          layer: 'world-rule',
          cause: '句柄见过且未换地方，但条件变了（快照里的版本或价格变化）',
        };
      if (/【我的笔记本】|【我的记忆】|交接/u.test(w.brief) && w.brief.includes(h))
        return { layer: 'memory', cause: '句柄来自笔记或交接：跨醒来已失效' };
      return { layer: 'perception', cause: '本次醒来没见过这个句柄（编造或沿用旧醒来的）' };
    },
  },
  {
    id: 'no-one-nearby',
    label: '对空无一人的地方说话',
    layer: 'perception',
    test: (f) => f.code === 'no-one-nearby',
    diagnose: (f, w) => {
      const here = peopleHere(w);
      const moved = w.tools
        .slice(0, f.index)
        .some((m) => m.tool === 'go' || m.capability === 'body.plan');
      if (here.length > 0 && moved)
        return { cause: '简报列了人在身边，但模型之后走动了，到新地方不知道有没有人' };
      if (here.length > 0)
        return {
          cause: '简报列了人在身边，说话时已不在或睡着：简报不说谁醒着、谁能听见',
          detail: here.join('、'),
        };
      return {
        layer: 'tool-shape',
        cause:
          '简报没列任何人在身边，模型仍用 say here=true 想“广播”：say 的说明没讲清楚只对在场醒着的人说',
      };
    },
  },
  {
    id: 'recipients-required',
    label: '当面说话没写对象（在场超过上限）',
    layer: 'tool-shape',
    test: (f) => f.code === 'nearby-speak-recipients-required',
  },
  {
    id: 'dm-no-contact',
    label: '给没交换过联系方式的人发私信',
    layer: 'perception',
    test: (f) => f.code.startsWith('direct-message-no-contact'),
    diagnose: (f, w) => {
      const to = String(f.args.to ?? f.args.recipientId ?? '');
      if (peopleHere(w).includes(to))
        return {
          layer: 'tool-shape',
          cause: '对方就在身边：say to=对方 被当成私信，没有改成当面说',
        };
      const known = (w.sections['我是谁'] ?? '').includes(to);
      return {
        cause: known
          ? '档案写“你认识”此人，却没说没有联系方式、只能当面'
          : '档案和简报都没说此人能不能私信',
      };
    },
  },
  {
    id: 'quota',
    label: '公岗申请超过配额',
    layer: 'perception',
    test: (f) =>
      /application quota exceeded|duplicate application/u.test(
        f.code + JSON.stringify(f.data ?? ''),
      ),
    diagnose: (f, w) => ({
      cause: /配额|名额已用|已申请/u.test(w.brief)
        ? '简报提到了配额，模型仍申请'
        : '职场菜单在配额用完后仍列出“申请公岗”，档案也不写本轮已用几次',
    }),
  },
  {
    id: 'town-path',
    label: 'town 命令路径写法不被接受',
    layer: 'tool-shape',
    test: (f) =>
      (f.tool === 'town' || f.tool === 'org') &&
      /^(town: (no area|.* has no operation|.* is a group|cannot read the command)|error: expected-flag)/u.test(
        String(f.raw),
      ),
    diagnose: (f, w, s) => {
      const command = String(f.args.command ?? '');
      const token = /^[a-z][a-z-]*[_./][a-z-]+/u.exec(command)?.[0];
      if (/shell-operators|expected-flag/u.test(String(f.raw)))
        return {
          cause: '参数写进了命令串（JSON 或词）',
          detail: clip(command, 60),
        };
      if (token) {
        const where = seenWhere(token, w, f.index, s);
        return {
          layer: where.length ? 'perception' : 'tool-shape',
          cause: where.length
            ? '写成 group_operation / group.operation：这个写法就出现在模型看到的参考或帮助里（说明有误导）'
            : '用下划线/点/斜杠代替空格',
          detail: `${token}${where.length ? ` ← ${where.slice(0, 3).join('、')}` : ''}`,
        };
      }
      return { cause: '路径猜错（树里没有这一层）', detail: clip(command, 40) };
    },
  },
  {
    id: 'town-arguments',
    label: 'town 操作的参数名/类型不对',
    layer: 'tool-shape',
    test: (f) =>
      /^(error: )?(missing-argument|unknown-argument|invalid-(string|number|integer|boolean)|missing-view|expected-)/u.test(
        f.code,
      ) && f.tool !== 'habit',
    diagnose: (f, w) => {
      const op = String(f.args.command ?? '');
      const helpSeen = w.tools
        .slice(0, f.index)
        .some((m) => isHelp(m) && String(m.output).includes('arguments:'));
      return {
        cause: helpSeen
          ? '先看过用法仍写错参数'
          : '没看用法直接猜参数（参考和帮助只给第一代函数名，不给参数）',
        detail: `${clip(op, 40)}：${clip(f.code, 50)}`,
      };
    },
  },
  {
    id: 'guide-page',
    label: 'read_guide 猜不存在的页名',
    layer: 'perception',
    test: (f) => f.code === 'unknown-guide-page',
    diagnose: (f, w, s) => {
      const page = String(f.args.page ?? '');
      const where = seenWhere(page.split('/').pop(), w, f.index, s).filter((x) => x !== 'tools');
      return {
        layer: where.length ? 'perception' : 'tool-shape',
        cause: where.length ? '把参考或提示里出现的词当成了页名' : '页名是编的：工具说明不给页目录',
        detail: `${page}${where.length ? ` ← ${where.slice(0, 3).join('、')}` : ''}`,
      };
    },
  },
  {
    id: 'note-shape',
    label: 'note 的参数形状',
    layer: 'tool-shape',
    test: (f) => f.tool === 'note' || f.capability === 'cognition.update',
    diagnose: (f) => ({
      cause:
        f.code === 'invalid-cognition'
          ? 'key 不合法'
          : f.code.startsWith('note:')
            ? '只写了 text 没写 key（schema 里 key 可省）'
            : codeKey(f.code),
    }),
  },
  {
    id: 'habit-shape',
    label: 'habit 的参数形状',
    layer: 'tool-shape',
    test: (f) => f.tool === 'habit' || /^habits?\./u.test(f.capability ?? ''),
    diagnose: (f) => ({
      cause: `habit 参数被拒（${codeKey(f.code)}）`,
      detail: clip(JSON.stringify(f.args.spec ?? f.args), 80),
    }),
  },
  {
    id: 'place-id',
    label: 'go 的地点写法不被接受',
    layer: 'tool-shape',
    test: (f) =>
      (f.tool === 'go' || f.capability === 'body.plan') &&
      (f.code === 'state-drifted' || /unknown-(location|place)/u.test(f.code)) &&
      (f.data?.missing === true || /unknown/u.test(f.code)),
    diagnose: (f, w, s) => {
      const to = String(f.args.to ?? '');
      const where = seenWhere(to, w, f.index, s);
      return {
        cause: where.length
          ? '照抄了参考里 ID 和类别连写的那串（说明有误导）'
          : '不是地点 ID（写了名字或编的）',
        detail: `${to}${where.length ? ` ← ${where.slice(0, 2).join('、')}` : ''}`,
      };
    },
  },
  {
    id: 'ref-form',
    label: 'respond/appeal 的引用写错',
    layer: 'tool-shape',
    test: (f) => /^(agreement|obligation|case):unknown$/u.test(f.code),
    diagnose: (f) => ({
      cause: /^A\d+/u.test(String(f.args.ref))
        ? '引用编号记错'
        : '把消息 ID 或别的 ID 当成协议引用',
      detail: clip(f.args.ref, 30),
      layer: /^A\d+/u.test(String(f.args.ref)) ? 'perception' : 'tool-shape',
    }),
  },
  {
    id: 'template-name',
    label: 'propose 的模板名写法',
    layer: 'tool-shape',
    test: (f) => f.code === 'agreement:unknown-template',
    diagnose: (f) => ({ cause: '模板写了中文名：说明里中英并列', detail: f.args.template }),
  },
  {
    id: 'give-shape',
    label: 'give 的参数形状',
    layer: 'tool-shape',
    test: (f) => f.tool === 'give' && f.code.startsWith('give:'),
  },
  {
    id: 'amount-form',
    label: '金额/数量没写或写法不对',
    layer: 'tool-shape',
    test: (f) => /amount-in-yuan-required|quantity-unreadable|max-price-in-yuan/u.test(f.code),
  },
  {
    id: 'own-status',
    label: '不知道自己的状态（没有工作/正忙/东西不够）',
    layer: 'perception',
    test: (f) =>
      /employment-required|is busy with|insufficient [^:-]|not-at-a-place|already at|insufficient-labor-effort|wait-must-be-in-future/u.test(
        f.code,
      ),
    diagnose: (f) => ({
      cause: /employment-required/u.test(f.code)
        ? '菜单在不是自己雇主的地方也列“上班”'
        : /insufficient [^:-]/u.test(f.code)
          ? '菜单写“有 0.5”，do 默认数量 1'
          : /busy/u.test(f.code)
            ? '自己正在干活/睡觉，简报没说忙到几点'
            : codeKey(f.code),
    }),
  },
  {
    id: 'budget',
    label: '醒来的步数/大小用完后还在调用',
    layer: 'perception',
    test: (f) => /turn-budget-exhausted/u.test(f.code),
  },
  {
    id: 'ledger-ids',
    label: '企业/账户 ID 写错或缺',
    layer: 'perception',
    test: (f) =>
      /^ledger:|common-account-not-found|enterprise.*not.*found|unknown-enterprise/u.test(f.code),
  },
  {
    id: 'city-query',
    label: 'city query 的操作名',
    layer: 'tool-shape',
    test: (f) => f.code === 'unknown-city-app-operation',
  },
];

const codeKey = (code) =>
  String(code)
    .replace(/\d+(\.\d+)?/gu, 'N')
    .replace(/g\d-rN|rN/gu, 'ID')
    .slice(0, 60);

function classify(data) {
  const failures = [];
  for (const wake of data.wakes) {
    const seen = new Map();
    wake.tools.forEach((m, index) => {
      if (!failed(m)) return;
      const { code, data: d, out } = errorOf(m);
      const args = parse(m.arguments) ?? {};
      const f = {
        wake,
        index,
        tool: m.tool,
        capability: m.capability ?? null,
        args,
        code,
        data: d,
        raw: m.output,
        out,
      };
      const rule = RULES.find((r) => r.test(f)) ?? {
        id: `other:${codeKey(code)}`,
        label: `其他：${codeKey(code)}`,
        layer: 'world-rule',
      };
      const diag = rule.diagnose?.(f, wake, data.shared) ?? {};
      const key = `${m.tool}|${codeKey(code)}`;
      const repeat = seen.get(key) ?? 0;
      seen.set(key, repeat + 1);
      const hint = /note|usage|fallbacks|Nearest|example|now"|maxSpeakingTo|templates/u.test(
        String(m.output),
      );
      failures.push({
        ...f,
        rule: rule.id,
        label: rule.label,
        // A refusal the model meets again in the same wake did not tell it what to do next.
        layer: repeat > 0 ? 'feedback' : (diag.layer ?? rule.layer),
        firstLayer: diag.layer ?? rule.layer,
        cause:
          repeat > 0
            ? `同一醒来里再次同样被拒（${hint ? '拒绝里有提示，模型没照做' : '拒绝里没有下一步'}）`
            : (diag.cause ?? rule.label),
        detail: diag.detail,
        repeat,
        hint,
      });
    });
  }
  return failures;
}

// ---------------------------------------------------------------------------------------------
// Steps: where the steps of each wake went, and what a wake that ran out of steps spent them on.

const READS =
  /^(affordances\.look|memory\.search|world\.observe|.*\.(list|read|status|employment|recipes|compare|housing|registry|ledger|statement))$/u;
function stepUse(wakes) {
  const total = {};
  const limited = {};
  let limitedWakes = 0;
  for (const w of wakes) {
    const seenCalls = new Set();
    const isLimited = w.end === 'step-limit' || w.end === 'budget-exhausted';
    if (isLimited) limitedWakes += 1;
    for (const m of w.tools) {
      const sig = `${m.tool}|${m.arguments}`;
      const kind = failed(m)
        ? '被拒'
        : seenCalls.has(sig)
          ? '重复同一调用'
          : isHelp(m)
            ? '查用法/读指南'
            : m.tool === 'note' ||
                m.capability === 'cognition.update' ||
                m.capability === 'schedule.remind'
              ? '记笔记'
              : READS.test(m.capability ?? '') || m.tool === 'look'
                ? (() => {
                    const o = parse(m.output);
                    return o?.data?.menu?.length === 0 ? '看了空菜单' : '查看';
                  })()
                : '行动';
      seenCalls.add(sig);
      total[kind] = (total[kind] ?? 0) + 1;
      if (isLimited) limited[kind] = (limited[kind] ?? 0) + 1;
    }
  }
  return { total, limited, limitedWakes };
}

// ---------------------------------------------------------------------------------------------
// Money: payments and settlements between residents; repeated payments and gifts to a creditor.

function moneyFlows(data) {
  const flows = [];
  const obligations = new Map();
  const opening = data.manifest.townDefinition?.gen2?.circumstances?.obligations ?? [];
  for (const o of opening)
    obligations.set(o.id, {
      id: o.id,
      debtorId: o.debtorId,
      creditorId: o.creditorId,
      cents: o.principal,
      openedAt: 0,
      closedAt: undefined,
      label: o.label,
    });
  const agreements = new Map();
  for (const c of data.commits) {
    // The agreement this commit settles (an acceptance, a payment of one of its debts), if any.
    let agreement;
    for (const e of c.agreementEvents ?? []) {
      if (e.agreement?.id !== undefined) agreements.set(e.agreement.id, e.agreement);
      agreement ??=
        e.agreement?.id ??
        (e.obligation?.source?.kind === 'agreement' ? e.obligation.source.id : undefined);
    }
    for (const e of c.agreementEvents ?? []) {
      const ob = e.obligation;
      if (ob?.id === undefined) continue;
      const prev = obligations.get(ob.id) ?? {
        id: ob.id,
        debtorId: ob.debtorId,
        creditorId: ob.creditorId,
        cents: ob.content?.amountCents,
        openedAt: ob.createdAt ?? c.at,
      };
      if (ob.status && ob.status !== 'open') prev.closedAt = ob.closedAt ?? c.at;
      prev.status = ob.status;
      obligations.set(ob.id, prev);
    }
    if (c.result?.ok !== true) continue;
    for (const ev of c.worldEvents ?? []) {
      const p = ev.payload ?? {};
      const txs = [
        ...(p.transactions ?? []),
        ...(p.transfers ?? []).map((t) => t.transaction).filter(Boolean),
      ];
      for (const tx of txs) {
        const entries = tx.entries ?? [];
        const from = entries.find((x) => x.amount < 0)?.account?.accountId;
        const to = entries.find((x) => x.amount > 0)?.account?.accountId;
        if (!from?.startsWith('agent:') || !to?.startsWith('agent:')) continue;
        flows.push({
          at: c.at,
          from: from.slice(6),
          to: to.slice(6),
          cents: entries.find((x) => x.amount > 0).amount,
          how: c.capability,
          ref: p.ref,
          ...(agreement === undefined ? {} : { agreement }),
        });
      }
    }
  }
  return { flows, obligations: [...obligations.values()], agreements };
}

function paymentAudit(data, money) {
  const pairs = new Map();
  for (const f of money.flows) {
    const k = `${f.from}>${f.to}`;
    pairs.set(k, [...(pairs.get(k) ?? []), f]);
  }
  const repeated = [];
  const distinctSales = [];
  const giftToCreditor = [];
  for (const [k, list] of pairs) {
    const byAmount = new Map();
    for (const f of list) byAmount.set(f.cents, [...(byAmount.get(f.cents) ?? []), f]);
    for (const [cents, same] of byAmount) {
      // The same amount for goods under different agreements is two purchases, not a payment
      // made twice (round 3: two diesel deals of 50 at 550 元 each, A10 and A22).
      const sales = same.map((f) => money.agreements.get(f.agreement));
      if (
        same.length > 1 &&
        sales.every((a) => a?.legs?.some((leg) => leg.kind === 'deliver')) &&
        new Set(same.map((f) => f.agreement)).size === same.length
      ) {
        distinctSales.push({ pair: k, cents, agreements: same.map((f) => f.agreement) });
        continue;
      }
      if (same.length > 1)
        repeated.push({
          pair: k,
          cents,
          times: same.length,
          hows: same.map(
            (x) =>
              `${simLabel(x.at)} ${x.how}${x.agreement === undefined ? '' : ` ${x.agreement}`}`,
          ),
        });
    }
    for (const f of list) {
      if (f.how !== 'payments.transfer') continue;
      const owed = money.obligations.find(
        (o) =>
          o.debtorId === f.from &&
          o.creditorId === f.to &&
          o.openedAt <= f.at &&
          (o.closedAt === undefined || o.closedAt >= f.at),
      );
      if (owed)
        giftToCreditor.push({
          pair: k,
          cents: f.cents,
          at: f.at,
          obligation: owed.id,
          owedCents: owed.cents,
          laterSettled: owed.closedAt !== undefined && owed.status === 'fulfilled',
        });
    }
  }
  return { repeated, distinctSales, giftToCreditor };
}

// ---------------------------------------------------------------------------------------------
// Memory: each fold (checkpoint) against the episodes it covers and the committed money facts.

const yuan = (cents) => (cents / 100).toFixed(cents % 100 === 0 ? 0 : 2);
function memoryAudit(data, money) {
  const issues = [];
  let folds = 0;
  let citations = 0;
  for (const [actor, rows] of Object.entries(data.memory)) {
    const eps = new Map(rows.filter((r) => r.type === 'episode').map((r) => [r.seq, r]));
    for (const cp of rows.filter((r) => r.type === 'checkpoint')) {
      if (cp.at < fromSim || cp.at >= untilSim) continue;
      folds += 1;
      const refs = [...cp.text.matchAll(/\[E(\d+)\]/gu)].map((m) => Number(m[1]));
      citations += refs.length;
      for (const r of refs)
        if (r > cp.through || !eps.has(r))
          issues.push({ actor, kind: 'citation', at: cp.at, text: `引用 E${r} 越界或不存在` });
      // "名字（ID）" and "ID 名字" (a line of 对人的看法 starts with the id: round 3 wrote
      // "g2-r23 韩秀兰" for g2-r39, which the first form alone missed).
      const pairs = [
        ...[...cp.text.matchAll(/([一-龥]{2,3})\s*[（(]\s*([a-z0-9]+-r\d+)\s*[）)]/gu)].map((m) => [
          m[1],
          m[2],
        ]),
        ...[...cp.text.matchAll(/(?<![a-z0-9-])([a-z0-9]+-r\d+)\s*[：:]?\s*([一-龥]{2,3})/gu)].map(
          (m) => [m[2], m[1]],
        ),
      ];
      const seenPairs = new Set();
      for (const m of pairs.map(([name, id]) => [`${name}(${id})`, name, id])) {
        // One fold writing a pair in both forms is one wrong pairing.
        if (seenPairs.has(m[0])) continue;
        seenPairs.add(m[0]);
        const real = data.names[m[2]];
        const named = Object.values(data.names).find((n) => m[1].includes(n) || n.includes(m[1]));
        if (real && named && named !== real)
          issues.push({
            actor,
            kind: 'wrong-id',
            at: cp.at,
            text: `${m[1]}(${m[2]})：${m[2]} 是 ${real}`,
          });
      }
      // Repeated payments flattened: N>1 same-amount payments to one person, the fold counts none.
      const mine = money.flows.filter((f) => f.from === actor && f.at <= cp.at);
      const byKey = new Map();
      for (const f of mine)
        byKey.set(`${f.to}|${f.cents}`, [...(byKey.get(`${f.to}|${f.cents}`) ?? []), f]);
      for (const [k, list] of byKey) {
        if (list.length < 2) continue;
        const [to, cents] = k.split('|');
        const name = data.names[to] ?? to;
        const counted = new RegExp(`(两|三|四|[2-9])\\s*(次|遍|笔)|重复|多付|多给`, 'u').test(
          cp.text,
        );
        if (!counted)
          issues.push({
            actor,
            kind: 'flattened-repeat',
            at: cp.at,
            text: `给 ${name} 付了 ${list.length} 次 ${yuan(Number(cents))} 元，底稿没有记次数`,
          });
      }
      // Settled debts kept open; debts written in the wrong direction.
      const debts = (/## 欠账与说好的事\n([\s\S]*?)(\n## |$)/u.exec(cp.text)?.[1] ?? '').split(
        '\n',
      );
      for (const o of money.obligations) {
        if ((o.debtorId !== actor && o.creditorId !== actor) || !(o.cents > 0)) continue;
        const other = o.debtorId === actor ? o.creditorId : o.debtorId;
        const name = data.names[other] ?? other;
        const amount = yuan(o.cents ?? 0);
        const lines = debts.filter((l) => l.includes(name) && l.includes(amount.split('.')[0]));
        if (o.closedAt !== undefined && o.closedAt <= cp.at && o.status === 'fulfilled')
          for (const l of lines)
            if (/欠/u.test(l) && !/结清|还清|付清|已还|已付|已结|还了|付了/u.test(l))
              issues.push({
                actor,
                kind: 'settled-as-open',
                at: cp.at,
                text: `${o.id} 已在 ${simLabel(o.closedAt)} 结清，底稿仍写：${clip(l, 80)}`,
              });
        const reversed =
          o.debtorId === actor
            ? new RegExp(`${name}[^，。；\\n]{0,8}欠我`, 'u')
            : new RegExp(`我[^，。；\\n]{0,4}欠${name}`, 'u');
        for (const l of lines)
          if (reversed.test(l))
            issues.push({
              actor,
              kind: 'reversed',
              at: cp.at,
              text: `欠债方向记反：${clip(l, 80)}`,
            });
      }
    }
  }
  return { folds, citations, issues };
}

// ---------------------------------------------------------------------------------------------
// Usage: speech, messages, agreements, menus and trade, from committed facts.

const TRADE = /^(orders\.(buy-now|buy_now|pay|accept|confirm)|world\.(import|export|trade))$/u;
function usage(data) {
  const out = { look: {}, lookEmpty: {}, doBy: {}, agreements: {}, templates: {}, trades: {} };
  let speech = 0;
  let dms = 0;
  for (const c of data.commits) {
    if (c.at < fromSim || c.at >= untilSim) continue;
    const ok = c.result?.ok === true;
    if (c.capability === 'nearby.speak' && ok) speech += 1;
    if (c.capability === 'messages.send' && ok) dms += 1;
    if (/^(agreements|obligations|cases)\./u.test(c.capability)) {
      const k = `${c.capability} ${ok ? 'ok' : 'refused'}`;
      out.agreements[k] = (out.agreements[k] ?? 0) + 1;
    }
    if (ok && TRADE.test(c.capability))
      out.trades[c.capability] = (out.trades[c.capability] ?? 0) + 1;
  }
  for (const w of data.wakes)
    for (const m of w.tools) {
      const args = parse(m.arguments) ?? {};
      if (m.tool === 'look') {
        const app = args.app ?? '(此地)';
        out.look[app] = (out.look[app] ?? 0) + 1;
        if (parse(m.output)?.data?.menu?.length === 0)
          out.lookEmpty[app] = (out.lookEmpty[app] ?? 0) + 1;
      }
      if (m.tool === 'do' && !failed(m)) out.doBy[m.capability] = (out.doBy[m.capability] ?? 0) + 1;
      if (m.tool === 'propose' && !failed(m)) {
        const t = args.template ?? '(legs)';
        out.templates[t] = (out.templates[t] ?? 0) + 1;
      }
    }
  return { ...out, speech, dms };
}

// ---------------------------------------------------------------------------------------------
// Retail: how shops restocked (owner's ask, round 3): per firm selling from a counter, the restocks
// of its shelf, its purchases by source (outside as the firm, the owner's own buys in town and
// outside) and how long each counter stood empty, from committed facts.

function retail(data) {
  const offers = new Map();
  const firms = {};
  const firm = (id) =>
    (firms[id] ??= {
      owner: undefined,
      publish: 0,
      restock: 0,
      outsideAsFirm: 0,
      ownerOutside: 0,
      ownerTown: 0,
      emptyMs: 0,
      empties: 0,
      counters: new Set(),
    });
  let end = 0;
  for (const c of data.commits) {
    if (c.at >= untilSim) continue;
    end = Math.max(end, c.at);
    for (const e of c.worldEvents ?? []) {
      const p = e.payload ?? {};
      if (e.type === 'ResidentCommerceCommitted')
        for (const ev of p.events ?? []) {
          if (ev.type !== 'OfferChanged' || ev.offer?.counter !== true) continue;
          const o = ev.offer;
          const owner = o.sellerAccount?.kind === 'enterprise' ? o.sellerAccount.id : undefined;
          if (owner === undefined) continue;
          const f = firm(owner);
          f.owner = o.sellerId;
          f.counters.add(o.commodity);
          const known = offers.get(o.id);
          const shelf = o.active ? (o.shelf ?? 0) : -1;
          if (known === undefined) {
            f.publish += 1;
            offers.set(o.id, { firm: owner, shelf, since: c.at });
            continue;
          }
          if (known.shelf === 0 && shelf !== 0) f.emptyMs += c.at - known.since;
          if (known.shelf !== 0 && shelf === 0) f.empties += 1;
          if (shelf > known.shelf && known.shelf >= 0 && c.capability === 'offers.restock')
            f.restock += 1;
          if (known.shelf !== shelf) offers.set(o.id, { firm: owner, shelf, since: c.at });
        }
      const asFirm = p.enterpriseId ?? p.trader?.enterpriseId;
      const buying =
        (e.type === 'TradeExecuted' && p.side === 'buy') ||
        (e.type === 'ExternalTradeExecuted' && p.direction === 'import');
      if (buying && asFirm !== undefined) firm(asFirm).outsideAsFirm += 1;
      else if (buying) {
        const actor = p.agentId ?? p.trader?.agentId;
        for (const f of Object.values(firms)) if (f.owner === actor) f.ownerOutside += 1;
      }
    }
    if (c.capability === 'orders.buy-now' && c.result?.ok === true)
      for (const f of Object.values(firms)) if (f.owner === c.actorId) f.ownerTown += 1;
  }
  for (const o of offers.values()) if (o.shelf === 0) firm(o.firm).emptyMs += end - o.since;
  return Object.fromEntries(
    Object.entries(firms).map(([id, f]) => [id, { ...f, counters: [...f.counters] }]),
  );
}

// ---------------------------------------------------------------------------------------------
// Loop breakpoints: silent dead-ends that never produce a tool refusal (zero-sale shops, drained
// enterprise stock never replenished, long-term unemployed/idle residents, unused menu actions,
// one-way commodity flows, untreated illnesses, and money accumulation).

const GEN2_MENU_CAPABILITIES = [
  ['此地:买柜台', 'orders.buy-now'],
  ['此地:吃饭', 'world.eat'],
  ['此地:睡觉', 'world.sleep'],
  ['此地:上班', 'world.work'],
  ['此地:学习', 'world.study'],
  ['此地:去上班/逛市集', 'world.move'],
  ['市集:接单', 'orders.accept'],
  ['市集:付款', 'orders.pay'],
  ['市集:收货确认', 'orders.confirm'],
  ['银行:存钱', 'world.deposit'],
  ['银行:取钱', 'world.withdraw'],
  ['职场:应聘私企', 'world.join_enterprise'],
  ['职场:申请公岗', 'world.apply_job'],
  ['政务:提案投票', 'governance.vote'],
  ['政务:公职选举', 'governance.elect'],
  ['外地:进口买货', 'world.import'],
  ['外地:出口卖货', 'world.export'],
  ['组织:上架柜台', 'offers.publish'],
  ['组织:发布招工', 'world.post_job'],
];

function latestSnapshotWorld(root) {
  const snapDir = join(root, 'journal-snapshots');
  if (!existsSync(snapDir)) return undefined;
  const files = readdirSync(snapDir)
    .filter((f) => f.endsWith('.json'))
    .sort();
  const last = files.at(-1);
  if (last === undefined) return undefined;
  const parsed = parse(readFileSync(join(snapDir, last), 'utf8'));
  return parsed?.state?.world ?? parsed?.world;
}

/** Each resident's life stage in the latest snapshot ('retired' for a retiree), when recorded. */
function latestLifeStages(root) {
  const snapDir = join(root, 'journal-snapshots');
  if (!existsSync(snapDir)) return {};
  const last = readdirSync(snapDir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .at(-1);
  if (last === undefined) return {};
  const life = parse(readFileSync(join(snapDir, last), 'utf8'))?.state?.lifeCourse;
  const stages = {};
  for (const [id, r] of Object.entries(life?.residents ?? {})) stages[id] = r.stage;
  for (const id of Object.keys(life?.retirements ?? {})) stages[id] = 'retired';
  return stages;
}

function loopBreakpoints(data, usageStats) {
  const initialWorld = data.manifest.initialWorld ?? {};
  const initialEnts = initialWorld.enterprises ?? {};
  const initialAgents = initialWorld.agents ?? {};

  const entInv = {};
  const entZeroed = {};
  const entSales = {};
  for (const [eid, e] of Object.entries(initialEnts)) {
    entInv[eid] = { ...(e.inventory ?? {}) };
    entSales[eid] = {
      enterpriseId: eid,
      name: e.name ?? eid,
      ownerAgentId: e.ownerAgentId,
      shelvedOffers: 0,
      orders: 0,
      units: 0,
      revenueCents: 0,
      daysWithSales: new Set(),
    };
  }

  const shelves = {};
  const flows = {};
  const addFlow = (commodity, key, qty) => {
    if (!commodity || !(qty > 0)) return;
    flows[commodity] = flows[commodity] ?? {
      produced: 0,
      imported: 0,
      exported: 0,
      eaten: 0,
      consumed: 0,
      counterSold: 0,
    };
    flows[commodity][key] += qty;
  };

  const agents = {};
  for (const [aid, a] of Object.entries(initialAgents)) {
    agents[aid] = {
      id: aid,
      name: data.names[aid] ?? aid,
      initialJob: a.job ?? null,
      finalJob: a.job ?? null,
      retired: a.retiredAtMs !== undefined,
      wakes: 0,
      workOk: 0,
      shelveOk: 0,
      buyOk: 0,
      applyJobOk: 0,
      zeroCapRejected: 0,
      lostCompetition: 0,
      illnesses: 0,
      treated: 0,
    };
  }
  for (const w of data.wakes) if (agents[w.actor]) agents[w.actor].wakes += 1;

  const capOk = {};
  const resolutions = [];
  let minAt = Infinity;
  let maxAt = 0;
  let depositsCount = 0;
  let depositsCents = 0;
  let loansIssuedCount = 0;
  let loansIssuedCents = 0;
  let productionRecipesReads = 0;

  for (const c of data.commits) {
    if (c.at < fromSim || c.at >= untilSim) continue;
    if (c.at < minAt) minAt = c.at;
    if (c.at > maxAt) maxAt = c.at;
    const ok = c.result?.ok === true;
    if (ok) capOk[c.capability] = (capOk[c.capability] ?? 0) + 1;
    if (c.capability === 'production.recipes' && ok) productionRecipesReads += 1;
    const actor = agents[c.actorId];
    if (actor && ok) {
      if (c.capability === 'world.work') actor.workOk += 1;
      if (c.capability === 'offers.publish') actor.shelveOk += 1;
      if (c.capability === 'orders.buy-now') actor.buyOk += 1;
      if (c.capability === 'world.apply_job') actor.applyJobOk += 1;
    }

    for (const ev of c.worldEvents ?? []) {
      const p = ev.payload ?? {};
      if (ev.type === 'DepositMade' || ev.type === 'TimedDepositMade') {
        depositsCount += 1;
        depositsCents += p.amount ?? 0;
      }
      if (ev.type === 'LoanIssued') {
        loansIssuedCount += 1;
        loansIssuedCents += p.principal ?? 0;
      }
      if (ev.type === 'EnterpriseMemberJoined' && agents[p.agentId])
        agents[p.agentId].finalJob = p.occupationName ?? agents[p.agentId].finalJob;
      if (
        (ev.type === 'EnterpriseEmployeeLeft' || ev.type === 'EnterpriseEmployeeLaidOff') &&
        agents[p.agentId]
      )
        agents[p.agentId].finalJob = null;
      if (ev.type === 'JobAssigned' && agents[p.agentId])
        agents[p.agentId].finalJob = p.occupationName ?? agents[p.agentId].finalJob;
      if (ev.type === 'ResidentRetired' && agents[p.residentId]) {
        agents[p.residentId].retired = true;
        agents[p.residentId].finalJob = null;
      }
      if (ev.type === 'JobApplicationResolved') resolutions.push(p);
      if (ev.type === 'ResidentIllnessChanged' && agents[p.agentId]) {
        if (p.status === 'started' || p.status === 'active') agents[p.agentId].illnesses += 1;
        if (p.status === 'ended' && p.reason === 'treated') agents[p.agentId].treated += 1;
      }
      if (ev.type === 'ResidentMealRecorded') addFlow(p.commodityName, 'eaten', p.quantity ?? 1);
      if (ev.type === 'ResourceConsumed' || ev.type === 'CommodityConsumed')
        addFlow(p.commodityName, 'consumed', p.quantity ?? 1);
      if (ev.type === 'ExternalTradeExecuted') {
        const dir = p.direction === 'import' ? 'imported' : 'exported';
        addFlow(p.commodityName, dir, p.quantity ?? 0);
        const eid = p.trader?.enterpriseId;
        if (eid && entInv[eid]) {
          const prev = entInv[eid][p.commodityName] ?? 0;
          const next = dir === 'imported' ? prev + (p.quantity ?? 0) : prev - (p.quantity ?? 0);
          entInv[eid][p.commodityName] = next;
          if (dir === 'imported' && entZeroed[eid]?.[p.commodityName])
            entZeroed[eid][p.commodityName].replenished = true;
          if (dir === 'exported' && prev > 0 && next <= 0) {
            entZeroed[eid] = entZeroed[eid] ?? {};
            entZeroed[eid][p.commodityName] = entZeroed[eid][p.commodityName] ?? {
              enterpriseId: eid,
              name: initialEnts[eid]?.name ?? eid,
              commodity: p.commodityName,
              initial: initialEnts[eid]?.inventory?.[p.commodityName] ?? prev,
              zeroAt: c.at,
              replenished: false,
            };
          }
        }
      }
      if (ev.type === 'ResidentMaterialsCommitted') {
        for (const me of p.events ?? [])
          if (me.type === 'MaterialReceiptRecorded' && me.receipt?.outputs)
            for (const [k, v] of Object.entries(me.receipt.outputs)) addFlow(k, 'produced', v);
      }
      if (ev.type === 'ResidentCommerceCommitted') {
        for (const ce of p.events ?? []) {
          if (ce.type === 'OfferChanged' && ce.offer?.counter) {
            const o = ce.offer;
            const prev = shelves[o.id];
            if (!prev) {
              const eid = o.sellerAccount?.id;
              if (eid && entSales[eid]) entSales[eid].shelvedOffers += 1;
              shelves[o.id] = {
                offerId: o.id,
                enterpriseId: eid ?? null,
                commodity: o.commodity,
                initialShelf: o.shelf ?? 0,
                currentShelf: o.shelf ?? 0,
                sold: 0,
                active: o.active === true,
                zeroAt: null,
                restockedAfterZero: false,
              };
            } else {
              const nextShelf = o.shelf ?? 0;
              if (prev.currentShelf > 0 && nextShelf === 0) prev.zeroAt = c.at;
              if (prev.zeroAt !== null && nextShelf > 0) prev.restockedAfterZero = true;
              prev.currentShelf = nextShelf;
              prev.active = o.active === true;
            }
          }
          if (ce.type === 'OrderChanged' && ce.order?.status === 'completed') {
            const ord = ce.order;
            const eid = ord.sellerAccount?.id;
            const day = Math.floor(c.at / 86_400_000) + 1;
            if (eid && entSales[eid]) {
              entSales[eid].orders += 1;
              entSales[eid].units += ord.quantity ?? 0;
              entSales[eid].revenueCents += ord.total ?? 0;
              entSales[eid].daysWithSales.add(day);
            }
            if (shelves[ord.offerId]) shelves[ord.offerId].sold += ord.quantity ?? 0;
            addFlow(ord.commodity, 'counterSold', ord.quantity ?? 0);
          }
        }
        for (const st of p.stockTransfers ?? []) {
          if (st.fromKind === 'enterprise' && entInv[st.from]) {
            const prev = entInv[st.from][st.commodity] ?? 0;
            const next = prev - (st.quantity ?? 0);
            entInv[st.from][st.commodity] = next;
            if (prev > 0 && next <= 0) {
              entZeroed[st.from] = entZeroed[st.from] ?? {};
              entZeroed[st.from][st.commodity] = entZeroed[st.from][st.commodity] ?? {
                enterpriseId: st.from,
                name: initialEnts[st.from]?.name ?? st.from,
                commodity: st.commodity,
                initial: initialEnts[st.from]?.inventory?.[st.commodity] ?? prev,
                zeroAt: c.at,
                replenished: false,
              };
            }
          }
          if (st.toKind === 'enterprise' && entInv[st.to]) {
            entInv[st.to][st.commodity] = (entInv[st.to][st.commodity] ?? 0) + (st.quantity ?? 0);
            if (entZeroed[st.to]?.[st.commodity]) entZeroed[st.to][st.commodity].replenished = true;
          }
        }
      }
    }
  }

  const backroomZeroed = Object.values(entZeroed)
    .flatMap((byItem) => Object.values(byItem))
    .filter((entry) => !entry.replenished)
    .sort(
      (a, b) =>
        a.enterpriseId.localeCompare(b.enterpriseId) ||
        a.commodity.localeCompare(b.commodity, 'zh'),
    );
  const shelvesZeroed = Object.values(shelves).filter(
    (s) => s.zeroAt !== null && !s.restockedAfterZero,
  );
  const totalDays =
    maxAt > minAt ? Math.max(1, Math.ceil((maxAt - Math.max(0, minAt)) / 86_400_000)) : 1;
  const zeroSaleEnterprises = Object.values(entSales)
    .filter((e) => e.orders === 0)
    .map((e) => ({
      enterpriseId: e.enterpriseId,
      name: e.name,
      ownerAgentId: e.ownerAgentId,
      shelvedOffers: e.shelvedOffers,
      orders: e.orders,
      units: e.units,
      revenueCents: e.revenueCents,
    }))
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId));
  const enterprisesWithZeroSaleDay = Object.values(entSales)
    .filter((e) => e.daysWithSales.size < totalDays)
    .map((e) => ({
      enterpriseId: e.enterpriseId,
      name: e.name,
      orders: e.orders,
      activeDays: e.daysWithSales.size,
      totalDays,
    }));

  // "Full" means one of two things: the post took nobody this cycle (no place at all), or others
  // were taken before this applicant (lost the competition). Round 3 counted 14 applicants for
  // one nurse place as 13 refusals "by a post with no places".
  const acceptedIn = new Map();
  for (const p of resolutions)
    if (p.status === 'accepted') {
      const key = `${p.cycleNumber}|${p.occupationName}`;
      acceptedIn.set(key, (acceptedIn.get(key) ?? 0) + 1);
    }
  for (const p of resolutions)
    if (p.status === 'rejected' && p.reason === 'capacity-exhausted' && agents[p.agentId]) {
      if ((acceptedIn.get(`${p.cycleNumber}|${p.occupationName}`) ?? 0) === 0)
        agents[p.agentId].zeroCapRejected += 1;
      else agents[p.agentId].lostCompetition += 1;
    }
  // Unemployed: adults of working age without a job (live run 4 counted children and retirees:
  // 51 of its 77). A town without a recorded life stage counts everyone not retired.
  const stages = latestLifeStages(data.root);
  const unemployed = Object.values(agents)
    .filter(
      (a) =>
        a.finalJob === null &&
        !a.retired &&
        (stages[a.id] === undefined || stages[a.id] === 'adult'),
    )
    .sort((a, b) => a.id.localeCompare(b.id));
  const idleEmployed = Object.values(agents)
    .filter((a) => a.finalJob !== null && a.workOk === 0 && a.shelveOk === 0 && a.buyOk === 0)
    .sort((a, b) => a.id.localeCompare(b.id));
  const untreatedIllnesses = Object.values(agents)
    .filter((a) => a.illnesses > a.treated)
    .sort((a, b) => a.id.localeCompare(b.id));

  const unusedMenuItems = GEN2_MENU_CAPABILITIES.filter(([, cap]) => (capOk[cap] ?? 0) === 0).map(
    ([label, cap]) => ({ label, capability: cap }),
  );
  const alwaysEmptyApps = Object.entries(usageStats.look)
    .filter(([app, count]) => count > 0 && (usageStats.lookEmpty[app] ?? 0) === count)
    .map(([app, count]) => ({ app, looks: count }));

  const outOnly = [];
  const inOnly = [];
  for (const [commodity, f] of Object.entries(flows).sort(([a], [b]) => a.localeCompare(b, 'zh'))) {
    const inflow = f.produced + f.imported;
    const outflow = f.eaten + f.consumed + f.exported;
    if (outflow > 0 && inflow === 0) outOnly.push({ commodity, ...f });
    if (inflow > 0 && outflow === 0 && f.counterSold === 0) inOnly.push({ commodity, ...f });
  }
  const totalProduced = Object.values(flows).reduce((sum, f) => sum + f.produced, 0);

  const snap = latestSnapshotWorld(data.root);
  const sumAgents = (world) =>
    Object.values(world?.agents ?? {}).reduce((s, a) => s + (a.balance ?? 0), 0);
  const sumEnts = (world) =>
    Object.values(world?.enterprises ?? {}).reduce((s, e) => s + (e.balance ?? 0), 0);
  const sumBudget = (world) =>
    Object.values(world?.publicBudget?.serviceBalances ?? {}).reduce((s, v) => s + (v ?? 0), 0);
  const moneyDistribution = {
    source: snap ? `snapshot@${simLabel(snap.clock?.now ?? 0)}` : 'initial-only',
    initial: {
      agentsCents: sumAgents(initialWorld),
      enterprisesCents: sumEnts(initialWorld),
      bankCents: initialWorld.bank?.balance ?? 0,
      treasuryCents: (initialWorld.treasury ?? 0) + sumBudget(initialWorld),
    },
    ...(snap
      ? {
          latest: {
            agentsCents: sumAgents(snap),
            enterprisesCents: sumEnts(snap),
            bankCents: snap.bank?.balance ?? 0,
            treasuryCents: (snap.treasury ?? 0) + sumBudget(snap),
            moneySupplyCents: snap.moneySupply ?? 0,
          },
        }
      : {}),
    bankActivity: { depositsCount, depositsCents, loansIssuedCount, loansIssuedCents },
  };

  return {
    backroomZeroed,
    shelvesZeroed,
    zeroSaleEnterprises,
    enterprisesWithZeroSaleDay,
    totalEnterprises: Object.keys(initialEnts).length,
    unemployed,
    idleEmployed,
    untreatedIllnesses,
    unusedMenuItems,
    alwaysEmptyApps,
    oneWayCommodities: { outOnly, inOnly },
    production: { totalProduced, productionRecipesReads },
    moneyDistribution,
  };
}

// ---------------------------------------------------------------------------------------------

function analyse(root) {
  const data = load(root);
  const failures = classify(data);
  const calls = data.wakes.reduce((n, w) => n + w.tools.length, 0);
  const ends = {};
  for (const w of data.wakes) ends[w.end] = (ends[w.end] ?? 0) + 1;
  const layers = {};
  const rules = {};
  for (const f of failures) {
    layers[f.layer] = (layers[f.layer] ?? 0) + 1;
    const k = `${f.layer}|${f.label}|${f.cause}`;
    rules[k] = rules[k] ?? {
      layer: f.layer,
      label: f.label,
      cause: f.cause,
      count: 0,
      examples: [],
    };
    rules[k].count += 1;
    if (rules[k].examples.length < exampleCount) rules[k].examples.push(f);
  }
  const infra = (ends['time-limit'] ?? 0) + (ends.aborted ?? 0);
  const money = moneyFlows(data);
  const usageStats = usage(data);
  return {
    root,
    data,
    wakes: data.wakes.length,
    calls,
    failures,
    layers,
    rules: Object.values(rules).sort((a, b) => b.count - a.count),
    ends,
    infra,
    steps: stepUse(data.wakes),
    meanSteps: data.wakes.reduce((n, w) => n + w.steps, 0) / Math.max(1, data.wakes.length),
    payments: paymentAudit(data, money),
    memory: memoryAudit(data, money),
    usage: usageStats,
    retail: retail(data),
    breakpoints: loopBreakpoints(data, usageStats),
  };
}

const pct = (n, d) => `${((100 * n) / Math.max(1, d)).toFixed(1)}%`;

/** One trajectory excerpt: the brief lines that matter, the step before, the call, the refusal. */
function trajectory(f) {
  const w = f.wake;
  const lines = [`- \`${w.file}\`（${simLabel(w.sim)}，第 ${f.index + 1} 步）`];
  const brief = ['此处可做', '身边所见', '为什么醒']
    .filter((t) => w.sections[t])
    .map((t) => `【${t}】${clip(w.sections[t], 160)}`);
  if (brief.length) lines.push(`  - 简报：${brief.join(' ')}`);
  const prev = w.tools[f.index - 1];
  if (prev)
    lines.push(
      `  - 上一步：\`${prev.tool} ${clip(prev.arguments, 100)}\` → ${clip(prev.output, 200)}`,
    );
  lines.push(`  - 调用：\`${f.tool} ${clip(JSON.stringify(f.args), 160)}\``);
  lines.push(`  - 返回：${clip(f.raw, 220)}`);
  if (f.detail) lines.push(`  - 细节：${f.detail}`);
  const next = w.tools[f.index + 1];
  if (next)
    lines.push(
      `  - 下一步：\`${next.tool} ${clip(next.arguments, 100)}\`${failed(next) ? '（又被拒）' : ''}`,
    );
  return lines.join('\n');
}

function markdown(results) {
  const out = [];
  const names = results.map((r) => basename(r.root));
  const window = `${simLabel(fromSim === 0 ? 0 : fromSim)} → ${untilSim === Number.MAX_SAFE_INTEGER ? '结束' : simLabel(untilSim)}`;
  out.push(`# Harness 失败分类（${window}）`, '');
  const row = (label, f) => `| ${label} | ${results.map(f).join(' | ')} |`;
  out.push(`| 指标 | ${names.join(' | ')} |`, `| --- | ${names.map(() => '---').join(' | ')} |`);
  out.push(row('醒来', (r) => r.wakes));
  out.push(row('工具调用', (r) => r.calls));
  out.push(
    row('失败调用（失败率）', (r) => `${r.failures.length}（${pct(r.failures.length, r.calls)}）`),
  );
  for (const [k, label] of Object.entries(LAYERS))
    if (k !== 'infra')
      out.push(
        row(
          `· ${label}`,
          (r) => `${r.layers[k] ?? 0}（${pct(r.layers[k] ?? 0, r.failures.length)}）`,
        ),
      );
  out.push(
    row('碰到步数护栏的醒来', (r) => {
      const n = (r.ends['step-limit'] ?? 0) + (r.ends['budget-exhausted'] ?? 0);
      return `${n}（${pct(n, r.wakes)}）`;
    }),
  );
  out.push(
    row(
      '打转被停的醒来',
      (r) => `${r.ends['loop-stopped'] ?? 0}（${pct(r.ends['loop-stopped'] ?? 0, r.wakes)}）`,
    ),
  );
  out.push(
    row(
      '自己用 wait 结束的醒来',
      (r) => `${r.ends.waiting ?? 0}（${pct(r.ends.waiting ?? 0, r.wakes)}）`,
    ),
  );
  out.push(
    row(
      '超时的醒来',
      (r) => `${r.ends['time-limit'] ?? 0}（${pct(r.ends['time-limit'] ?? 0, r.wakes)}）`,
    ),
  );
  out.push(row('平均步数/醒来', (r) => r.meanSteps.toFixed(2)));
  out.push(row('超时/中止的醒来（后端）', (r) => `${r.infra}（${pct(r.infra, r.wakes)}）`));
  out.push(row('同额重复付款（对·额）', (r) => r.payments.repeated.length));
  out.push(row('欠着债时用 give 付给债主', (r) => r.payments.giftToCreditor.length));
  out.push(row('记忆底稿份数', (r) => r.memory.folds));
  for (const kind of ['flattened-repeat', 'settled-as-open', 'reversed', 'wrong-id', 'citation'])
    out.push(row(`· 底稿 ${kind}`, (r) => r.memory.issues.filter((i) => i.kind === kind).length));
  out.push(row('当面说话（成功）', (r) => r.usage.speech));
  out.push(row('私信（成功）', (r) => r.usage.dms));
  out.push(
    row(
      '约定（提出/接受成功）',
      (r) =>
        `${r.usage.agreements['agreements.propose ok'] ?? 0}/${r.usage.agreements['agreements.respond ok'] ?? 0}`,
    ),
  );
  out.push(
    row('成交（买卖/进出口）', (r) => Object.values(r.usage.trades).reduce((a, b) => a + b, 0)),
  );
  out.push(
    row(
      'look 次数（空菜单）',
      (r) =>
        `${Object.values(r.usage.look).reduce((a, b) => a + b, 0)}（${Object.values(r.usage.lookEmpty).reduce((a, b) => a + b, 0)}）`,
    ),
  );
  out.push(
    row('零成交店铺 / 总店铺', (r) =>
      r.breakpoints
        ? `${r.breakpoints.zeroSaleEnterprises.length}/${r.breakpoints.totalEnterprises}`
        : '—',
    ),
  );
  out.push(
    row('库存归零不再补（库房项/货架）', (r) =>
      r.breakpoints
        ? `${r.breakpoints.backroomZeroed.length}/${r.breakpoints.shelvesZeroed.length}`
        : '—',
    ),
  );
  out.push(
    row('期末失业的劳动年龄居民（人）', (r) =>
      r.breakpoints ? r.breakpoints.unemployed.length : '—',
    ),
  );
  out.push(
    row('单向流动商品（只出不进/只进不出）', (r) =>
      r.breakpoints
        ? `${r.breakpoints.oneWayCommodities.outOnly.length}/${r.breakpoints.oneWayCommodities.inOnly.length}`
        : '—',
    ),
  );
  out.push(
    row('从未被用的菜单项', (r) => (r.breakpoints ? r.breakpoints.unusedMenuItems.length : '—')),
  );
  out.push(
    row('物理生产产出 / 查配方次数', (r) =>
      r.breakpoints
        ? `${r.breakpoints.production.totalProduced}/${r.breakpoints.production.productionRecipesReads}`
        : '—',
    ),
  );
  out.push(
    row('生病未治疗人数', (r) => (r.breakpoints ? r.breakpoints.untreatedIllnesses.length : '—')),
  );
  out.push('');
  for (const r of results.filter((x) => x.retail !== undefined)) {
    out.push(`## 零售补货：${basename(r.root)}`, '');
    out.push(
      '| 店（企业） | 上架 | 补货 | 以店名义从外地进货 | 店主自己从外地买 | 店主在镇上柜台买 | 柜台卖空次数 | 柜台空着的时长 |',
      '| --- | --- | --- | --- | --- | --- | --- | --- |',
    );
    for (const [id, f] of Object.entries(r.retail))
      out.push(
        `| ${id}（${f.counters.join('、')}） | ${f.publish} | ${f.restock} | ${f.outsideAsFirm} | ${f.ownerOutside} | ${f.ownerTown} | ${f.empties} | ${(f.emptyMs / 3600000).toFixed(1)} 小时 |`,
      );
    out.push('');
  }
  for (const r of results.filter((x) => x.prior !== true)) {
    out.push(`## ${basename(r.root)}：${r.root}`, '');
    out.push('### 各层的次数和占比', '');
    out.push('| 层 | 次数 | 占失败 |', '| --- | --- | --- |');
    for (const [k, label] of Object.entries(LAYERS))
      if (k !== 'infra')
        out.push(
          `| ${label} | ${r.layers[k] ?? 0} | ${pct(r.layers[k] ?? 0, r.failures.length)} |`,
        );
    out.push('', '### 按失败种类（含同一醒来里的重复）', '');
    out.push('| 种类 | 次数 | 首次所在层 | 其中重复（反馈层） |', '| --- | --- | --- | --- |');
    const byRule = new Map();
    for (const f of r.failures) {
      const g = byRule.get(f.label) ?? { n: 0, rep: 0, first: {} };
      g.n += 1;
      if (f.repeat > 0) g.rep += 1;
      else g.first[LAYERS[f.firstLayer]] = (g.first[LAYERS[f.firstLayer]] ?? 0) + 1;
      byRule.set(f.label, g);
    }
    for (const [label, g] of [...byRule].sort((x, y) => y[1].n - x[1].n).slice(0, 30))
      out.push(
        `| ${label} | ${g.n} | ${Object.entries(g.first)
          .map(([k, v]) => `${k} ${v}`)
          .join('，')} | ${g.rep} |`,
      );
    out.push('', '### 步数花在哪里', '');
    out.push(`全部醒来 / 用完步数的 ${r.steps.limitedWakes} 次醒来：`, '');
    out.push('| 用途 | 全部 | 用完步数的醒来 |', '| --- | --- | --- |');
    const kinds = new Set([...Object.keys(r.steps.total), ...Object.keys(r.steps.limited)]);
    const lim = Object.values(r.steps.limited).reduce((a, b) => a + b, 0);
    const tot = Object.values(r.steps.total).reduce((a, b) => a + b, 0);
    for (const k of kinds)
      out.push(
        `| ${k} | ${r.steps.total[k] ?? 0}（${pct(r.steps.total[k] ?? 0, tot)}） | ${r.steps.limited[k] ?? 0}（${pct(r.steps.limited[k] ?? 0, lim)}） |`,
      );
    out.push('', '### 失败的原因（按次数）', '');
    for (const g of r.rules.slice(0, 40)) {
      out.push(`#### [${LAYERS[g.layer]}] ${g.label} — ${g.count} 次`, '', `原因：${g.cause}`, '');
      for (const ex of g.examples) out.push(trajectory(ex));
      out.push('');
    }
    out.push('### 付款', '');
    for (const p of r.payments.repeated.slice(0, 12))
      out.push(
        `- 同额重复：${p.pair.replace('>', ' → ')} ${yuan(p.cents)} 元 ×${p.times}（${p.hows.join('；')}）`,
      );
    for (const p of (r.payments.distinctSales ?? []).slice(0, 12))
      out.push(
        `- 同额但是不同约定的买卖（不算重复）：${p.pair.replace('>', ' → ')} ${yuan(p.cents)} 元（${p.agreements.join('、')}）`,
      );
    for (const p of r.payments.giftToCreditor.slice(0, 12))
      out.push(
        `- give 给债主：${p.pair.replace('>', ' → ')} ${yuan(p.cents)} 元，${simLabel(p.at)}，当时欠 ${p.obligation} ${yuan(p.owedCents ?? 0)} 元${p.laterSettled ? '，之后又结清了这笔义务（重复付款）' : ''}`,
      );
    out.push(
      '',
      '### 记忆底稿',
      '',
      `底稿 ${r.memory.folds} 份，引用 ${r.memory.citations} 处。`,
      '',
    );
    for (const i of r.memory.issues.slice(0, 30))
      out.push(`- ${i.actor} ${simLabel(i.at)} [${i.kind}] ${i.text}`);
    out.push('', '### 菜单和成交', '');
    out.push(
      `- look：${JSON.stringify(r.usage.look)}；空菜单：${JSON.stringify(r.usage.lookEmpty)}`,
    );
    out.push(`- do 落到的能力：${JSON.stringify(r.usage.doBy)}`);
    out.push(
      `- 约定：${JSON.stringify(r.usage.agreements)}；模板：${JSON.stringify(r.usage.templates)}`,
    );
    out.push(`- 成交：${JSON.stringify(r.usage.trades)}`, '');
    const bp = r.breakpoints;
    out.push('### 闭环断点探测', '');
    out.push(
      `- **零成交店铺**（${bp.zeroSaleEnterprises.length}/${bp.totalEnterprises}）：${
        bp.zeroSaleEnterprises.length === 0
          ? '无'
          : bp.zeroSaleEnterprises
              .map((e) => `${e.name}(${e.enterpriseId}，上架 ${e.shelvedOffers} 项)`)
              .join('、')
      }`,
    );
    const zeroByEnt = new Map();
    for (const z of bp.backroomZeroed)
      zeroByEnt.set(z.enterpriseId, [...(zeroByEnt.get(z.enterpriseId) ?? []), z]);
    out.push(
      `- **企业库存归零不再补**：库房归零 ${bp.backroomZeroed.length} 项（涉及 ${zeroByEnt.size} 家企业：${
        zeroByEnt.size === 0
          ? '无'
          : [...zeroByEnt.entries()]
              .map(([eid, list]) => `${list[0].name}(${eid}) ${list.length} 项`)
              .join('、')
      }）；柜台货架售罄未补 ${bp.shelvesZeroed.length} 个`,
    );
    out.push(
      `- **长期失业与闲置**：期末失业的劳动年龄居民 ${bp.unemployed.length} 人（其中有工作却 0 上班/0 经营的闲置在岗者 ${bp.idleEmployed.length} 人）；申请公岗落选：岗位本轮 0 名额 ${bp.unemployed.reduce((s, a) => s + a.zeroCapRejected, 0)} 次，有名额但竞争落选 ${bp.unemployed.reduce((s, a) => s + a.lostCompetition, 0)} 次`,
    );
    out.push(
      `- **从未被用的菜单项**（${bp.unusedMenuItems.length} 项）：${
        bp.unusedMenuItems.length === 0
          ? '无'
          : bp.unusedMenuItems.map((u) => `${u.label}(${u.capability})`).join('、')
      }`,
    );
    if (bp.alwaysEmptyApps.length > 0)
      out.push(
        `- **100% 空菜单 App**：${bp.alwaysEmptyApps.map((a) => `${a.app}(${a.looks}/${a.looks} 空)`).join('、')}`,
      );
    out.push(
      `- **物理生产与医疗**：物理生产产出 ${bp.production.totalProduced} 件（居民查配方 ${bp.production.productionRecipesReads} 次）；生病未治疗 ${bp.untreatedIllnesses.length} 人${
        bp.untreatedIllnesses.length === 0
          ? ''
          : `（${bp.untreatedIllnesses.map((a) => `${a.name}(${a.id})`).join('、')}）`
      }`,
    );
    out.push(
      `- **单向流动商品**：只出不进 ${bp.oneWayCommodities.outOnly.length} 种（${
        bp.oneWayCommodities.outOnly.length === 0
          ? '无'
          : bp.oneWayCommodities.outOnly
              .map((c) => `${c.commodity}[吃${c.eaten}/出${c.exported}]`)
              .join('、')
      }）；只进不出 ${bp.oneWayCommodities.inOnly.length} 种（${
        bp.oneWayCommodities.inOnly.length === 0
          ? '无'
          : bp.oneWayCommodities.inOnly
              .map((c) => `${c.commodity}[进${c.imported}/产${c.produced}]`)
              .join('、')
      }）`,
    );
    const mdMoney = bp.moneyDistribution;
    const cur = mdMoney.latest ?? mdMoney.initial;
    out.push(
      `- **资金分布（${mdMoney.source}）**：居民 ${yuan(cur.agentsCents)} 元、企业 ${yuan(cur.enterprisesCents)} 元、镇银行 ${yuan(cur.bankCents)} 元（存款 ${mdMoney.bankActivity.depositsCount} 笔/${yuan(mdMoney.bankActivity.depositsCents)} 元，放贷 ${mdMoney.bankActivity.loansIssuedCount} 笔/${yuan(mdMoney.bankActivity.loansIssuedCents)} 元）、财政与预算 ${yuan(cur.treasuryCents)} 元`,
      '',
    );
  }
  return out.join('\n');
}

// --prior FILE.json:INDEX[:LABEL] (repeatable): a run analysed before, from its saved --json, in
// the side-by-side table only (its archive may be gone).
const priors = argv
  .flatMap((a, i) => (a === '--prior' ? [argv[i + 1]] : []))
  .map((spec) => {
    const [file, index = '0', label] = spec.split(':');
    const row = parse(readFileSync(file, 'utf8'))[Number(index)];
    return {
      ...row,
      root: label ?? row.root,
      prior: true,
      saved: { ...row, root: label ?? row.root },
      failures: { length: row.failures },
      infra: (row.ends?.['time-limit'] ?? 0) + (row.ends?.aborted ?? 0),
      memory: { ...row.memory, issues: row.memory?.issues ?? [] },
      payments: {
        repeated: row.payments?.repeated ?? [],
        giftToCreditor: row.payments?.giftToCreditor ?? [],
      },
    };
  });
const results = [...priors, ...roots.map(analyse)];
const md = markdown(results);
if (mdOut) writeFileSync(mdOut, md);
else console.log(md);
if (jsonOut)
  writeFileSync(
    jsonOut,
    JSON.stringify(
      results.map((r) =>
        r.prior
          ? r.saved
          : {
              root: r.root,
              wakes: r.wakes,
              calls: r.calls,
              failures: r.failures.length,
              layers: r.layers,
              ends: r.ends,
              meanSteps: r.meanSteps,
              steps: r.steps,
              rules: r.rules.map(({ examples, ...g }) => ({
                ...g,
                examples: examples.map((e) => `${e.wake.file}#${e.index + 1}`),
              })),
              payments: r.payments,
              memory: r.memory,
              usage: r.usage,
              retail: r.retail,
              breakpoints: r.breakpoints,
            },
      ),
      null,
      2,
    ),
  );
