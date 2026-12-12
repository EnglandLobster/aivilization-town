import type { OpenAgentOverhearingPolicy } from '@aivilization/agent-runtime';
import type { OpenSocietyState } from '../types';
import type { InPersonState, InPersonStatement } from './nearbyTypes';

/**
 * overhearing-v1: the statements a resident stood beside since their last wake, as the context
 * shows them (newest first, capped, with the real total). A whisper shows who whispered to whom and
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

/** Per statement table, each bystander's statements: built once per table, read per context. */
const byBystander = new WeakMap<InPersonState, ReadonlyMap<string, readonly InPersonStatement[]>>();
function overheardIndex(table: InPersonState) {
  let index = byBystander.get(table);
  if (index === undefined) {
    const built = new Map<string, InPersonStatement[]>();
    for (const statement of Object.values(table.statements))
      for (const id of statement.overheardBy ?? []) {
        const list = built.get(id);
        if (list === undefined) built.set(id, [statement]);
        else list.push(statement);
      }
    index = built;
    byBystander.set(table, index);
  }
  return index;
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
    .sort((a, b) => b.at - a.at || a.id.localeCompare(b.id, 'en'));
  return {
    version: 'overhearing-v1',
    items: heard.slice(0, policy.maxShown).map((statement) => {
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
