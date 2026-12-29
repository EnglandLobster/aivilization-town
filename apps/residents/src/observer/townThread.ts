/**
 * One town's observer in a thread of its own: it reads the town's records from the first to the last
 * in short turns, says how far it is, and answers between them from what it has read so far.
 */
import { parentPort, workerData } from 'node:worker_threads';
import {
  countyMembers,
  createTownObserver,
  type CountyPart,
  type TownReading,
} from '@aivilization/worker/observation';
import { storyReader, type Elsewhere, type PersonPart } from '../observation/stories';
import { momentOf, ObserverRequestError, readTown } from './routes';

export type TownQuestion =
  /** A document of the viewer's, as JSON text. */
  | { readonly kind: 'read'; readonly url: string; readonly elsewhere?: readonly Elsewhere[] }
  | { readonly kind: 'moment'; readonly url: string }
  | { readonly kind: 'person'; readonly id: string; readonly at: number }
  | { readonly kind: 'county' };
export type TownAnswer = {
  readonly read: string;
  readonly moment: number;
  readonly person: PersonPart | undefined;
  readonly county: CountyPart;
};
export type ToTown = { readonly n: number; readonly question: TownQuestion };
export type FromTown =
  | { readonly reading: TownReading }
  | { readonly n: number; readonly answer: TownAnswer[keyof TownAnswer] }
  | { readonly n: number; readonly status: number; readonly error: string };

/** How long it reads before it looks whether somebody has asked something. */
const TURN_MS = 40;
const TELL_EVERY_MS = 250;

const { root, member } = workerData as { root: string; member: (typeof countyMembers)[number] };
const port = parentPort!;
const observer = createTownObserver({ root, member });
const { history } = observer;
let ready = false;

const tell = () =>
  port.postMessage({
    reading: {
      id: member,
      commit: history.revision,
      at: history.simulationTime,
      ...history.progress(),
      ready,
    },
  } satisfies FromTown);

function answer(question: TownQuestion): TownAnswer[keyof TownAnswer] {
  switch (question.kind) {
    case 'read': {
      const url = new URL(question.url);
      // A commit already read stays as it is; whoever asks for the last or a later one wants what the
      // town has written since.
      const commit = url.searchParams.get('commit');
      if (ready && (commit === null || Number(commit) > history.revision)) observer.refresh();
      return JSON.stringify(readTown(observer, url, question.elsewhere));
    }
    case 'moment':
      return momentOf(observer, new URL(question.url));
    case 'person': {
      if (ready && question.at > history.simulationTime) observer.refresh();
      return storyReader(history, history.commitAt(question.at)).part(question.id);
    }
    case 'county':
      if (ready) observer.refresh();
      return observer.county!.part();
  }
}

port.on('message', ({ n, question }: ToTown) => {
  try {
    port.postMessage({ n, answer: answer(question) } satisfies FromTown);
  } catch (error) {
    const known = error instanceof ObserverRequestError;
    const reason = error instanceof Error ? error.message : String(error);
    port.postMessage({ n, status: known ? error.status : 500, error: reason } satisfies FromTown);
  }
});

let told = 0;
const readOn = () => {
  ready = observer.refresh(TURN_MS);
  if (ready || performance.now() - told > TELL_EVERY_MS) {
    told = performance.now();
    tell();
  }
  if (!ready) setImmediate(readOn);
};
tell();
setImmediate(readOn);
