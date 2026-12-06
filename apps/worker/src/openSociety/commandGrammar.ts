import {
  validateOpenToolArguments,
  withOmittedArrays,
  type OpenToolDefinition,
} from '@aivilization/agent-runtime';

/** Deliberately small command language: argv quoting, never shell evaluation. */
export function parseResidentCommand(command: string): string[] {
  if (command.length > 65_536 || command.includes('\0')) throw new Error('invalid-command-size');
  const argv: string[] = [];
  let word = '';
  let started = false;
  let quote: "'" | '"' | undefined;
  for (let index = 0; index < command.length; index++) {
    const char = command[index]!;
    if (quote === "'") {
      if (char === "'") quote = undefined;
      else word += char;
      continue;
    }
    if (quote === '"') {
      if (char === '"') quote = undefined;
      else if (char === '$' || char === '`')
        throw new Error('shell-expansion-not-supported-use-single-quotes');
      else if (char === '\\') {
        const next = command[++index];
        if (next === undefined) throw new Error('unfinished-escape');
        word += ['"', '\\', '$', '`'].includes(next) ? next : `\\${next}`;
      } else word += char;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      started = true;
    } else if (char === '\\') {
      const next = command[++index];
      if (next === undefined || next === '\n' || next === '\r') throw new Error('invalid-escape');
      word += next;
      started = true;
    } else if (';&|<>$`(){}\n\r'.includes(char)) throw new Error('shell-operators-not-supported');
    else if (/\s/.test(char)) {
      if (started) {
        argv.push(word);
        word = '';
        started = false;
      }
    } else {
      word += char;
      started = true;
    }
  }
  if (quote !== undefined) throw new Error('unclosed-quote');
  if (started) argv.push(word);
  if (argv[0] !== 'town') throw new Error('only-town-cli-is-available');
  return argv.slice(1);
}

/** Spellings residents use for the one good of `--item NAME --quantity N`. */
const ITEM_NAME_FLAGS = new Set([
  '--item',
  '--item-name',
  '--commodity',
  '--commodity-name',
  '--product-name',
]);
const ITEM_NAME_KEYS = ['item', 'itemName', 'commodity', 'commodityName', 'productName', 'name'];
/** `[{"item":"Rice","quantity":3}]` as `{"Rice":3}`; anything else is left as it was given. */
function itemsFromList(list: unknown[]): unknown {
  const items: Record<string, unknown> = {};
  for (const entry of list) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return list;
    const keys = Object.keys(entry);
    const nameKey = keys.find((k) => ITEM_NAME_KEYS.includes(k));
    const e = entry as Record<string, unknown>;
    const itemName = nameKey === undefined ? undefined : e[nameKey];
    if (
      keys.length !== 2 ||
      !keys.includes('quantity') ||
      typeof itemName !== 'string' ||
      Object.hasOwn(items, itemName)
    )
      return list;
    items[itemName] = e.quantity;
  }
  return items;
}

function callItem(value: string, name: string): unknown {
  if (value.length > 16000) throw new Error(`object-too-large:${name}`);
  try {
    return JSON.parse(value);
  } catch {
    throw new Error(`invalid-json:${name}`);
  }
}

/** One typed array item that is a plain JSON object (for example a body leg). */
function objectItem(value: string, name: string): unknown {
  const parsed = callItem(value, name);
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error(`invalid-object:${name}`);
  return parsed;
}

/** CLI flag spelling of a capability argument: camelCase becomes kebab-case. */
export const capabilityFlagName = (name: string) =>
  name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/**
 * Shared flag grammar for `town <group> <op> --flag value ...`, used by the resident CLI and by
 * action-plan steps. `--request-id` and `--content-stdin` are adapter concerns handled by callers.
 * `placeholders` lets a caller keep named literal tokens (e.g. `current`) for numeric flags so they
 * can be resolved later; such arguments are not schema-validated here.
 */
export function parseCapabilityFlags(
  definition: OpenToolDefinition,
  flags: readonly string[],
  options: {
    readonly placeholders?: Readonly<Record<string, readonly string[]>>;
    readonly validate?: boolean;
    readonly preset?: Readonly<Record<string, unknown>>;
  } = {},
): Record<string, unknown> {
  const args: Record<string, unknown> = { ...options.preset };
  const properties = definition.inputSchema.properties;
  // `town stocks read stock-7`: a first word that is not a flag is the command's own `--id`.
  const positionalId =
    flags[0] !== undefined && !flags[0].startsWith('--') && properties.id?.type === 'string';
  // `--item NAME --quantity N` for a command that takes `--items '{"NAME":N}'`.
  const singleItem = properties.items?.type === 'object' && properties.quantity === undefined;
  let item: { name?: string; quantity?: string } | undefined;
  for (let index = positionalId ? 1 : 0; index < flags.length; index++) {
    const flag = flags[index]!;
    if (!flag.startsWith('--')) throw new Error(`expected-flag:${flag}`);
    const value = flags[++index];
    if (value === undefined) throw new Error(`missing-value:${flag}`);
    if (singleItem && (ITEM_NAME_FLAGS.has(flag) || flag === '--quantity')) {
      item ??= {};
      const key = flag === '--quantity' ? 'quantity' : 'name';
      if (item[key] !== undefined) throw new Error(`duplicate-flag:${flag}`);
      item[key] = value;
      continue;
    }
    // `town stocks read --stock-id X`: other commands name this thing `--stock-id`, so the group's
    // own commands accept that spelling for their `--id` too.
    const ownId = `--${definition.name.split('.')[0]!.replace(/s$/, '')}-id`;
    const entry =
      Object.entries(properties).find(([name]) => `--${capabilityFlagName(name)}` === flag) ??
      (flag === ownId && properties.id !== undefined
        ? (['id', properties.id] as const)
        : undefined);
    if (entry === undefined) throw new Error(`unknown-flag:${flag}`);
    const [name, property] = entry;
    if (name === 'content' && options.preset?.content !== undefined)
      throw new Error('duplicate-content');
    if (args[name] !== undefined && property.type !== 'array')
      throw new Error(`duplicate-flag:${flag}`);
    if (options.placeholders?.[name]?.includes(value)) args[name] = value;
    else if (property.type === 'array')
      args[name] = [
        ...((args[name] as unknown[] | undefined) ?? []),
        // A tool-call item may be typed as one JSON object; a typed leg item is one JSON object;
        // anything else is a command line.
        property.items !== undefined &&
        'anyOf' in property.items &&
        value.trimStart().startsWith('{')
          ? callItem(value, name)
          : property.items !== undefined &&
              'type' in property.items &&
              property.items.type === 'object'
            ? objectItem(value, name)
            : value,
      ];
    else if (property.type === 'boolean') {
      if (value !== 'true' && value !== 'false') throw new Error(`invalid-boolean:${flag}`);
      args[name] = value === 'true';
    } else if (property.type === 'number' || property.type === 'integer') {
      if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value))
        throw new Error(`invalid-number:${flag}`);
      args[name] = Number(value);
    } else if (property.type === 'string') args[name] = value;
    else if (property.type === 'object') {
      if (value.length > 16000) throw new Error(`object-too-large:${name}`);
      let parsed: unknown;
      try {
        parsed = JSON.parse(value);
      } catch {
        throw new Error(`invalid-json:${name}`);
      }
      if (name === 'items' && Array.isArray(parsed)) parsed = itemsFromList(parsed);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))
        throw new Error(`invalid-object:${name}`);
      args[name] = parsed;
    } else throw new Error('unsupported-cli-type');
  }
  if (positionalId) {
    if (args.id !== undefined) throw new Error('duplicate-flag:--id');
    args.id = flags[0];
  }
  if (item !== undefined) {
    if (args.items !== undefined) throw new Error('duplicate-flag:--items');
    if (item.name === undefined || item.quantity === undefined)
      throw new Error('item-needs-name-and-quantity');
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(item.quantity))
      throw new Error('invalid-number:--quantity');
    args.items = { [item.name]: Number(item.quantity) };
  }
  const filled = withOmittedArrays(definition, args);
  if (options.validate !== false) {
    const error = validateOpenToolArguments(definition, filled);
    if (error !== undefined) throw new Error(error);
  }
  return filled;
}
