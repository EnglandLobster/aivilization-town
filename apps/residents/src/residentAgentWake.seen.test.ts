/** Delivered menu lines: only complete lines actually sent to the model may consent to prices. */
import { expect, test } from 'vitest';
import type { ChatCompletionClient, ChatMessage } from '@aivilization/llm';
import { deliveredMenuLines, runResidentAgentWake } from './residentAgentWake';
import type { ResidentAgentInvoke } from './residentAgentTools';

const line = '[h123abc] 买 水，每份 3 元（林德福，架上 60）';
const siblingLine = '[h789xyz] 买 面包，每份 5 元（林德福，架上 4）';

test('deliveredMenuLines ignores truncated lines and complete strings before a cut', () => {
  const messages: ChatMessage[] = [
    { role: 'user', content: `【此处可做】\n${line}\n` },
    {
      role: 'tool',
      toolCallId: 'c1',
      content: `{"ok":true,"data":{"menuNow":["${siblingLine}","[hcutcut] 被截`,
    },
  ];
  const lines = deliveredMenuLines(messages);
  expect([...lines]).toEqual([line, siblingLine]);
  expect(lines.has('[hcutcut] 被截')).toBe(false);
});

test('sibling calls in one assistant reply share the same seen set; a new result waits for the next reply', async () => {
  const seen: (readonly string[] | undefined)[] = [];
  let turn = 0;
  const client: ChatCompletionClient = {
    url: 'https://llm.example.test/v1/chat/completions',
    complete: () => {
      turn++;
      if (turn === 1)
        return Promise.resolve({
          model: 'm',
          message: {
            role: 'assistant',
            content: null,
            toolCalls: [
              { id: 'c1', name: 'do', arguments: '{"handle":"h123abc","quantity":"1"}' },
              { id: 'c2', name: 'do', arguments: '{"handle":"h123abc","quantity":"2"}' },
            ],
          },
          finishReason: 'tool_calls',
          usage: { promptTokens: 10, completionTokens: 2, cachedPromptTokens: 0 },
          attempts: 1,
        });
      return Promise.resolve({
        model: 'm',
        message: { role: 'assistant', content: '交接：等下一轮。' },
        finishReason: 'stop',
        usage: { promptTokens: 10, completionTokens: 2, cachedPromptTokens: 0 },
        attempts: 1,
      });
    },
  };
  const invoke: ResidentAgentInvoke = (request) => {
    seen.push(request.seenLines);
    return Promise.resolve({
      ok: true,
      data: { menuNow: [siblingLine] },
      revision: 1,
      simulationTime: 1,
    });
  };
  const messages: ChatMessage[] = [{ role: 'user', content: `【此处可做】\n${line}\n` }];
  await runResidentAgentWake(
    {
      client,
      model: 'm',
      connection: { endpoint: 'http://127.0.0.1:1', token: 't' },
      actorId: 'r1',
      invoke,
      signal: new AbortController().signal,
      softDeadlinePassed: undefined,
      now: () => 0,
      maxSteps: 12,
      compactTokens: 1_000_000,
      hardLimitTokens: 1_000_000,
      toolSet: 'gen2',
    },
    messages,
  );
  expect(seen).toHaveLength(2);
  expect(seen[0]).toEqual([line]);
  expect(seen[1]).toEqual(seen[0]);
  expect(seen[0]).not.toContain(siblingLine);
});

test('same-wake duplicate give is answered from the first success; a different recipient still runs', async () => {
  const invoked: { readonly name: string; readonly targetId?: unknown }[] = [];
  let turn = 0;
  const client: ChatCompletionClient = {
    url: 'https://llm.example.test/v1/chat/completions',
    complete: () => {
      turn++;
      if (turn === 1)
        return Promise.resolve({
          model: 'm',
          message: {
            role: 'assistant',
            content: null,
            toolCalls: [
              { id: 'g1', name: 'give', arguments: '{"to":"r2","amount":"50 元","note":"还钱"}' },
              {
                id: 'g2',
                name: 'give',
                arguments: '{"to":"r2","amount":"50元","note":"换个备注再付一次"}',
              },
              { id: 'g3', name: 'give', arguments: '{"to":"r3","amount":"50 元","note":"给别人"}' },
            ],
          },
          finishReason: 'tool_calls',
          usage: { promptTokens: 10, completionTokens: 2, cachedPromptTokens: 0 },
          attempts: 1,
        });
      return Promise.resolve({
        model: 'm',
        message: { role: 'assistant', content: '交接：付完了。' },
        finishReason: 'stop',
        usage: { promptTokens: 10, completionTokens: 2, cachedPromptTokens: 0 },
        attempts: 1,
      });
    },
  };
  const invoke: ResidentAgentInvoke = (request) => {
    invoked.push({ name: request.name, targetId: request.arguments.targetId });
    return Promise.resolve({
      ok: true,
      data: { transferred: true, amount: 5000, to: request.arguments.targetId },
      revision: 1,
      simulationTime: 1,
    });
  };
  const messages: ChatMessage[] = [{ role: 'user', content: 'wake' }];
  const result = await runResidentAgentWake(
    {
      client,
      model: 'm',
      connection: { endpoint: 'http://127.0.0.1:1', token: 't' },
      actorId: 'r1',
      invoke,
      signal: new AbortController().signal,
      softDeadlinePassed: undefined,
      now: () => 0,
      maxSteps: 12,
      compactTokens: 1_000_000,
      hardLimitTokens: 1_000_000,
      toolSet: 'gen2',
    },
    messages,
  );
  expect(invoked.map((call) => call.targetId)).toEqual(['r2', 'r3']);
  expect(result.commands).toBe(2);
  const answers = new Map(
    messages
      .filter((message) => message.role === 'tool')
      .map((message) => [message.toolCallId, JSON.parse(message.content ?? '{}')]),
  );
  const first = answers.get('g1') as Record<string, unknown>;
  const second = answers.get('g2') as Record<string, unknown>;
  const third = answers.get('g3') as Record<string, unknown>;
  expect(first.ok).toBe(true);
  expect(second.ok).toBe(true);
  expect(second.duplicate).toBe(true);
  expect(String(second.note)).toContain('刚才已经办过');
  expect(second.data).toEqual(first.data);
  expect(third.duplicate).toBeUndefined();
});

test('same-wake duplicate do is not re-run; the same handle for another recipient runs', async () => {
  const invoked: { readonly name: string; readonly args: Record<string, unknown> }[] = [];
  let turn = 0;
  const client: ChatCompletionClient = {
    url: 'https://llm.example.test/v1/chat/completions',
    complete: () => {
      turn++;
      if (turn === 1)
        return Promise.resolve({
          model: 'm',
          message: {
            role: 'assistant',
            content: null,
            toolCalls: [
              {
                id: 'd1',
                name: 'do',
                arguments: '{"handle":"h123abc","quantity":"1","to":"r2"}',
              },
              {
                id: 'd2',
                name: 'do',
                arguments: '{"handle":"h123abc","quantity":1,"to":"r2","app":"市集"}',
              },
              {
                id: 'd3',
                name: 'do',
                arguments: '{"handle":"h123abc","quantity":"1","to":"r3"}',
              },
            ],
          },
          finishReason: 'tool_calls',
          usage: { promptTokens: 10, completionTokens: 2, cachedPromptTokens: 0 },
          attempts: 1,
        });
      return Promise.resolve({
        model: 'm',
        message: { role: 'assistant', content: '交接：办完了。' },
        finishReason: 'stop',
        usage: { promptTokens: 10, completionTokens: 2, cachedPromptTokens: 0 },
        attempts: 1,
      });
    },
  };
  const invoke: ResidentAgentInvoke = (request) => {
    invoked.push({ name: request.name, args: request.arguments });
    return Promise.resolve({
      ok: true,
      data: { receipt: { commodity: '水', quantity: 1, total: '3 元' } },
      revision: 1,
      simulationTime: 1,
    });
  };
  const messages: ChatMessage[] = [{ role: 'user', content: 'wake' }];
  const result = await runResidentAgentWake(
    {
      client,
      model: 'm',
      connection: { endpoint: 'http://127.0.0.1:1', token: 't' },
      actorId: 'r1',
      invoke,
      signal: new AbortController().signal,
      softDeadlinePassed: undefined,
      now: () => 0,
      maxSteps: 12,
      compactTokens: 1_000_000,
      hardLimitTokens: 1_000_000,
      toolSet: 'gen2',
    },
    messages,
  );
  expect(invoked).toHaveLength(2);
  expect(result.commands).toBe(2);
  const answers = new Map(
    messages
      .filter((message) => message.role === 'tool')
      .map((message) => [message.toolCallId, JSON.parse(message.content ?? '{}')]),
  );
  const first = answers.get('d1') as Record<string, unknown>;
  const duplicate = answers.get('d2') as Record<string, unknown>;
  const other = answers.get('d3') as Record<string, unknown>;
  expect(duplicate.duplicate).toBe(true);
  expect(String(duplicate.note)).toContain('刚才已经办过');
  expect(duplicate.data).toEqual(first.data);
  expect(other.duplicate).toBeUndefined();
});
