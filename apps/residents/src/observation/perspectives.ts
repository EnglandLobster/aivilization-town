import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  ResidentLens,
  TownObserver,
  TownPerspectives,
  WitnessLine,
} from '@aivilization/worker/observation';
import { readMemoryLog } from '../memory/memoryLog';
import {
  projectWorkingMemory,
  TEMPERAMENT_DIMENSIONS,
  INTENTION_HORIZONS,
} from '../memory/workingMemory';
import { PROVENANCE_LABEL, type MemoryProvenance } from '../memory/provenance';
import { INTENTION_HORIZON_LABELS, INTENTION_STATUS_LABELS } from '../memory/intentions';
import { DECISION_TRACE_DISCLAIMER } from '../decisionTrace';

type History = TownObserver['history'];
type Records = ReturnType<History['commitsThrough']>;
type Close = { commit: number; at: number; summary: string; reason: string; start: number };
const sourceOf = (p?: unknown) =>
  typeof p === 'string' && Object.hasOwn(PROVENANCE_LABEL, p)
    ? PROVENANCE_LABEL[p as MemoryProvenance]
    : '来源未记';
const plain = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && !Array.isArray(x);
const words = (x: unknown) => (typeof x === 'string' ? x : '');
const excerpt = (x: string) => (x.length > 600 ? x.slice(0, 600) + '…' : x);
const safeFile = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isFile();
export const validResidentKey = (id: string) =>
  /^[\p{L}\p{N}_:-][\p{L}\p{N}_.:-]{0,159}$/u.test(id);

function directoryOf(root: string, id: string) {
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
function wake(directory: string | undefined, id: string, turn: string, end: Close) {
  const lines: WitnessLine[] = [];
  const add = (label: WitnessLine['label'], source: string, text: string) => {
    if (text.trim())
      lines.push({ label, source, text: excerpt(text), commit: end.commit, at: end.at });
  };
  add('事件事实', '醒来', end.reason === 'free-activity' ? '自由活动' : end.reason);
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
  add('居民自述', '交接', end.summary);
  add('旁观推断', '仅按时间串联', DECISION_TRACE_DISCLAIMER);
  return { id: turn, at: end.start, commit: end.commit, lines };
}

// Deliberately narrower than the CLI trace. A name in a payload, membership or a readable
// document is not evidence that this person saw it. For groups require their own read receipt.
function correspondence(commits: Records, id: string, at: number) {
  const evidence: WitnessLine[] = [];
  const closed = new Map<string, Close>();
  const group = new Map<string, { authorId: string; content: string }>();
  for (const c of commits) {
    if (c.at > at) continue;
    const add = (source: string, text: string, self = false, recordId?: string) => {
      evidence.push({
        commit: c.sequence,
        at: c.at,
        label: self ? '居民自述' : '事件事实',
        source,
        text: excerpt(text),
        ...(recordId ? { recordId } : {}),
      });
    };
    // schedule.wait and budget exhaustion already mark the turn non-running before the
    // final journal record. Only the explicit close authorizes its private file.
    if (c.capability === 'turn.finished' && c.result.ok)
      for (const t of c.turns ?? [])
        if (
          t.actorId === id &&
          t.status !== 'running' &&
          t.status !== 'provider-error' &&
          !t.requeued &&
          t.startedAt <= at
        ) {
          closed.set(t.id, {
            commit: c.sequence,
            at: c.at,
            summary: t.summary,
            reason: t.reason,
            start: t.startedAt,
          });
          if (t.summary) add('醒来交接', t.summary, true);
        }
    for (const s of c.inPersonStatements ?? [])
      if (s.at <= at) {
        if (s.speakerId === id) add('亲口说', s.content, true, 'talk:' + s.id);
        else if (s.recipientIds.includes(id))
          add('当面听到 · ' + s.speakerId, s.content, false, 'talk:' + s.id);
        else if (s.overheardBy?.includes(id))
          add(
            '在场 · ' + s.speakerId,
            s.whisper ? '看见低声交谈，未听见内容' : s.content,
            false,
            s.whisper ? undefined : 'talk:' + s.id,
          );
      }
    for (const e of c.informationEvents ?? [])
      if ((e.type === 'MessageSent' || e.type === 'MessageRead') && e.message.sentAt <= at) {
        const m = e.message;
        if (m.senderId === id && e.type === 'MessageSent')
          add('发出私信', m.content, true, 'mail:' + m.id);
        if (m.recipientId === id)
          add(
            (e.type === 'MessageRead' ? '已读' : '送达未证已读') + ' · ' + m.senderId,
            m.content,
            false,
            'mail:' + m.id,
          );
      }
    for (const e of c.communicationEvents ?? []) {
      if (e.type === 'GroupMessageSent' && e.message.at <= at) {
        group.set(e.message.id, e.message);
        if (e.message.authorId === id)
          add('群内发言', e.message.content, true, 'group:' + e.message.id);
      }
      if (e.type === 'GroupMessagesRead' && e.ownerId === id)
        for (const key of e.messageIds) {
          const m = group.get(key);
          if (m) add('群内已读 · ' + m.authorId, m.content, false, 'group:' + key);
        }
    }
    for (const e of c.cognitiveEvents ?? [])
      if (e.entry.ownerId === id && e.entry.updatedAt <= at)
        add('个人认知', e.entry.statement, true);
    for (const e of c.worldEvents ?? []) {
      if (e.type === 'ResidentCommerceCommitted')
        for (const item of e.payload.events) {
          if (item.type !== 'PaymentReceiptRecorded') continue;
          const r = item.receipt;
          if (r.at <= at && (r.fromId === id || r.toId === id)) {
            add(
              '本人收付凭证',
              (r.fromId === id ? '付给 ' + r.toId : '收到 ' + r.fromId) + ' · ' + r.amount + ' 分',
              false,
              'receipt:' + r.id,
            );
          }
        }
      if (e.type === 'ResidentCourtCommitted') {
        const filing = e.payload.event;
        if (filing.type === 'CourtCaseFiled' && filing.case.filerId === id)
          add('本人诉求', filing.case.claim, true);
      }
    }
    for (const e of c.activityEvents ?? []) {
      if (e.type === 'ActivityInvited' && e.invitation.guestId === id)
        add('收到请帖', e.invitation.hostId + ' · ' + e.invitation.activityId);
      if (e.type === 'ActivityAnswered' && e.guestId === id)
        add('本人回帖', e.attend ? '应邀' : '婉拒');
    }
    for (const e of c.agreementEvents ?? [])
      if (e.type === 'CaseChanged') {
        if (e.change === 'filed' && e.case.filerId === id) add('本人诉求', e.case.claim, true);
        if (e.change === 'answered' && e.case.respondentId === id && e.case.answer)
          add('本人答辩', e.case.answer, true);
        if (e.change === 'ruled' && e.case.judgeId === id && e.case.ruling)
          add('裁决原文', e.case.ruling.text, true);
      }
  }
  return { closed, evidence: evidence.slice(-24).reverse() };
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
  const commits = history.commitsThrough(commit);
  const residents = ids.map((id): ResidentLens => {
    const { closed, evidence } = correspondence(commits, id, at);
    const directory = directoryOf(history.root, id);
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
      moments: history.incidents.moments(id, commit),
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
      evidence,
      wakes: [...closed]
        .slice(-5)
        .reverse()
        .map(([turn, end]) => wake(directory, id, turn, end)),
    };
  });
  const facts = history.incidents.recent(commit, 24);
  const target = commits.at(-1);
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
