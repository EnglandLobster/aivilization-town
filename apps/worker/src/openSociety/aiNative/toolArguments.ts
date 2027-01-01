/**
 * Reads the arguments of one resident tool call against its schema.
 *
 * Serialization slips a model cannot see are absorbed: a number or boolean written as text, an
 * array written as JSON text, an optional argument given as empty or null. Everything else that
 * does not fit is refused by name with the accepted form, so a call either runs as written or says
 * exactly why not. No argument is ever ignored.
 */
import { aiErr, yuanToCents, type AiToolErr } from './selfHeal';
import {
  ARGUMENT_TIES,
  TOOL_ACTIONS,
  TOWN_TOOLS_BY_NAME,
  type ActionArguments,
  type ResidentToolDefinition,
  type ToolObjectSchema,
  type ToolPropertySchema,
  type TownToolName,
} from './toolContract';

export type ParsedToolArguments =
  | { readonly ok: true; readonly args: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly err: AiToolErr };

class ArgumentError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly next: string,
  ) {
    super(message);
  }
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isBlank = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  (typeof value === 'string' && ['', 'null', 'undefined'].includes(value.trim()));

const fromJsonText = (value: unknown): unknown => {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
};

type Bounds = { readonly minimum?: number; readonly maximum?: number };

/** Text is as long as this unless its schema allows more: a name, an ID, a time. */
const LONGEST_TEXT = 120;

/** A number is above 0 unless its schema gives a minimum. */
const withinRange = (value: number, { minimum, maximum }: Bounds): boolean =>
  (minimum === undefined ? value > 0 : value >= minimum) &&
  (maximum === undefined || value <= maximum);

function range({ minimum, maximum }: Bounds): string {
  const from = minimum === undefined ? '大于 0' : `不小于 ${minimum}`;
  return maximum === undefined ? from : `${from}，不大于 ${maximum}`;
}

function readValue(value: unknown, schema: ToolPropertySchema, path: string): unknown {
  switch (schema.type) {
    case 'string': {
      if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean')
        throw new ArgumentError(
          'invalid-argument',
          `参数 ${path} 必须是文字。`,
          `请重传 ${path}。`,
        );
      const text = String(value).trim();
      if (schema.enum !== undefined && !schema.enum.includes(text))
        throw new ArgumentError(
          'invalid-argument',
          `参数 ${path} 不能是「${text}」。`,
          `${path} 可用值：${schema.enum.join(' | ')}。`,
        );
      const longest = schema.maxLength ?? LONGEST_TEXT;
      if ([...text].length > longest)
        throw new ArgumentError(
          'invalid-argument',
          `参数 ${path} 太长（${[...text].length} 字，最多 ${longest} 字）。`,
          `请把 ${path} 缩短后重试。`,
        );
      return text;
    }
    case 'number':
    case 'integer': {
      const text =
        typeof value === 'string' ? value.trim().replace(/^[¥￥]|[,，]|元$/gu, '') : value;
      const parsed = typeof text === 'string' && text !== '' ? Number(text) : text;
      if (typeof parsed !== 'number' || !Number.isFinite(parsed))
        throw new ArgumentError(
          'invalid-argument',
          `参数 ${path} 必须是数字，收到「${String(value)}」。`,
          `例如 ${path}=${schema.minimum ?? 1}。`,
        );
      if (schema.type === 'integer' && !Number.isInteger(parsed))
        throw new ArgumentError(
          'invalid-argument',
          `参数 ${path} 必须是整数，收到 ${parsed}。`,
          `请改成整数后重试。`,
        );
      if (!withinRange(parsed, schema))
        throw new ArgumentError(
          'invalid-argument',
          `参数 ${path}=${parsed} 超出范围（${range(schema)}）。`,
          `请把 ${path} 改到范围内后重试。`,
        );
      // Money is whole cents everywhere in the town.
      if (path.endsWith('_yuan') && yuanToCents(parsed, { allowZero: true }) === undefined)
        throw new ArgumentError(
          'invalid-argument',
          `金额 ${path}=${parsed} 最多精确到分（两位小数）。`,
          `例如 ${path}=${Math.max(0.01, Math.round(parsed * 100) / 100)}。`,
        );
      return parsed;
    }
    case 'boolean': {
      if (typeof value === 'boolean') return value;
      const text = typeof value === 'string' ? value.trim().toLowerCase() : undefined;
      if (text === 'true') return true;
      if (text === 'false') return false;
      throw new ArgumentError(
        'invalid-argument',
        `参数 ${path} 必须是 true 或 false。`,
        `请重传 ${path}。`,
      );
    }
    case 'array': {
      const list = fromJsonText(value);
      if (!Array.isArray(list))
        throw new ArgumentError(
          'invalid-argument',
          `参数 ${path} 必须是数组。`,
          `例如 ${path}=${arrayExample(schema.items)}。`,
        );
      if (
        (schema.minItems !== undefined && list.length < schema.minItems) ||
        (schema.maxItems !== undefined && list.length > schema.maxItems)
      )
        throw new ArgumentError(
          'invalid-argument',
          `参数 ${path} 应有 ${schema.minItems ?? 0}～${schema.maxItems ?? '∞'} 项，收到 ${list.length} 项。`,
          `请调整 ${path} 后重试。`,
        );
      const items = schema.items;
      return list.map((item, index) =>
        items.type === 'object'
          ? readObject(item, items, `${path}[${index}]`)
          : readValue(item, items, `${path}[${index}]`),
      );
    }
  }
}

const meaningOf = (key: string, schema: ToolObjectSchema): string => {
  const said = schema.properties[key]!.description;
  return said === undefined ? key : `${key}（${said}）`;
};

function arrayExample(items: ToolPropertySchema | ToolObjectSchema): string {
  if (items.type !== 'object') return '["…"]';
  return `[{${items.required.map((key) => `${key}:…`).join(', ')}}]`;
}

function readObject(
  value: unknown,
  schema: ToolObjectSchema,
  path = '',
): Readonly<Record<string, unknown>> {
  const record = fromJsonText(value);
  if (!isRecord(record))
    throw new ArgumentError(
      'invalid-argument',
      path === '' ? '工具参数必须是一个 JSON 对象。' : `参数 ${path} 必须是对象。`,
      `可用字段：${Object.keys(schema.properties).join('、')}。`,
    );
  const at = (key: string) => (path === '' ? key : `${path}.${key}`);
  const out: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(record)) {
    const property = Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined;
    if (property === undefined)
      throw new ArgumentError(
        'unknown-argument',
        `没有参数 ${at(key)}。`,
        `可用参数：${Object.keys(schema.properties).join('、')}。`,
      );
    if (!isBlank(raw)) out[key] = readValue(raw, property, at(key));
  }
  for (const key of schema.required)
    if (out[key] === undefined)
      throw new ArgumentError(
        'missing-argument',
        `缺少参数 ${at(key)}。`,
        `请补上 ${meaningOf(key, schema)}。`,
      );
  return out;
}

/** One line per argument, so a refusal tells the model what to fill in without another lookup. */
const describe = (tool: ResidentToolDefinition, keys: readonly string[]): string =>
  keys.map((key) => meaningOf(key, tool.parameters)).join('；');

function checkAction(
  tool: ResidentToolDefinition,
  args: Readonly<Record<string, unknown>>,
): AiToolErr | undefined {
  const table = TOOL_ACTIONS[tool.name as TownToolName];
  if (table === undefined) return undefined;
  // An enum, or its default: both are words.
  const chosen = (args[table.by] ?? table.default) as string;
  const accepted = (table.actions as Readonly<Record<string, ActionArguments>>)[chosen];
  if (accepted === undefined) return undefined;
  const call = `${tool.name}(${table.by}="${chosen}")`;
  const required = accepted.required ?? [];
  const missing = required.filter((key) => args[key] === undefined);
  if (missing.length > 0)
    return aiErr(
      'missing-argument',
      `${call} 缺少参数：${missing.join('、')}。`,
      `请补上 ${describe(tool, missing)}。`,
    );
  const known = new Set<string>([
    table.by,
    ...tool.parameters.required,
    ...required,
    ...(accepted.optional ?? []),
  ]);
  const unused = Object.keys(args).filter((key) => !known.has(key));
  if (unused.length > 0)
    return aiErr(
      'argument-not-used-here',
      `${call} 用不到参数：${unused.join('、')}；为免误解，没有执行。`,
      `去掉它们后重试。这一动作可用的参数：${[...known].filter((key) => key !== table.by).join('、') || '无'}。`,
    );
  return undefined;
}

/** Whether what is written goes together (`ARGUMENT_TIES`). */
function checkTies(
  tool: ResidentToolDefinition,
  args: Readonly<Record<string, unknown>>,
): AiToolErr | undefined {
  const isGiven = (key: string) => args[key] !== undefined && args[key] !== false;
  for (const { of, needs = [], not = [] } of ARGUMENT_TIES[tool.name as TownToolName] ?? [])
    for (const key of of.filter(isGiven)) {
      const missing = needs.filter((one) => !isGiven(one));
      if (missing.length > 0)
        return aiErr(
          'missing-argument',
          `填了 ${key}，就要有 ${missing.join('、')}；为免误解，没有执行。`,
          `补上 ${describe(tool, missing)}，或者去掉 ${key}。`,
        );
      const against = not.filter(isGiven);
      if (against.length > 0)
        return aiErr(
          'argument-not-used-here',
          `${key} 和 ${against.join('、')} 不能一起填；为免误解，没有执行。`,
          `只留一边：去掉 ${key}，或者去掉 ${against.join('、')}。`,
        );
    }
  return undefined;
}

/** Reads a call of any schema-described tool (the resident side uses it for its own tools). */
export function readToolArguments(
  tool: ResidentToolDefinition,
  raw: Readonly<Record<string, unknown>>,
): ParsedToolArguments {
  try {
    const args = readObject(raw, tool.parameters);
    const err = checkAction(tool, args) ?? checkTies(tool, args);
    return err === undefined ? { ok: true, args } : { ok: false, err };
  } catch (error) {
    if (error instanceof ArgumentError)
      return { ok: false, err: aiErr(error.code, error.message, error.next) };
    throw error;
  }
}

export function readTownToolArguments(
  name: TownToolName,
  raw: Readonly<Record<string, unknown>>,
): ParsedToolArguments {
  return readToolArguments(TOWN_TOOLS_BY_NAME.get(name)!, raw);
}
