import { expect, test } from 'vitest';
import { isBackgroundMemoryRequest } from './backgroundRequest';

test('background memory request detection accepts old and new request shapes without matching a normal wake', () => {
  expect(
    isBackgroundMemoryRequest({
      toolChoice: 'none',
      messages: [
        { role: 'system', content: 'SYSTEM' },
        { role: 'user', content: '任意旧整理请求' },
      ],
    }),
  ).toBe(true);
  expect(
    isBackgroundMemoryRequest({
      messages: [
        { role: 'system', content: 'SYSTEM' },
        {
          role: 'user',
          content: '整理记忆：把经历并进记忆。这一步只用文字回答，不要调用任何工具。',
        },
      ],
    }),
  ).toBe(true);
  expect(
    isBackgroundMemoryRequest({
      messages: [
        { role: 'system', content: 'SYSTEM' },
        { role: 'user', content: '睡眠整理：整理进四块记忆。' },
      ],
    }),
  ).toBe(true);
  expect(
    isBackgroundMemoryRequest({
      messages: [
        { role: 'system', content: 'SYSTEM' },
        { role: 'user', content: 'YOUR IDENTITY\n市民1' },
      ],
    }),
  ).toBe(false);
});
