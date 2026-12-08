import type { OperatorValues } from './options';

/**
 * One operator subcommand: a name, its help lines, and its run function.
 *
 * This is the seam that keeps `cli.ts` from becoming a conflict hotspot: adding a subcommand means
 * one new file exporting one `OperatorCommand` and one line in `registry.ts`. Options that are
 * shared by every command (root, mode, driver) stay parsed once in `cli.ts`; an option that only
 * this command owns is validated inside its `run`, so a change to one command cannot change the
 * meaning of another's flags.
 */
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
  /** Absolute path of the first `--root`, resolved once. */
  readonly root: string;
  /** Every `--root`, in argument order (only `vitality` accepts more than one). */
  readonly roots: readonly string[];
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
