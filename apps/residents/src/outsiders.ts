/**
 * Each simulated day a few people outside who have heard of the town are asked, one light model
 * call each, whether they move there. The question states what the town has and nothing else; no
 * answer, or an unreadable one, is no. Without a model nobody is asked: code never answers for them.
 *
 * How many people a run can think for is the operator's matter, not the town's: at the run's
 * population limit nobody more is asked, and nobody in town is told of it.
 */
import type { ChatCompletionClient } from '@aivilization/llm';
import type { OpenSocietyRuntime } from '@aivilization/worker';

const QUESTION = [
  '你就是下面说的这个人，自己决定要不要搬去这个镇生活。搬不搬都可以，按你自己的情况想。',
  '只用一个词回答：「搬」或「不搬」。',
].join('\n');

/** The run's limit of people in town: what the operator named, else half as many again as founded. */
export const populationLimitOf = (runtime: OpenSocietyRuntime, named?: number): number =>
  named ?? Math.floor(runtime.manifest.residents.length * 1.5);

/** The answer in a model's text; undefined when there is none. */
export function comes(text: string): boolean | undefined {
  const said = /^[\s「“"'*]*(不搬|搬)(?!不)/u.exec(text)?.[1];
  return said === undefined ? undefined : said === '搬';
}

export type OutsiderOutcome = {
  readonly id: string;
  readonly name: string;
  readonly came: boolean;
  /** The model gave no readable answer. */
  readonly unread?: true;
};

export async function askOutsiders(input: {
  readonly runtime: OpenSocietyRuntime;
  readonly populationLimit: number;
  /** Their own answer to the question and what they know of the town. */
  readonly ask: (question: string, brief: string, id: string) => Promise<string>;
  readonly signal?: AbortSignal;
}): Promise<readonly OutsiderOutcome[]> {
  const { runtime } = input;
  const outcomes: OutsiderOutcome[] = [];
  const room = () => Object.keys(runtime.state.world.agents).length < input.populationLimit;
  if (!room()) return outcomes;
  for (const candidate of runtime.outsidersToday()) {
    if (input.signal?.aborted || !room()) break;
    // Whoever came before them today may have taken the job or the room: the brief is of now.
    let said: string;
    try {
      said = await input.ask(QUESTION, runtime.outsiderBrief(candidate), candidate.id);
    } catch {
      // Nobody was reached (a stopped run, a provider that fails): the question stays open and is
      // asked again. The wakes of the town tell an outage; a question never ends the run.
      break;
    }
    if (input.signal?.aborted) break;
    const answer = comes(said);
    const came = answer === true;
    const kept = runtime.outsiderAnswers(candidate.id, came);
    if (!kept.ok) throw new Error(`outsider-answer-not-kept:${kept.error ?? 'unknown'}`);
    outcomes.push({
      id: candidate.id,
      name: candidate.displayName,
      came,
      ...(answer === undefined ? { unread: true as const } : {}),
    });
  }
  return outcomes;
}

/** Asks through the run's model, and enters what it cost in the run's ledger. */
export const modelAsks =
  (
    runtime: OpenSocietyRuntime,
    client: ChatCompletionClient,
    model: string,
    options: { readonly routingId?: string; readonly signal?: AbortSignal } = {},
  ) =>
  async (question: string, brief: string, id: string): Promise<string> => {
    const { message, usage } = await client.complete({
      model,
      tools: [],
      messages: [
        { role: 'system', content: question },
        { role: 'user', content: brief },
      ],
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    runtime.recordBrainWake({
      residentId: id,
      tier: 'C',
      model,
      routingId: options.routingId ?? 'uniform',
      ...(usage === undefined
        ? {}
        : { promptTokens: usage.promptTokens, completionTokens: usage.completionTokens }),
    });
    return typeof message.content === 'string' ? message.content : '';
  };
