/**
 * 信访 (appointed-governance-v1): what residents tell the town government, derived from committed
 * messages only (nothing extra is stored, so it replays). A petition is a message to an official
 * that starts `【信访·<类别>】`; the official's answer is a message from them that starts
 * `【信访答复·<类别>】` (办了 or 不办 with the reason). Petitions about the same matter (the same
 * category, to the same official) are merged into one line counted in households.
 */
import { countyV3FamilyOpeningOfDefinition } from '../countyV2Founding';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';

/** A resident's household (the opening's), else the resident alone. */
export function householdResolver(manifest: OpenSocietyManifest): (residentId: string) => string {
  const opening =
    manifest.townDefinition === undefined
      ? undefined
      : countyV3FamilyOpeningOfDefinition(manifest.townDefinition);
  return (id) => opening?.households.find((h) => h.memberIds.includes(id))?.householdId ?? id;
}

export const PETITION_TOPICS = [
  '吃不上饭',
  '没工作',
  '看病',
  '欠费',
  '缺货',
  '住房',
  '物价',
  '纠纷',
  '其他',
] as const;
const PETITION = '【信访·';
const ANSWER = '【信访答复·';

/** The category a resident wrote first (`吃不上饭：…`), else 其他. */
export function petitionContent(text: string): string {
  const head = /^\s*([^：:\s]{1,6})\s*[：:]/u.exec(text)?.[1];
  const topic = (PETITION_TOPICS as readonly string[]).includes(head ?? '') ? head! : '其他';
  const body = text.replace(/^\s*[^：:\s]{1,6}\s*[：:]/u, '').trim() || text.trim();
  return `${PETITION}${topic}】${body}`;
}
export function petitionAnswerContent(topic: string, text: string): string {
  return `${ANSWER}${topic}】${text.trim()}`;
}
const parse = (content: string, prefix: string) => {
  if (!content.startsWith(prefix)) return undefined;
  const end = content.indexOf('】');
  return end < 0
    ? undefined
    : { topic: content.slice(prefix.length, end), body: content.slice(end + 1) };
};

export type PetitionGroup = {
  readonly topic: string;
  /** Households that raised it and have no answer yet (merged). */
  readonly households: number;
  readonly petitioners: readonly string[];
  readonly firstAt: number;
  readonly sample: string;
};

/** Open petitions to one official, merged by category. */
export function openPetitionGroups(
  state: OpenSocietyState,
  officialId: string,
  householdOf: (residentId: string) => string,
): readonly PetitionGroup[] {
  const messages = Object.values(state.information.messages);
  const lastAnswer = new Map<string, number>();
  for (const m of messages) {
    if (m.senderId !== officialId) continue;
    const a = parse(m.content, ANSWER);
    if (a) lastAnswer.set(a.topic, Math.max(lastAnswer.get(a.topic) ?? 0, m.sentAt));
  }
  const groups = new Map<
    string,
    { homes: Set<string>; people: Set<string>; firstAt: number; sample: string }
  >();
  for (const m of messages.sort((a, b) => a.sentAt - b.sentAt || a.id.localeCompare(b.id, 'en'))) {
    if (m.recipientId !== officialId) continue;
    const p = parse(m.content, PETITION);
    if (!p || m.sentAt <= (lastAnswer.get(p.topic) ?? -1)) continue;
    const g = groups.get(p.topic) ?? {
      homes: new Set<string>(),
      people: new Set<string>(),
      firstAt: m.sentAt,
      sample: p.body.trim().slice(0, 40),
    };
    g.homes.add(householdOf(m.senderId));
    g.people.add(m.senderId);
    groups.set(p.topic, g);
  }
  return [...groups.entries()]
    .map(([topic, g]) => ({
      topic,
      households: g.homes.size,
      petitioners: [...g.people].sort(),
      firstAt: g.firstAt,
      sample: g.sample,
    }))
    .sort((a, b) => b.households - a.households || a.topic.localeCompare(b.topic, 'zh'));
}

/** What a petitioner sees of their own petitions: answered (with the answer) or still open. */
export function myPetitions(
  state: OpenSocietyState,
  residentId: string,
  householdOf: (residentId: string) => string,
  now: number,
  keepAnsweredMs: number,
): readonly {
  readonly officialId: string;
  readonly topic: string;
  readonly answer?: string;
  readonly households: number;
}[] {
  const messages = Object.values(state.information.messages);
  const latest = new Map<string, { at: number; officialId: string; topic: string }>();
  for (const m of messages) {
    if (m.senderId !== residentId) continue;
    const p = parse(m.content, PETITION);
    if (!p) continue;
    const key = `${m.recipientId}|${p.topic}`;
    if ((latest.get(key)?.at ?? -1) < m.sentAt)
      latest.set(key, { at: m.sentAt, officialId: m.recipientId, topic: p.topic });
  }
  const out = [];
  for (const mine of latest.values()) {
    const answered = messages
      .filter(
        (m) =>
          m.senderId === mine.officialId &&
          m.sentAt >= mine.at &&
          parse(m.content, ANSWER)?.topic === mine.topic,
      )
      .sort((a, b) => b.sentAt - a.sentAt)[0];
    if (answered !== undefined && now - answered.sentAt > keepAnsweredMs) continue;
    const groups = openPetitionGroups(state, mine.officialId, householdOf).find(
      (g) => g.topic === mine.topic,
    );
    out.push({
      officialId: mine.officialId,
      topic: mine.topic,
      ...(answered === undefined ? {} : { answer: parse(answered.content, ANSWER)!.body.trim() }),
      households: groups?.households ?? 1,
    });
  }
  return out;
}
