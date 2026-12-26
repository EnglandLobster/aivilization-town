/**
 * Phase 2 lane B: the narrow pre-commit supply of a counterparty's necessary facts. Stub town
 * checks stand in for the world's read-only answer; the wake loop, the batch and the marks are real.
 */
import { describe, expect, test } from 'vitest';
import type { OpenToolRequest } from '@aivilization/agent-runtime';
import type { ChatCompletionClient, ChatMessage, ChatToolCall } from '@aivilization/llm';
import {
  HIGH_RISK_ACTION_CHECK_VERSION,
  NECESSARY_DELIVERY_MARKS_VERSION,
  NECESSARY_FACTS_VERSION,
  attachNecessaryDeliveryMarks,
  type HighRiskActionCheck,
  type HighRiskDecisionType,
  type NecessaryFactItem,
} from '@aivilization/memory';
import { runResidentAgentWake, type WakeOutcome } from './residentAgentWake';
import type { ResidentAgentInvoke } from './residentAgentTools';

const B = 'r-b';
const C = 'r-c';
const NAMES: Record<string, string> = { [B]: '王五', [C]: '赵六' };

function item(peer: string, id: string, line: string): NecessaryFactItem {
  return {
    itemId: id,
    category: 'breach-remedy',
    line,
    originalRef: `credit:${id}`,
    originalRefs: [`credit:${id}`],
    details: { lookup: 'authorized-fact-detail', ref: `credit:${id}`, recordKind: 'obligation' },
    peerId: peer,
    participantIds: ['r-a', peer],
    role: 'creditor',
    source: {
      channel: 'credit',
      recordKind: 'obligation',
      recordId: id,
      originalRef: `credit:${id}`,
    },
    occurredAt: 1,
    learnedAt: 1,
    counterpartyRelated: true,
  };
}

/** What the stub town knows about each person, by decision type. */
const FACTS: Record<string, Partial<Record<HighRiskDecisionType, NecessaryFactItem[]>>> = {
  [B]: {
    签约或约定: [item(B, 'b1', '王五上次迟交两天，后来已补齐。')],
    大额付款转账: [
      item(B, 'b1', '王五上次迟交两天，后来已补齐。'),
      item(B, 'b2', '王五还欠你 300 元，后天到期。'),
    ],
  },
  [C]: { 签约或约定: [item(C, 'c1', '赵六的租约下月到期。')] },
};

function check(
  type: HighRiskDecisionType,
  peer: string,
  extra: Partial<HighRiskActionCheck> = {},
): HighRiskActionCheck {
  return {
    version: HIGH_RISK_ACTION_CHECK_VERSION,
    action: { decisionType: type, capability: 'x', counterpartyIds: [peer] },
    counterparties: [
      {
        counterpartyId: peer,
        name: NAMES[peer] ?? peer,
        facts: {
          version: NECESSARY_FACTS_VERSION,
          viewerId: 'r-a',
          decisionType: type,
          counterpartyId: peer,
          commitSequence: 1,
          simTime: 1,
          items: FACTS[peer]?.[type] ?? [],
        },
      },
    ],
    ...extra,
  };
}

/** The stub town's read-only check: propose = contract, give ≥ 100 元 = large payment. */
const stubCheck = (request: OpenToolRequest): Promise<HighRiskActionCheck> => {
  const args = request.arguments;
  if (request.name === 'propose_agreement')
    return Promise.resolve(check('签约或约定', String(args.to_person ?? args.to_account)));
  if (request.name === 'transfer_pay') {
    if (Number(args.amount_yuan) < 100)
      return Promise.resolve({
        version: HIGH_RISK_ACTION_CHECK_VERSION,
        skipped: 'below-large-threshold',
        threshold: { cents: 10_000, source: 'occupation-base-wage' },
        counterparties: [],
      });
    return Promise.resolve(check('大额付款转账', String(args.to_person ?? args.to_account)));
  }
  return Promise.resolve({ version: HIGH_RISK_ACTION_CHECK_VERSION, counterparties: [] });
};

const propose = (id: string, to: string): ChatToolCall => ({
  id,
  name: 'propose_agreement',
  arguments: JSON.stringify({
    to_person: to,
    template: 'promise',
    text: '合伙开店',
    amount_yuan: 10,
  }),
});
const give = (id: string, to: string, amount: number): ChatToolCall => ({
  id,
  name: 'transfer_pay',
  arguments: JSON.stringify({ to_account: to, amount_yuan: amount }),
});

type Run = {
  readonly outcome: WakeOutcome;
  readonly executed: OpenToolRequest[];
  readonly sent: ChatMessage[][];
  readonly messages: ChatMessage[];
};

async function wake(
  replies: readonly (readonly ChatToolCall[])[],
  options: {
    readonly messages?: ChatMessage[];
    readonly load?: (request: OpenToolRequest) => Promise<HighRiskActionCheck>;
    readonly invoke?: ResidentAgentInvoke;
    readonly fit?: (messages: ChatMessage[]) => readonly ChatMessage[];
    readonly gate?: boolean;
  } = {},
): Promise<Run> {
  const executed: OpenToolRequest[] = [];
  const sent: ChatMessage[][] = [];
  let turn = 0;
  const client: ChatCompletionClient = {
    url: 'https://llm.example.test/v1/chat/completions',
    complete: (request) => {
      sent.push([...request.messages]);
      const calls = replies[turn++];
      return Promise.resolve({
        model: 'm',
        message:
          calls === undefined
            ? { role: 'assistant', content: '交接：先这样。' }
            : { role: 'assistant', content: null, toolCalls: [...calls] },
        finishReason: calls === undefined ? 'stop' : 'tool_calls',
        usage: { promptTokens: 10, completionTokens: 2, cachedPromptTokens: 0 },
        attempts: 1,
      });
    },
  };
  const invoke: ResidentAgentInvoke =
    options.invoke ??
    ((request) => {
      executed.push(request);
      return Promise.resolve({
        ok: true,
        data: { done: request.name },
        revision: 1,
        simulationTime: 1,
      });
    });
  const messages = options.messages ?? [{ role: 'user', content: '【眼前的人和事】王五在店里。' }];
  const outcome = await runResidentAgentWake(
    {
      client,
      model: 'm',
      connection: { request: () => Promise.reject(new Error('no town')) },
      actorId: 'r-a',
      invoke:
        options.invoke === undefined ? invoke : (r, c) => (executed.push(r), options.invoke!(r, c)),
      signal: new AbortController().signal,
      softDeadlinePassed: undefined,
      now: () => 0,
      maxSteps: 12,
      limits: () => ({ compactTokens: 1_000_000, hardLimitTokens: 1_000_000 }),
      ...(options.fit === undefined ? {} : { fit: options.fit }),
      ...(options.gate === false ? {} : { highRiskCheck: options.load ?? stubCheck }),
    },
    messages,
  );
  return { outcome, executed, sent, messages };
}

const toolAnswer = (run: Run, callId: string): string => {
  const answer = run.messages.find((m) => m.role === 'tool' && m.toolCallId === callId);
  return typeof answer?.content === 'string' ? answer.content : '';
};
const textOf = (content: string): string => {
  try {
    return (JSON.parse(content) as { text?: string }).text ?? content;
  } catch {
    return content;
  }
};

describe('pre-commit necessary facts: once per wake and person, only when this request missed them', () => {
  test('a gap holds the call with 没有执行 and the facts; the resident asking again runs it with no other step', async () => {
    const run = await wake([[propose('c1', B)], [propose('c2', B)]]);
    const first = textOf(toolAnswer(run, 'c1'));
    expect(first.startsWith('Error [necessary-facts]:')).toBe(true);
    expect(first).toContain('王五上次迟交两天，后来已补齐。');
    expect(run.executed.map((r) => r.name)).toEqual(['propose_agreement']);
    expect(toolAnswer(run, 'c2')).toContain('done=');
    // The held call never reached the town: no command counted for it.
    expect(run.outcome.commands).toBe(1);
    expect(run.outcome.necessaryChecks).toMatchObject({ supplements: 1, sameBatch: 0 });
  });

  test('a small ordinary payment is never held', async () => {
    const run = await wake([[give('c1', B, 5)]]);
    expect(run.executed.map((r) => r.name)).toEqual(['transfer_pay']);
    expect(toolAnswer(run, 'c1')).toContain('done=');
    expect(run.outcome.necessaryChecks).toMatchObject({ supplements: 0, checks: 1 });
  });

  test('a request that already rendered the facts in full runs at once; a cut copy of that message does not count', async () => {
    const brief: ChatMessage = {
      role: 'user',
      content: '【此刻有关的事实】王五上次迟交两天，后来已补齐。',
    };
    attachNecessaryDeliveryMarks(brief, {
      version: NECESSARY_DELIVERY_MARKS_VERSION,
      marks: [{ counterpartyId: B, decisionTypes: ['签约或约定'] }],
    });
    const direct = await wake([[propose('c1', B)]], { messages: [brief] });
    expect(direct.executed).toHaveLength(1);
    // The call, the words written beside none, and the word that nobody hears them.
    expect(direct.sent).toHaveLength(3);
    expect(direct.outcome.necessaryChecks).toMatchObject({ supplements: 0 });

    // 普通醒来 rendered in full covers every guarded decision about that person.
    const wide: ChatMessage = { role: 'user', content: '【此刻有关的事实】……' };
    attachNecessaryDeliveryMarks(wide, {
      version: NECESSARY_DELIVERY_MARKS_VERSION,
      marks: [{ counterpartyId: B, decisionTypes: ['普通醒来'] }],
    });
    expect((await wake([[give('c1', B, 500)]], { messages: [wide] })).executed).toHaveLength(1);

    // A contract mark does not cover a large payment's further facts.
    const narrow = await wake([[give('c1', B, 500)]], { messages: [brief] });
    expect(narrow.executed).toHaveLength(0);

    // The same message shortened for the request (a budget cut) carries no marks.
    const cut = await wake([[propose('c1', B)]], {
      messages: [brief],
      fit: (messages) =>
        messages.map((m) => (m === brief ? { ...m, content: '【此刻有关的事实】王五…' } : m)),
    });
    expect(cut.executed).toHaveLength(0);
    expect(textOf(toolAnswer(cut, 'c1'))).toContain('没有执行。');
  });

  test('one batch: the same person is supplied once, merged, and the second call does not slip through', async () => {
    const run = await wake([
      [propose('c1', B), give('c2', B, 500), give('c3', C, 500), give('c4', B, 500)],
      [propose('c5', B), give('c6', B, 500)],
    ]);
    const receipt = textOf(toolAnswer(run, 'c1'));
    expect(receipt.startsWith('Error [necessary-facts]:')).toBe(true);
    // The payment's further line joins the one receipt, without repeating the shared line.
    expect(receipt).toContain('王五还欠你 300 元，后天到期。');
    expect(receipt.split('王五上次迟交两天').length).toBe(2);
    expect(textOf(toolAnswer(run, 'c2'))).toContain('本批未执行，见同批回执。');
    expect(textOf(toolAnswer(run, 'c4'))).toContain('本批未执行，见同批回执。');
    // Another person with no facts to supply runs in the same batch.
    expect(toolAnswer(run, 'c3')).toContain('done=');
    // The next output runs both for 王五, the payment included: no second supply this wake.
    expect(
      run.executed.map((r) => [r.name, r.arguments.to_person ?? r.arguments.to_account]),
    ).toEqual([
      ['transfer_pay', C],
      ['propose_agreement', B],
      ['transfer_pay', B],
    ]);
    expect(run.outcome.necessaryChecks).toMatchObject({ supplements: 1, sameBatch: 2 });
    // A held call is not a failure of the town: the loop guardrail did not count it.
    expect(run.outcome.end).toBe('reply');
  });

  test('a different counterparty is supplied separately; the one already supplied runs', async () => {
    const run = await wake([[propose('c1', B)], [propose('c2', C), propose('c3', B)]]);
    expect(textOf(toolAnswer(run, 'c2'))).toContain('赵六的租约下月到期。');
    expect(textOf(toolAnswer(run, 'c2'))).not.toContain('王五');
    expect(run.executed.map((r) => r.arguments.to_person)).toEqual([B]);
  });

  test('a new wake starts empty: an old receipt still in the conversation supplies nothing', async () => {
    const first = await wake([[propose('c1', B)]]);
    expect(first.executed).toHaveLength(0);
    const continued = [
      ...first.messages,
      { role: 'user', content: '【眼前的人和事】又见到王五。' } as ChatMessage,
    ];
    const second = await wake([[propose('c2', B)]], { messages: continued });
    expect(second.executed).toHaveLength(0);
    expect(textOf(toolAnswer(second, 'c2'))).toContain('王五上次迟交两天');
  });

  test('after compaction the new brief decides: rendered facts run at once, missing ones are supplied again', async () => {
    const first = await wake([[propose('c1', B)]]);
    expect(first.executed).toHaveLength(0);
    const folded: ChatMessage = { role: 'user', content: '【之前】和王五谈过合伙，还没定。' };
    const rendered: ChatMessage = {
      role: 'user',
      content: '【此刻有关的事实】王五上次迟交两天，后来已补齐。',
    };
    attachNecessaryDeliveryMarks(rendered, {
      version: NECESSARY_DELIVERY_MARKS_VERSION,
      marks: [{ counterpartyId: B, decisionTypes: ['签约或约定'] }],
    });
    expect(
      (await wake([[propose('c2', B)]], { messages: [folded, rendered] })).executed,
    ).toHaveLength(1);
    const bare: ChatMessage = { role: 'user', content: '【眼前的人和事】王五来了。' };
    expect((await wake([[propose('c3', B)]], { messages: [folded, bare] })).executed).toHaveLength(
      0,
    );
  });

  test('an authority refusal runs by itself and the town answers it; no facts are shown', async () => {
    const run = await wake([[give('c1', B, 500)]], {
      load: () =>
        Promise.resolve({
          version: HIGH_RISK_ACTION_CHECK_VERSION,
          skipped: 'authority-refused',
          counterparties: [],
        }),
      invoke: () =>
        Promise.resolve({
          ok: false,
          error: 'not-authorized-for-enterprise',
          revision: 1,
          simulationTime: 1,
        }),
    });
    expect(run.executed).toHaveLength(1);
    const answer = toolAnswer(run, 'c1');
    expect(answer).toContain('not-authorized-for-enterprise');
    expect(answer).not.toContain('没有执行');
    expect(answer).not.toContain('王五上次');
  });

  test('a failed check never blocks; a large payment with no configured threshold is recorded and runs', async () => {
    const failed = await wake([[propose('c1', B)]], {
      load: () => Promise.reject(new Error('down')),
    });
    expect(failed.executed).toHaveLength(1);
    expect(failed.outcome.necessaryChecks).toMatchObject({ failures: 1 });
    const gap = await wake([[give('c1', B, 500)]], {
      load: () =>
        Promise.resolve({
          version: HIGH_RISK_ACTION_CHECK_VERSION,
          skipped: 'large-threshold-config-gap',
          counterparties: [],
        }),
    });
    expect(gap.executed).toHaveLength(1);
    expect(gap.outcome.necessaryChecks).toMatchObject({ configGaps: 1 });
  });

  test('without the switch nothing is checked and the outcome has no check record', async () => {
    const run = await wake([[propose('c1', B)]], { gate: false });
    expect(run.executed).toHaveLength(1);
    expect(run.outcome.necessaryChecks).toBeUndefined();
  });
});
