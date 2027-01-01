/**
 * How long people think, on a clock of its own: nobody waits for real. Measured in the month-1 run
 * (11,450 steps of 3,000 wakes): half the steps take 6.5 s, one in ten 28 s, one in twenty 45 s, one
 * in a hundred two minutes and a few more than four; and whoever is slow is slow all day, as the
 * model they think with is.
 */
import { brainRng, type BrainRng } from '../brains/random';
import type { ModelTime } from '../wakeBudget';

/** So many turns of the event loop with nobody at work, and everybody there is thinks. */
const QUIET_TURNS = 3;
/** Whoever takes longer has given up by then (the runner's own limit is ten minutes). */
const LONGEST_MS = 300_000;

const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));
/** A draw around 1 of the logarithmic normal distribution. */
const spread = (rng: BrainRng, sigma: number) =>
  Math.exp(sigma * Math.sqrt(-2 * Math.log(1 - rng.next())) * Math.cos(2 * Math.PI * rng.next()));

/** The time this resident takes for each step. */
export function paceOf(seed: string, actorId: string): () => number {
  const rng = brainRng(`${seed}|pace|${actorId}`);
  const own = 4_000 + 2_800 * spread(rng, 1.25);
  return () =>
    Math.min(LONGEST_MS, Math.round(own * spread(rng, 0.45) * (rng.chance(1 / 60) ? 12 : 1)));
}

export class ThinkingTime implements ModelTime {
  private at = 0;
  private due: { readonly at: number; readonly act: () => void }[] = [];
  private thinking = 0;
  private passes = false;
  /** How many are awake: while one of them is at work, no time passes. */
  constructor(private readonly awake: () => number) {}

  readonly now = () => this.at;
  readonly after = (ms: number, act: () => void) => {
    const one = { at: this.at + ms, act };
    this.due.push(one);
    return () => {
      this.due = this.due.filter((each) => each !== one);
    };
  };
  /** Resolves when they have thought for so long. */
  think(ms: number): Promise<void> {
    this.thinking += 1;
    return new Promise((resolve) => {
      this.after(ms, () => {
        this.thinking -= 1;
        resolve();
      });
      if (!this.passes) void this.pass();
    });
  }
  /** From one thing that is due to the next, as long as somebody thinks. */
  private async pass(): Promise<void> {
    this.passes = true;
    for (let quiet = 0; this.thinking > 0; ) {
      await nextTurn();
      quiet = this.thinking >= this.awake() ? quiet + 1 : 0;
      if (quiet < QUIET_TURNS) continue;
      quiet = 0;
      const next = this.due.reduce((first, one) => (one.at < first.at ? one : first));
      this.due = this.due.filter((one) => one !== next);
      this.at = Math.max(this.at, next.at);
      next.act();
    }
    this.passes = false;
  }
}
