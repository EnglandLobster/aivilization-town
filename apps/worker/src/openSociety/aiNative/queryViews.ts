/**
 * `query_table`: which table a topic is, and what reading it marks as read.
 */
import type { ToolInput } from './executors/shared';
import { aiOk, type AiToolResult } from './selfHeal';
import { queryAgreements } from './views/agreements';
import { queryCertificates } from './views/certificates';
import { queryBusiness } from './views/business';
import { queryCalendar, queryGov } from './views/gov';
import { queryJobs } from './views/jobs';
import { queryMarket } from './views/market';
import { queryBank, queryLedger } from './views/money';
import { queryOnline } from './views/orders';
import { queryPeople, queryPlaces } from './views/people';
import { queryProperty, queryUtilities } from './views/property';
import type { AiQueryArgs, AiQueryInput } from './views/shared';
import { queryBoard, queryMessages } from './views/words';

/** Reads one table whole; showing the messages table marks what it shows as read. */
export function runQueryTable(input: ToolInput<'query_table'>): AiToolResult {
  const args: AiQueryArgs = { side: 'all', scope: 'all', ...input.args };
  const data = queryTopic(input, args);
  if (args.topic === 'messages') markShownMessagesRead(input, data);
  return aiOk(data);
}

function markShownMessagesRead(input: ToolInput<'query_table'>, data: unknown): void {
  const unread = new Set(input.state.residents[input.actorId]?.unreadMessageIds ?? []);
  const shown = (data as ReturnType<typeof queryMessages>).direct;
  const messageIds = shown
    .filter((message) => message.to === input.actorId && unread.has(message.id))
    .map((message) => message.id);
  if (messageIds.length > 0)
    input.hooks.onMarkMessagesRead({
      actorId: input.actorId,
      messageIds,
      requestId: input.requestId,
    });
}

function queryTopic(input: AiQueryInput, args: AiQueryArgs): unknown {
  switch (args.topic) {
    case 'market':
      return queryMarket(input, args);
    case 'jobs':
      return queryJobs(input, args);
    case 'business':
      return queryBusiness(input, args);
    case 'property':
      return queryProperty(input, args);
    case 'gov':
      return queryGov(input, args);
    case 'bank':
      return queryBank(input, args);
    case 'agreements':
      return queryAgreements(input, args);
    case 'certificates':
      return queryCertificates(input, args);
    case 'messages':
      return queryMessages(input, args);
    case 'board':
      return queryBoard(input, args);
    case 'people':
      return queryPeople(input, args);
    case 'places':
      return queryPlaces(input, args);
    case 'utilities':
      return queryUtilities(input, args);
    case 'online':
      return queryOnline(input, args);
    case 'calendar':
      return queryCalendar(input);
    case 'ledger':
      return queryLedger(input, args);
  }
}
