import type { ChatCompletionRequest } from '@aivilization/llm';

/**
 * A one-shot background memory request: the shared prefix followed by one user message that asks
 * for consolidation or a legacy fold. It is recognized by its shape and request text, not by a
 * removed `tool_choice: "none"`; old callers/tests that still carry that field are accepted too.
 */
export function isBackgroundMemoryRequest(
  request: Pick<ChatCompletionRequest, 'messages'> & { readonly toolChoice?: string },
): boolean {
  if (request.messages.length !== 2) return false;
  if (!request.messages.every((message) => message.role === 'system' || message.role === 'user'))
    return false;
  const user = request.messages.find((message) => message.role === 'user');
  const text = user !== undefined && user.role === 'user' ? user.content : '';
  return request.toolChoice === 'none' || /^(?:整理记忆|睡眠整理)/u.test(text);
}
