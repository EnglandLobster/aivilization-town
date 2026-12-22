/**
 * Why the town refused something, as typed facts from the place that refuses it.
 *
 * A package lists the refusals a person may meet in `RefusalCatalog` (by declaration merging) and
 * makes them with `refusal`: a code that is not listed, or facts that do not fit it, do not compile.
 * Whoever tells people about refusals covers `RefusalCode`, so a code without words does not compile
 * either. A reason outside the catalog is a plain string that never reaches a person as it is.
 */

/** Code → its facts; `null` for a refusal that has nothing more to say. */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- each package adds its own
export interface RefusalCatalog {}

export type RefusalCode = keyof RefusalCatalog;
/** The codes that carry no facts: the code itself is the whole refusal. */
export type PlainRefusalCode = {
  [C in RefusalCode]: RefusalCatalog[C] extends null ? C : never;
}[RefusalCode];
export type StatedRefusalCode = Exclude<RefusalCode, PlainRefusalCode>;
/** A refusal with its facts. */
export type StatedRefusal<C extends StatedRefusalCode = StatedRefusalCode> = {
  [K in C]: { readonly code: K; readonly facts: RefusalCatalog[K] };
}[C];
/** What a decision gives as its reason. */
export type RefusalReason = string | StatedRefusal;

export function refusal<C extends PlainRefusalCode>(code: C): C;
export function refusal<C extends StatedRefusalCode>(
  code: C,
  facts: RefusalCatalog[C],
): StatedRefusal<C>;
export function refusal(code: string, facts?: unknown): unknown {
  return facts === undefined ? code : { code, facts };
}

export const refusalCodeOf = (reason: RefusalReason): string =>
  typeof reason === 'string' ? reason : reason.code;

/** A refusal in one line of a log, a trace or a memory: the code, then its facts. */
export const refusalLine = (reason: RefusalReason): string =>
  typeof reason === 'string' ? reason : `${reason.code} ${JSON.stringify(reason.facts)}`;

/** A refusal as a record keeps it: the code where the reason always was, the facts beside it. */
export type RecordedRefusal = { readonly reason: string; readonly refusal?: StatedRefusal };
export const recordedRefusal = (reason: RefusalReason): RecordedRefusal =>
  typeof reason === 'string' ? { reason } : { reason: reason.code, refusal: reason };

/** A refusal thrown across code that has no decision to return. */
export class RefusedError extends Error {
  constructor(readonly refused: RefusalReason) {
    super(refusalCodeOf(refused));
    this.name = 'RefusedError';
  }
}
/** The reason in whatever was thrown: the typed one, else the error's own message. */
export const reasonOfError = (error: unknown): RefusalReason =>
  error instanceof RefusedError
    ? error.refused
    : error instanceof Error
      ? error.message
      : String(error);
