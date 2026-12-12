/**
 * `scale-engine-v3` E6 (RFC W5 §7.1): the residents with something due, so the body executor and
 * the action-plan runner visit those instead of sorting and reading the whole town after every
 * turn. A resident is visited only if their committed record holds an active body intent (or an
 * active action plan); every other resident is a no-op for those runners, by their first test.
 *
 * The index follows every committed resident record (`touch`, from the runtime's one commit path)
 * and is built from the town once, the first time it is read. `visit` keeps the scan's order and
 * reach exactly: the same ID order, residents of the table the scan started from only, and a
 * resident that becomes due during the pass is visited if the scan would still reach them.
 */
import type { OpenSocietyEffects, OpenSocietyState, ResidentRuntimeState } from '../types';

type Due = 'body' | 'plan' | 'started';
const isDue: Record<Due, (resident: ResidentRuntimeState) => boolean> = {
  body: (resident) => resident.body?.intent?.status === 'active',
  plan: (resident) => resident.plan?.status === 'active',
  // An intent holding a started activity: the only records `reconcileStartedEffects` can change.
  started: (resident) => resident.body?.intent?.started !== undefined,
};
const byId = (a: string, b: string) => a.localeCompare(b, 'en');

export class ResidentDueIndex {
  readonly #due: Record<Due, Set<string> | undefined> = {
    body: undefined,
    plan: undefined,
    started: undefined,
  };
  /** Residents that became due since the pass in progress last looked. */
  readonly #added: Record<Due, string[]> = { body: [], plan: [], started: [] };

  touch(effects: OpenSocietyEffects): void {
    for (const resident of effects.residents ?? [])
      for (const kind of ['body', 'plan', 'started'] as const) {
        const set = this.#due[kind];
        if (set === undefined) continue;
        if (isDue[kind](resident)) {
          if (!set.has(resident.actorId)) {
            set.add(resident.actorId);
            this.#added[kind].push(resident.actorId);
          }
        } else set.delete(resident.actorId);
      }
  }

  #set(kind: Due, residents: OpenSocietyState['residents']): Set<string> {
    let set = this.#due[kind];
    if (set === undefined) {
      set = new Set();
      for (const [id, resident] of Object.entries(residents))
        if (isDue[kind](resident)) set.add(id);
      this.#due[kind] = set;
    }
    return set;
  }

  /**
   * Whether any resident of `state` after `effects` may hold a started activity (the committed
   * records, and the commit's own). False means `reconcileStartedEffects` has nothing to change.
   */
  anyStarted(state: OpenSocietyState, effects: OpenSocietyEffects): boolean {
    return (
      this.#set('started', state.residents).size > 0 ||
      (effects.residents ?? []).some(isDue.started)
    );
  }

  /** Runs `run` for each due resident, in the order and reach of a full sorted scan. */
  visit(kind: Due, state: () => OpenSocietyState, run: (actorId: string) => void): void {
    const start = state().residents;
    const set = this.#set(kind, start);
    this.#added[kind] = [];
    const queue = [...set].filter((id) => Object.hasOwn(start, id)).sort(byId);
    const queued = new Set(queue);
    for (let at = 0; at < queue.length; at++) {
      const current = queue[at]!;
      run(current);
      const added = this.#added[kind];
      if (!added.length) continue;
      this.#added[kind] = [];
      for (const id of added) {
        if (queued.has(id) || !Object.hasOwn(start, id) || byId(id, current) <= 0) continue;
        queued.add(id);
        // Into the rest of the queue at its ID position.
        let position = at + 1;
        while (position < queue.length && byId(queue[position]!, id) < 0) position++;
        queue.splice(position, 0, id);
      }
    }
  }
}
