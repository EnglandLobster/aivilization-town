/**
 * resident-vitality-v1: the first millisecond a body dies within one time step.
 *
 * `probe(at)` advances the town from the step's start to `at` and says whether anyone is dead
 * there, with the health of each watched resident. Nobody is dead at `alive`, someone is at `dead`,
 * and death is final while time passes (health only falls), so there is exactly one first instant;
 * halving the interval finds it in about log2(dead - alive) probes (19-27 for a step of seconds to
 * a day), each a whole-town advance.
 *
 * This finds the same instant from each resident's own rate of loss: two probes at which a
 * watched resident is alive give the slope of their health, the line gives the millisecond it
 * reaches the death tolerance, and that guess is confirmed by probing it and the millisecond before
 * (or after). A guess only narrows the interval that halving narrows, so the answer is the one
 * halving gives, whatever the guesses: a wrong guess (a rate that changes within the step, when
 * hunger or exhaustion begins, or illness) costs its probes and is followed by a halving. After a
 * few guesses it halves only, so it never takes much more than halving would.
 */
export type DeathProbe = {
  readonly dies: boolean;
  /** Health of each watched resident still in the town at the probed instant. */
  readonly health: Readonly<Record<string, number>>;
};
export type DeathSearch = {
  /** The first instant in (alive, dead] at which someone is dead. */
  readonly at: number;
  /** Instants probed, in order. */
  readonly probes: readonly number[];
};

const MAX_GUESSES = 4;

export function firstDeathInstant(input: {
  /** An instant nobody is dead at, with the watched residents' health there. */
  readonly alive: number;
  readonly aliveHealth: Readonly<Record<string, number>>;
  /** An instant someone is dead at. */
  readonly dead: number;
  /** Residents who may be the first to die (those dead at `dead`). */
  readonly watched: readonly string[];
  /** A body is dead at or below this health. */
  readonly tolerance: number;
  readonly probe: (at: number) => DeathProbe;
}): DeathSearch {
  let lo = input.alive;
  let hi = input.dead;
  const probes: number[] = [];
  let previous: { at: number; health: Readonly<Record<string, number>> } | undefined;
  let last = { at: lo, health: input.aliveHealth };
  const step = (at: number) => {
    probes.push(at);
    const p = input.probe(at);
    if (p.dies) hi = at;
    else {
      previous = last;
      last = { at, health: p.health };
      lo = at;
    }
  };
  /** The earliest millisecond the last two living points' lines reach the tolerance, if any falls. */
  const guess = (): number | undefined => {
    if (previous === undefined) return undefined;
    const span = last.at - previous.at;
    let first = Number.POSITIVE_INFINITY;
    for (const id of input.watched) {
      const before = previous.health[id];
      const now = last.health[id];
      if (before === undefined || now === undefined || !(now < before)) continue;
      first = Math.min(first, last.at + ((now - input.tolerance) * span) / (before - now));
    }
    if (!Number.isFinite(first)) return undefined;
    return Math.max(lo + 1, Math.min(hi, Math.ceil(first)));
  };
  let guesses = 0;
  while (hi - lo > 1) {
    const g = guesses < MAX_GUESSES ? guess() : undefined;
    if (g === undefined) {
      step(Math.floor((lo + hi) / 2));
      continue;
    }
    guesses += 1;
    // Confirm the guess: dead there and alive the millisecond before.
    if (g < hi) step(g);
    if (hi - lo > 1) step(hi === g ? g - 1 : g + 1);
    if (hi - lo > 1) step(Math.floor((lo + hi) / 2));
  }
  return { at: hi, probes };
}
