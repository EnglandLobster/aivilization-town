import { capabilityFunctionName } from '@aivilization/worker';
import { cliRoute } from './cliCatalog';
import { functionFormText, type CommandForm } from './commandForms';

/**
 * Keys whose string values the worker writes to point at a command: `readWith`, `expandedBy`, a
 * refusal's `error`. Only these are ever rewritten.
 */
const NAVIGATION_KEY = /^(?:.*With|expandedBy|more|help|hint|error)$/u;
/** Containers of what residents wrote; nothing below them is navigation. */
const ORIGINAL = new Set([
  'content',
  'text',
  'terms',
  'statement',
  'values',
  'fields',
  'definition',
  'configuration',
  'arguments',
  'preview',
  'title',
  'body',
  'summary',
  'excerpt',
]);

/**
 * Worker navigation strings in a value as the native agent reads them (`city_observe
 * {"view":"labor"}` for `town city observe --view labor`). A string with a command that cannot be
 * converted exactly stays as written.
 */
export function functionFormNavigation<T>(value: T, keys: RegExp = NAVIGATION_KEY): T {
  const walk = (item: unknown, key: string | undefined): unknown => {
    if (typeof item === 'string')
      return key !== undefined && keys.test(key) ? (functionFormText(item) ?? item) : item;
    if (Array.isArray(item)) return item.map((entry) => walk(entry, key));
    if (item === null || typeof item !== 'object') return item;
    return Object.fromEntries(
      Object.entries(item).map(([name, entry]) => [
        name,
        ORIGINAL.has(name) ? entry : walk(entry, name),
      ]),
    );
  };
  return walk(value, undefined) as T;
}

/** Adapt only server-owned navigation metadata. Never traverse or rewrite original content. */
export function residentCliResult(
  capability: string,
  result: Record<string, unknown>,
  form: CommandForm = 'command-line',
): Record<string, unknown> {
  const adapted = adaptItems(capability, result, form);
  return form === 'function' ? functionFormNavigation(adapted) : adapted;
}

function adaptItems(
  capability: string,
  result: Record<string, unknown>,
  form: CommandForm,
): Record<string, unknown> {
  if (
    !['files.index', 'files.list', 'files.search', 'messages.list', 'memory.search'].includes(
      capability,
    )
  )
    return result;
  const data = result.data;
  if (data === null || typeof data !== 'object' || !('items' in data) || !Array.isArray(data.items))
    return result;
  return {
    ...result,
    data: {
      ...data,
      items: data.items.map((item: unknown) => {
        if (item === null || typeof item !== 'object' || Array.isArray(item)) return item;
        const entry = item as Record<string, unknown>;
        if (
          capability === 'files.index' &&
          typeof entry.spaceId === 'string' &&
          typeof entry.path === 'string'
        ) {
          return {
            ...entry,
            read:
              form === 'function'
                ? {
                    tool: capabilityFunctionName('files.read'),
                    arguments: { spaceId: entry.spaceId, path: entry.path },
                  }
                : {
                    command: 'town',
                    argv: ['files', 'read', '--space-id', entry.spaceId, '--path', entry.path],
                  },
          };
        }
        return typeof entry.expandedBy === 'string'
          ? {
              ...entry,
              expandedBy:
                form === 'function'
                  ? capabilityFunctionName(entry.expandedBy)
                  : cliRoute(entry.expandedBy),
            }
          : entry;
      }),
    },
  };
}
