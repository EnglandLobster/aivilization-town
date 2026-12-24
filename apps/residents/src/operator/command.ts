import type { OperatorValues } from './options';

/** One command: its name, its help lines, and what it does. */
export type OperatorCommand = {
  readonly name: string;
  /** Its block in `--help`, including the leading two spaces, without a trailing newline. */
  readonly help: readonly string[];
  readonly run: (context: OperatorCommandContext) => void | Promise<void>;
};

export type OperatorCommandContext = {
  /** The parsed flag values; absent values are `undefined`, defaults already applied. */
  readonly values: OperatorValues;
  /** Positional arguments after the command name. */
  readonly positionals: readonly string[];
  /** Absolute path of `--root`, resolved once. */
  readonly root: string;
};

/** What every command prints: one JSON document, two-space indented, one trailing newline. */
export function print(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

/** Integer flag with an explicit inclusive range; the same refusal for every command. */
export function integer(value: string, minimum: number, maximum: number): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum)
    throw new Error(`Expected integer in [${minimum}, ${maximum}]`);
  return parsed;
}
