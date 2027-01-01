/**
 * What the towns of an offline check have done and held: every kind of event they committed and
 * every part of their state that had something in it. `scripts/verify-orphans.mjs` puts it beside
 * what the code declares, so a mechanism nobody can reach any more shows.
 */
import type { OpenSocietyRuntime } from '@aivilization/worker';
import { allThatCanBeAsked } from './rehearsal/tryOut';

export type Seen = {
  readonly events: Set<string>;
  readonly slots: Set<string>;
  /** The acts residents did, and the arguments they did them with (`rehearsal/tryOut.ts`). */
  readonly asked: Set<string>;
};
export const nothingSeen = (): Seen => ({ events: new Set(), slots: new Set(), asked: new Set() });

const holds = (value: unknown): boolean =>
  value !== null &&
  value !== undefined &&
  value !== 0 &&
  value !== false &&
  value !== '' &&
  (typeof value !== 'object' || Object.keys(value).length > 0);

/** Events are what has a `type`, wherever they are in a commit: a domain's own ride in another's. */
function noteEvents(events: Set<string>, value: unknown): void {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const one of value) noteEvents(events, one);
    return;
  }
  const { type } = value as { readonly type?: unknown };
  if (typeof type === 'string') events.add(type);
  for (const one of Object.values(value)) noteEvents(events, one);
}

const noteSlots = (slots: Set<string>, of: string, value: object): void => {
  for (const [slot, content] of Object.entries(value))
    if (holds(content)) slots.add(`${of}.${slot}`);
};

/** What is held for a while and let go (who is on the road) is only there while it lasts. */
export function noteHeld(seen: Seen, { state }: OpenSocietyRuntime): void {
  noteSlots(seen.slots, 'OpenSocietyState', state);
  noteSlots(seen.slots, 'WorldProjection', state.world);
  for (const agent of Object.values(state.world.agents))
    noteSlots(seen.slots, 'WorldAgentState', agent);
  for (const firm of Object.values(state.world.enterprises))
    noteSlots(seen.slots, 'WorldEnterpriseState', firm);
}

export function noteTown(seen: Seen, runtime: OpenSocietyRuntime): void {
  for (const { result: _receipt, ...commit } of runtime.journal.commits)
    noteEvents(seen.events, commit);
  noteHeld(seen, runtime);
}

export const seenJson = ({ events, slots, asked }: Seen): string => {
  const sorted = (set: Iterable<string>) => [...set].sort();
  const all = { events: sorted(events), slots: sorted(slots), asked: sorted(asked) };
  return `${JSON.stringify({ ...all, askable: allThatCanBeAsked() }, null, 1)}\n`;
};
