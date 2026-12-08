import { OPEN_SOCIETY_TOOLS, residentCapabilityRoute } from '@aivilization/worker';
import type { OpenToolDefinition, OpenToolProperty } from '@aivilization/agent-runtime';

export {
  RESIDENT_CLI_VERSION,
  RESIDENT_SKILL_VERSION,
  RESIDENT_SKILL_VERSION_BALANCE_OF_PAYMENTS,
} from '@aivilization/worker';

import { capabilityFlagName } from '@aivilization/worker';
export const flagName = capabilityFlagName;
export type ResidentCliCommand = {
  readonly route: string;
  readonly definition: OpenToolDefinition;
};
export const RESIDENT_COMMANDS: readonly ResidentCliCommand[] = OPEN_SOCIETY_TOOLS.map(
  (definition) => {
    const route = residentCapabilityRoute(definition.name);
    return { route, definition };
  },
);
export function cliRoute(capability: string): string {
  const command = RESIDENT_COMMANDS.find((item) => item.definition.name === capability);
  if (command === undefined) throw new Error(`unknown-cli-capability:${capability}`);
  return `town ${command.route}`;
}
export const CLI_GROUPS = [
  ...new Set(RESIDENT_COMMANDS.map((command) => command.route.split(' ')[0]!)),
];

export function commandHelp(command: ResidentCliCommand): string {
  const { definition } = command;
  return [
    `town ${command.route} [flags]`,
    definition.description,
    ...Object.entries(definition.inputSchema.properties).map(([name, property]) =>
      `--${flagName(name)} <${property.enum?.join('|') ?? property.type}> ${definition.inputSchema.required.includes(name) ? (property.type === 'array' && (property.minItems ?? 0) === 0 ? '(optional flag; omitted means [])' : '(required)') : '(optional)'}${property.type === 'array' ? ' repeat flag per item; an empty quoted string is one item, not an empty list' : ''}${property.minItems === undefined ? '' : ` minItems=${property.minItems}`}${property.maxItems === undefined ? '' : ` maxItems=${property.maxItems}`}${property.minimum === undefined ? '' : ` min=${property.minimum}`}${property.maximum === undefined ? '' : ` max=${property.maximum}`}${property.maxLength === undefined ? '' : ` maxLength=${property.maxLength}`} ${property.description ?? ''}`.trimEnd(),
    ),
    '--request-id <id> Optional idempotency key. Reuse only for an identical retry.',
    ...(definition.inputSchema.properties.content === undefined
      ? []
      : ['--content-stdin Read original content from stdin instead of --content (terminal use).']),
    'Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.',
  ].join('\n');
}
function placeholder(property: OpenToolProperty | { readonly type: 'string' }): string {
  if ('enum' in property && property.enum !== undefined) return property.enum.join('|');
  if (property.type === 'boolean') return 'true|false';
  if (property.type === 'object') return "'<json>'";
  if (property.type === 'integer') return '<int>';
  if (property.type === 'number') return '<number>';
  return '<text>';
}
/** One usage line from the catalog schema: required flags first, then [optional]; `...` repeats. */
export function commandUsage(route: string): string {
  const command = RESIDENT_COMMANDS.find((item) => item.route === route);
  if (command === undefined) throw new Error(`unknown-command:${route}`);
  const { properties, required } = command.definition.inputSchema;
  const flags = Object.entries(properties).map(([name, property]) => {
    const value =
      property.type === 'array'
        ? `${placeholder(property.items !== undefined && 'anyOf' in property.items ? { type: 'string' } : (property.items ?? { type: 'string' }))}...`
        : placeholder(property);
    // A required array without minItems may be omitted (it means []), as `--help` says.
    const optional =
      !required.includes(name) || (property.type === 'array' && (property.minItems ?? 0) === 0);
    return { text: `--${flagName(name)} ${value}`, optional };
  });
  return [
    `town ${route}`,
    ...flags.filter((flag) => !flag.optional).map((flag) => flag.text),
    ...flags.filter((flag) => flag.optional).map((flag) => `[${flag.text}]`),
  ].join(' ');
}
