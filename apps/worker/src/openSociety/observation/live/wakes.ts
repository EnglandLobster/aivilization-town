/**
 * Who was awake when, and what reached whom: kept as the numbers of the commits, whose words are read
 * again from the records when somebody asks.
 */
import type { WitnessLine } from '@aivilization/observability';
import type { OpenSocietyCommit } from '../../types';

export type Closing = {
  readonly turn: string;
  readonly commit: number;
  readonly at: number;
  readonly start: number;
  /** Closed in good order: only then do its private files say anything. */
  readonly clean: boolean;
};

const EXCERPT = 600;
export const excerpt = (text: string) =>
  text.length > EXCERPT ? text.slice(0, EXCERPT) + '…' : text;

/** The turns a commit closed. `schedule.wait` marks a turn non-running before this last record of it. */
const closedBy = (commit: OpenSocietyCommit) =>
  commit.capability !== 'turn.finished'
    ? []
    : (commit.turns ?? []).filter(
        ({ status, requeued }) => status !== 'running' && requeued !== true,
      );

export const closingOf = (commit: OpenSocietyCommit, turn: string) =>
  closedBy(commit).find(({ id }) => id === turn);

/**
 * What a commit says, and to whom. Deliberately narrow: a name in a payload, membership or a readable
 * document is no evidence that somebody saw it.
 */
export function witnessed(commit: OpenSocietyCommit): ReadonlyMap<string, readonly WitnessLine[]> {
  const seen = new Map<string, WitnessLine[]>();
  const add = (id: string, source: string, text: string, own = false, recordId?: string) => {
    const lines = seen.get(id) ?? [];
    lines.push({
      commit: commit.sequence,
      at: commit.at,
      label: own ? '居民自述' : '事件事实',
      source,
      text: excerpt(text),
      ...(recordId ? { recordId } : {}),
    });
    seen.set(id, lines);
  };
  if (commit.result.ok)
    for (const { actorId, status, summary } of closedBy(commit))
      if (status !== 'provider-error' && summary) add(actorId, '醒来交接', summary, true);
  for (const s of commit.inPersonStatements ?? []) {
    const talk = 'talk:' + s.id;
    add(s.speakerId, '亲口说', s.content, true, talk);
    const heard = new Set(s.recipientIds);
    for (const id of heard)
      if (id !== s.speakerId) add(id, '当面听到 · ' + s.speakerId, s.content, false, talk);
    for (const id of new Set(s.overheardBy ?? []))
      if (id !== s.speakerId && !heard.has(id))
        add(
          id,
          '在场 · ' + s.speakerId,
          s.whisper ? '看见低声交谈，未听见内容' : s.content,
          false,
          s.whisper ? undefined : talk,
        );
  }
  for (const e of commit.informationEvents ?? [])
    if (e.type === 'MessageSent') {
      const { id, senderId, recipientId, content } = e.message;
      add(senderId, '发出私信', content, true, 'mail:' + id);
      if (recipientId !== undefined)
        add(recipientId, '送达未证已读' + ' · ' + senderId, content, false, 'mail:' + id);
    }
  for (const e of commit.cognitiveEvents ?? [])
    add(e.entry.ownerId, '个人认知', e.entry.statement, true);
  for (const e of commit.worldEvents ?? [])
    if (e.type === 'ResidentCommerceCommitted')
      for (const item of e.payload.events) {
        if (item.type !== 'PaymentReceiptRecorded') continue;
        const { id, fromId, toId, amount } = item.receipt;
        add(fromId, '本人收付凭证', `付给 ${toId} · ${amount} 分`, false, 'receipt:' + id);
        if (toId !== fromId)
          add(toId, '本人收付凭证', `收到 ${fromId} · ${amount} 分`, false, 'receipt:' + id);
      }
  for (const e of commit.agreementEvents ?? [])
    if (e.type === 'CaseChanged') {
      const { filerId, respondentId, judgeId, claim, answer, ruling } = e.case;
      if (e.change === 'filed') add(filerId, '本人诉求', claim, true);
      if (e.change === 'answered' && answer) add(respondentId, '本人答辩', answer, true);
      if (e.change === 'ruled' && judgeId !== undefined && ruling)
        add(judgeId, '裁决原文', ruling.text, true);
    }
  return seen;
}

export class WakeIndex {
  private readonly closings = new Map<string, Closing[]>();
  private readonly touched = new Map<string, number[]>();

  record(commit: OpenSocietyCommit): void {
    const { sequence, at } = commit;
    for (const { actorId, id: turn, startedAt: start, status } of closedBy(commit)) {
      const own = this.closings.get(actorId) ?? [];
      const clean = commit.result.ok && status !== 'provider-error';
      own.push({ turn, commit: sequence, at, start, clean });
      this.closings.set(actorId, own);
    }
    for (const id of witnessed(commit).keys()) {
      const own = this.touched.get(id) ?? [];
      own.push(sequence);
      this.touched.set(id, own);
    }
  }

  /** Every wake of somebody's that was over by a commit, the first first. */
  closed(id: string, commit: number): readonly Closing[] {
    return (this.closings.get(id) ?? []).filter((one) => one.commit <= commit);
  }

  /** The commits that say something to or of somebody, the latest first. */
  toldTo(id: string, commit: number): readonly number[] {
    return (this.touched.get(id) ?? []).filter((one) => one <= commit).reverse();
  }
}
