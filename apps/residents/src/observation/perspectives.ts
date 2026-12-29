import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  ResidentLens,
  TownObserver,
  TownPerspectives,
  WitnessLine,
} from '@aivilization/worker/observation';
import { closingOf, excerpt, witnessed, type Closing } from '@aivilization/worker/observation';
import { readMemoryLog } from '../memory/memoryLog';
import {
  projectWorkingMemory,
  TEMPERAMENT_DIMENSIONS,
  INTENTION_HORIZONS,
} from '../memory/workingMemory';
import { PROVENANCE_LABEL, type MemoryProvenance } from '../memory/provenance';
import { INTENTION_HORIZON_LABELS, INTENTION_STATUS_LABELS } from '../memory/intentions';

type History = TownObserver['history'];
const sourceOf = (p?: unknown) =>
  typeof p === 'string' && Object.hasOwn(PROVENANCE_LABEL, p)
    ? PROVENANCE_LABEL[p as MemoryProvenance]
    : '来源未记';
const EVIDENCE_LINES = 24;
const plain = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && !Array.isArray(x);
const words = (x: unknown) => (typeof x === 'string' ? x : '');
const safeFile = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isFile();
export const validResidentKey = (id: string) =>
  /^[\p{L}\p{N}_:-][\p{L}\p{N}_.:-]{0,159}$/u.test(id);

export function residentDirectory(root: string, id: string) {
  const base = join(root, 'agent');
  const directory = join(base, id);
  if (
    validResidentKey(id) &&
    lstatSync(base, { throwIfNoEntry: false })?.isDirectory() &&
    lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()
  )
    return directory;
  return undefined;
}

// A trace is written at wake end. Its opening timestamp alone cannot authorize any of its lines.
function wake(history: History, directory: string | undefined, id: string, end: Closing) {
  const { turn } = end;
  const { summary = '', reason = '' } = closingOf(history.commitOf(end.commit), turn) ?? {};
  const lines: WitnessLine[] = [];
  const add = (label: WitnessLine['label'], source: string, text: string) => {
    if (text.trim())
      lines.push({ label, source, text: excerpt(text), commit: end.commit, at: end.at });
  };
  add('事件事实', '醒来', reason === 'free-activity' ? '自由活动' : reason);
  const file =
    directory && /^turn-[\p{L}\p{N}_.:-]+$/u.test(turn)
      ? join(directory, turn + '.json')
      : undefined;
  if (file && safeFile(file)) {
    let trace: unknown;
    try {
      trace = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      trace = undefined;
    }
    if (
      plain(trace) &&
      trace.turnId === turn &&
      (trace.actorId === undefined || trace.actorId === id) &&
      Array.isArray(trace.messages)
    ) {
      for (const m of trace.messages.filter(plain)) {
        if (m.role === 'user') add('事件事实', '简报节选', words(m.content));
        if (m.role === 'assistant') {
          add('居民自述', '原话', words(m.content));
          if (Array.isArray(m.toolCalls))
            for (const call of m.toolCalls.filter(plain)) {
              add('事件事实', '发起调用', words(call.name) + ' ' + words(call.arguments));
            }
        }
        if (m.role === 'tool') add('事件事实', '回执 · ' + words(m.tool), words(m.output));
      }
    }
  }
  add('居民自述', '交接', summary);
  add(
    '旁观推断',
    '仅按时间串联',
    '调取了某条记忆不能证明因果。本工具只呈现已提交事实、居民自述与时间相邻关系，不对居民决定打分或作好坏裁决。',
  );
  return { id: turn, at: end.start, commit: end.commit, lines };
}

/** What last reached somebody or came from them, the latest first. */
function evidenceOf(history: History, id: string, commit: number): WitnessLine[] {
  const lines: WitnessLine[] = [];
  for (const sequence of history.wakes.toldTo(id, commit)) {
    if (lines.length >= EVIDENCE_LINES) break;
    lines.push(...[...(witnessed(history.commitOf(sequence)).get(id) ?? [])].reverse());
  }
  return lines.slice(0, EVIDENCE_LINES);
}

export function perspectives(
  history: History,
  commit: number,
  ids: string[],
): TownPerspectives | undefined {
  const state = history.stateAt(commit);
  if (ids.some((id) => !validResidentKey(id) || !Object.hasOwn(state.residents, id)))
    return undefined;
  const at = state.world.clock.now;
  const residents = ids.map((id): ResidentLens => {
    const closed = new Map(
      history.wakes
        .closed(id, commit)
        .filter(({ clean }) => clean)
        .map((one) => [one.turn, one]),
    );
    const directory = residentDirectory(history.root, id);
    const events =
      directory && safeFile(join(directory, 'memory.jsonl')) ? readMemoryLog(directory).events : [];
    const memory = projectWorkingMemory(
      events.filter((e) => {
        const end = closed.get(e.turnId);
        return (
          end &&
          Number.isSafeInteger(e.at) &&
          e.at <= end.at &&
          e.at >= end.start &&
          (e.type !== 'intention' || e.intention?.updatedAt <= at)
        );
      }),
    );
    const blocks = memory.consolidation?.accepted ? memory.consolidation.blocks : undefined;
    const initial = history.temperament(id);
    const temperament = TEMPERAMENT_DIMENSIONS.flatMap((key) => {
      const text =
        memory.temperamentChanges
          ?.slice()
          .reverse()
          .find((t) => t.dimension === key)?.wording ?? initial?.[key];
      return text ? [words(text)] : [];
    });
    const notes = [...memory.episodes, ...memory.jots]
      .map(
        (e): WitnessLine => ({
          label: '居民自述',
          at: e.at,
          commit: closed.get(e.turnId)!.commit,
          source: sourceOf(e.provenance),
          text: excerpt(words(e.text)),
        }),
      )
      .sort((a, b) => b.commit - a.commit)
      .slice(0, 12);
    const obligations = Object.values(state.agreements?.obligations ?? {}).flatMap((o) => {
      if (
        (o.status !== 'open' && o.status !== 'defaulted') ||
        (o.debtorId !== id && o.creditorId !== id)
      )
        return [];
      const v = o.content;
      const detail =
        v.kind === 'money'
          ? v.amountCents + ' 分'
          : v.kind === 'goods'
            ? v.commodity + ' × ' + v.quantity
            : v.kind === 'wages'
              ? '工资'
              : v.text;
      return [
        {
          person: o.debtorId === id ? o.creditorId : o.debtorId,
          text:
            (o.debtorId === id ? '应付' : '应收') +
            ' · ' +
            detail +
            (o.status === 'defaulted' ? ' · 已逾期' : ''),
          due: o.dueAt,
        },
      ];
    });
    return {
      id,
      name:
        state.arrivedResidents?.[id]?.displayName ??
        history.manifest.residents.find((r) => r.id === id)?.displayName ??
        id,
      temperament,
      self: words(blocks?.self ?? memory.checkpoint?.text),
      impressions: Array.isArray(blocks?.people)
        ? blocks.people.filter(plain).map((p) => ({
            name: words(p.name),
            text: words(p.text),
            source: sourceOf(p.provenance),
          }))
        : [],
      doors: Array.isArray(blocks?.doors) ? blocks.doors.map(words) : [],
      ...(blocks === undefined || memory.consolidation === undefined
        ? {}
        : { notedAt: memory.consolidation.at }),
      worries: [
        ...(Array.isArray(blocks?.worries) ? blocks.worries.map(words) : []),
        ...Object.values(state.reminders)
          .filter((r) => r.ownerId === id && !r.done)
          .map((r) => r.text),
      ],
      intentions: INTENTION_HORIZONS.flatMap((h) =>
        (memory.intentions ?? [])
          .filter((i) => i.horizon === h && Object.hasOwn(INTENTION_STATUS_LABELS, i.status))
          .map((i) => ({
            horizon: INTENTION_HORIZON_LABELS[h],
            status: INTENTION_STATUS_LABELS[i.status],
            text: words(i.text),
          })),
      ),
      obligations,
      notes,
      evidence: evidenceOf(history, id, commit),
      wakes: [...closed.values()]
        .slice(-5)
        .reverse()
        .map((end) => wake(history, directory, id, end)),
    };
  });
  const facts = history.incidents.recent(commit, 24);
  const target = commit === 0 ? undefined : history.commitOf(commit);
  if (target && !facts.some((r) => r.commit === commit)) {
    const actor = target.actorId;
    const people = Object.hasOwn(state.residents, actor) ? [actor] : [];
    facts.unshift({
      commit,
      at,
      topic: '记录',
      title:
        (target.capability === 'turn.finished'
          ? '本次醒来结束'
          : target.capability === 'turn.started'
            ? '醒来'
            : target.capability) +
        ' · ' +
        (target.result.ok ? '已受理' : '被拒绝'),
      people,
    });
  }
  return { schema: 'town-perspectives-v1', commit, at, residents, facts };
}
