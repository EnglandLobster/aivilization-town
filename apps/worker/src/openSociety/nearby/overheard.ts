import type { OpenAgentOverhearingPolicy } from '@aivilization/agent-runtime';
import type { OpenSocietyState } from '../types';
import type { InPersonState, InPersonStatement } from './nearbyTypes';

/**
 * overhearing-v1: the statements a resident stood beside since their last wake, as the context
 * shows them (the newest, capped, oldest first, with the real total). A whisper shows who whispered to whom and
 * no words. Built from the committed statements only; nothing is relayed, summarized or chosen.
 */
export type OverheardView = {
  readonly version: 'overhearing-v1';
  readonly items: readonly {
    readonly at: number;
    readonly statementId: string;
    readonly speakerId: string;
    readonly recipientIds: readonly string[];
    readonly whisper?: true;
    readonly text: string;
  }[];
  readonly total: number;
  readonly readWith: string;
};

type StatementsByHearer = ReadonlyMap<string, readonly InPersonStatement[]>;
/** Per statement table, each hearer's statements: built once per table, read per context. */
const hearersOf = (hearers: (statement: InPersonStatement) => readonly string[]) => {
  const tables = new WeakMap<InPersonState, StatementsByHearer>();
  return (table: InPersonState): StatementsByHearer => {
    let index = tables.get(table);
    if (index === undefined) {
      const built = new Map<string, InPersonStatement[]>();
      for (const statement of Object.values(table.statements))
        for (const id of hearers(statement)) {
          const list = built.get(id);
          if (list === undefined) built.set(id, [statement]);
          else list.push(statement);
        }
      index = built;
      tables.set(table, index);
    }
    return index;
  };
};
const overheardIndex = hearersOf((statement) => statement.overheardBy ?? []);
const addressedIndex = hearersOf((statement) => statement.recipientIds);

/** What was said to a resident's face since their last wake began, oldest first, word for word. */
export type SpokenToView = {
  readonly items: readonly {
    readonly at: number;
    readonly statementId: string;
    readonly speakerId: string;
    readonly text: string;
  }[];
  /** Who said something before these, when not all fit. */
  readonly earlierFrom: readonly string[];
  readonly total: number;
};

/**
 * The statements that name this resident since their last wake began, and the one that woke them
 * however long it waited. The newest `most` are shown.
 */
export function spokenToContext(
  state: OpenSocietyState,
  actorId: string,
  most: number,
  since: number,
  wakeReason: string | undefined,
  nameOf: (id: string) => string,
): SpokenToView {
  const heard = (
    state.inPerson === undefined ? [] : (addressedIndex(state.inPerson).get(actorId) ?? [])
  )
    .filter((statement) => statement.at >= since || wakeReason?.endsWith(`:${statement.id}`))
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id, 'en'));
  return {
    items: heard.slice(-most).map((statement) => ({
      at: statement.at,
      statementId: statement.id,
      speakerId: statement.speakerId,
      text: `${nameOf(statement.speakerId)} 对你${statement.whisper ? '低声' : ''}说：「${statement.content}」`,
    })),
    earlierFrom: [...new Set(heard.slice(0, -most).map((statement) => statement.speakerId))],
    total: heard.length,
  };
}

export function overheardContext(
  state: OpenSocietyState,
  actorId: string,
  policy: OpenAgentOverhearingPolicy,
  since: number,
  nameOf: (id: string) => string,
): OverheardView {
  const heard = (
    state.inPerson === undefined ? [] : (overheardIndex(state.inPerson).get(actorId) ?? [])
  )
    .filter((statement) => statement.at >= since)
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id, 'en'));
  return {
    version: 'overhearing-v1',
    items: heard.slice(-policy.maxShown).map((statement) => {
      const to = statement.recipientIds.map(nameOf).join('、');
      return {
        at: statement.at,
        statementId: statement.id,
        speakerId: statement.speakerId,
        recipientIds: statement.recipientIds,
        ...(statement.whisper ? { whisper: true as const } : {}),
        text: statement.whisper
          ? `${nameOf(statement.speakerId)} 对 ${to} 低声说了话（你没听清）`
          : `${nameOf(statement.speakerId)} 对 ${to} 说：「${statement.content}」`,
      };
    }),
    total: heard.length,
    readWith: 'nearby_speech',
  };
}
