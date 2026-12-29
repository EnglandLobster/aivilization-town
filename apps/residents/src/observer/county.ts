/** The towns of a county, each read in a thread of its own, and what is asked of them together. */
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import {
  countyMembers,
  countyOf,
  type CountyPart,
  type TownReading,
} from '@aivilization/worker/observation';
import { ObserverRequestError, OBSERVER_PREFIX, personOf } from './routes';
import type { FromTown, TownAnswer, TownQuestion } from './townThread';

/**
 * What a thread may hold at most, in MB: a town of thirty days needs less than half of it. Left to
 * itself each thread lets garbage pile up as if it were alone on the machine.
 */
const THREAD_MEMORY = { maxOldGenerationSizeMb: 768, maxYoungGenerationSizeMb: 48 };

type Waiting = { readonly done: (answer: never) => void; readonly fail: (error: Error) => void };

class Town {
  reading: TownReading;
  private readonly thread: Worker;
  private readonly waiting = new Map<number, Waiting>();
  private asked = 0;
  private broken: Error | undefined;

  constructor(
    readonly id: string,
    root: string,
    private readonly onReading: () => void,
  ) {
    this.reading = { id, commit: 0, at: 0, read: 0, total: 0, ready: false };
    this.thread = new Worker(new URL('./observer/townThread.js', import.meta.url), {
      workerData: { root: join(root, 'towns', id), member: id },
      resourceLimits: THREAD_MEMORY,
    });
    this.thread.on('message', (message: FromTown) => this.heard(message));
    this.thread.on('error', (error) => this.stop(error));
    this.thread.on('exit', () => this.stop(new Error('observer-town-stopped')));
  }

  ask<K extends TownQuestion['kind']>(
    question: Extract<TownQuestion, { kind: K }>,
  ): Promise<TownAnswer[K]> {
    if (this.broken !== undefined) return Promise.reject(this.broken);
    return new Promise((done, fail) => {
      const n = ++this.asked;
      this.waiting.set(n, { done, fail });
      this.thread.postMessage({ n, question });
    });
  }

  close = () => this.thread.terminate();

  private heard(message: FromTown): void {
    if ('reading' in message) {
      this.reading = message.reading;
      this.onReading();
      return;
    }
    const waiting = this.waiting.get(message.n);
    this.waiting.delete(message.n);
    if ('error' in message)
      waiting?.fail(
        message.status === 500
          ? new Error(message.error)
          : new ObserverRequestError(message.status, message.error),
      );
    else waiting?.done(message.answer as never);
  }

  private stop(error: Error): void {
    if (this.broken !== undefined) return;
    this.broken = error;
    process.stderr.write(
      `${JSON.stringify({ event: 'observer-town-stopped', town: this.id, error: error.message })}\n`,
    );
    for (const { fail } of this.waiting.values()) fail(error);
    this.waiting.clear();
  }
}

export function openCounty(root: string, onReading: (towns: readonly TownReading[]) => void) {
  const towns: Town[] = countyMembers.map(
    (id) => new Town(id, root, () => onReading(towns.map(({ reading }) => reading))),
  );

  /** The JSON at a path, or `ObserverRequestError`. */
  async function read(url: URL): Promise<string> {
    const what = url.pathname.slice(OBSERVER_PREFIX.length);
    if (what === 'reading') return JSON.stringify(towns.map(({ reading }) => reading));
    if (what === 'county') {
      const parts: CountyPart[] = await Promise.all(
        towns.map((one) => one.ask({ kind: 'county' })),
      );
      return JSON.stringify(countyOf(parts));
    }
    const town = towns.find(({ id }) => id === url.searchParams.get('town'));
    if (town === undefined) throw new ObserverRequestError(404, 'county-member-unknown');
    const id = personOf(url);
    if (id === undefined) return town.ask({ kind: 'read', url: url.href });
    const at = await town.ask({ kind: 'moment', url: url.href });
    const elsewhere = await Promise.all(
      towns
        .filter((one) => one !== town)
        .map(async (one) => ({ town: one.id, part: await one.ask({ kind: 'person', id, at }) })),
    );
    return town.ask({
      kind: 'read',
      url: url.href,
      elsewhere: elsewhere.flatMap(({ town: other, part }) =>
        part === undefined ? [] : [{ town: other, part }],
      ),
    });
  }
  return { read, close: () => Promise.all(towns.map((one) => one.close())) };
}
