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
              { id: 'c1', name: 'do', arguments: '{"handle":"h123abc"}' },
              { id: 'c2', name: 'do', arguments: '{"handle":"h123abc"}' },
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
