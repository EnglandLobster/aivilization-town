/**
 * Agreement templates are data in the town's definition (`gen2.agreements.templates`): a label, an
 * example and leg patterns over named parameters. This module only fills one in. The shape is
 * structural so the definition's type (`@aivilization/world`) passes without a dependency edge.
 */
import { refusal } from '@aivilization/sim-core';
import type { AgreementLeg, LegRepeat } from './model';

/** The two who agree, or, where either may propose, who provides (goods, work) and who pays. */
type Side = 'proposer' | 'counterparty' | 'provider' | 'payer';
type Repeat = { readonly everyDays: string; readonly count: string; readonly until?: string };
export type TemplateShape = {
  readonly id: string;
  readonly parameters: readonly {
    readonly name: string;
    readonly unit: 'yuan' | 'quantity' | 'time' | 'text' | 'commodity' | 'property';
    readonly optional?: boolean;
  }[];
  readonly legs: readonly ({
    /** The leg is there only when this parameter is given (`if`), or only when it is not. */
    readonly if?: string;
    readonly unless?: string;
  } & (
    | {
        readonly kind: 'pay';
        readonly from: Side;
        readonly amount: string;
        /** The amount is for one of these (a unit price and a quantity). */
        readonly per?: string;
        readonly due?: string;
        readonly repeat?: Repeat;
      }
    | {
        readonly kind: 'deliver';
        readonly from: Side;
        readonly commodity: string;
        readonly quantity: string;
        /** What the other side pays for one unit, as the goods change hands. */
        readonly unitPrice?: string;
        readonly due?: string;
        readonly repeat?: Repeat;
      }
    | {
        readonly kind: 'deed';
        readonly from: Side;
        readonly text: string;
        readonly place?: string;
        /** What the other side pays for it, each time, once they confirm it was done. */
        readonly price?: string;
        readonly due: string;
        readonly repeat?: Repeat;
      }
    | {
        readonly kind: 'habit';
        readonly from: Side;
        /** The habit's fields; a `$name` value is a template parameter. */
        readonly spec: Readonly<Record<string, string | number | boolean>>;
        readonly summary: string;
      }
    | {
        /** Continuing employment at the firm at `place` (the caller resolves the firm). */
        readonly kind: 'employ';
        readonly from: Side;
        readonly place: string;
        readonly occupation: string;
        /** A day wage (yuan parameter), a pay period in days (quantity), the end of the term. */
        readonly wage: string;
        readonly everyDays: string;
        readonly until: string;
      }
    | {
        readonly kind: 'pledge';
        readonly from: Side;
        /** Goods: a commodity and a quantity; or a property. */
        readonly commodity?: string;
        readonly quantity?: string;
        readonly property?: string;
      }
  ))[];
};

/**
 * Parameter values already read at the resident boundary: `yuan` as integer cents, `time` as a
 * simulated instant, `quantity` as a number, `text`, `commodity` and `property` as strings.
 */
export type TemplateValues = Readonly<Record<string, number | string>>;

/**
 * How often something is done over, from what was written: every so long, and either how many times
 * in all or until when. Nothing written, or one time, is once. The one reading of a repetition,
 * for a template's values and for a payment in a table alike.
 */
export function repeatOf(written: {
  readonly everyMs?: number | undefined;
  readonly count?: number | undefined;
  /** The last one falls on this instant or before it. */
  readonly until?: number | undefined;
  /** When the first one is due. */
  readonly first: number;
}): { readonly repeat?: LegRepeat } | string {
  const { everyMs, count, until, first } = written;
  if (until === undefined && (count === 1 || (everyMs === undefined && count === undefined)))
    return {};
  if (everyMs === undefined || (count === undefined) === (until === undefined))
    return refusal('agreement:repeat-needs-both');
  if (until === undefined) return { repeat: { everyMs, count: count! } };
  if (until < first) return refusal('agreement:ends-before-it-starts');
  const times = Math.floor((until - first) / everyMs) + 1;
  return times === 1 ? {} : { repeat: { everyMs, count: times } };
}

export function instantiateTemplate(
  template: TemplateShape,
  parties: {
    readonly proposerId: string;
    readonly counterpartyId: string;
    readonly providerId?: string;
    readonly payerId?: string;
  },
  values: TemplateValues,
  /** The town's day, for a period written in days. */
  dayLengthMs = 86_400_000,
):
  | { readonly legs: readonly AgreementLeg[] }
  | { readonly missing: readonly string[] }
  | { readonly refused: string } {
  const missing = template.parameters
    .filter((p) => p.optional !== true && values[p.name] === undefined)
    .map((p) => p.name);
  if (missing.length > 0) return { missing };
  const units = new Map(template.parameters.map((p) => [p.name, p.unit]));
  const value = (ref: string): number | string =>
    ref.startsWith('$') ? values[ref.slice(1)]! : units.has(ref) ? values[ref]! : ref;
  const num = (ref: string) => Number(value(ref));
  const str = (ref: string) => String(value(ref));
  const { proposerId, counterpartyId } = parties;
  const { providerId = proposerId, payerId = counterpartyId } = parties;
  const side = (from: Side) => {
    const [mine, theirs] =
      from === 'proposer' || from === 'counterparty'
        ? [proposerId, counterpartyId]
        : [providerId, payerId];
    return from === 'proposer' || from === 'provider'
      ? { from: mine, to: theirs }
      : { from: theirs, to: mine };
  };
  const due = (ref: string | undefined) => (ref === undefined ? {} : { due: num(ref) });
  const given = (ref: string | undefined): ref is string =>
    ref !== undefined && (!ref.startsWith('$') || values[ref.slice(1)] !== undefined);
  let refused: string | undefined;
  const repeat = (ref: Repeat | undefined, first: string | undefined) => {
    if (ref === undefined || first === undefined) return {};
    const read = (one: string | undefined) => (given(one) ? num(one) : undefined);
    const everyDays = read(ref.everyDays);
    const found = repeatOf({
      everyMs: everyDays === undefined ? undefined : Math.round(everyDays * dayLengthMs),
      count: read(ref.count),
      until: read(ref.until),
      first: num(first),
    });
    if (typeof found !== 'string') return found;
    refused = found;
    return {};
  };
  const asked = template.legs.filter(
    (leg) =>
      (leg.if === undefined || given(leg.if)) && (leg.unless === undefined || !given(leg.unless)),
  );
  const legs = asked.map((leg): AgreementLeg => {
    if (leg.kind === 'pay')
      return {
        kind: 'pay',
        ...side(leg.from),
        amountCents: Math.round(num(leg.amount) * (leg.per === undefined ? 1 : num(leg.per))),
        ...due(leg.due),
        ...repeat(leg.repeat, leg.due),
      };
    if (leg.kind === 'deliver')
      return {
        kind: 'deliver',
        ...side(leg.from),
        commodity: str(leg.commodity),
        quantity: num(leg.quantity),
        ...(given(leg.unitPrice)
          ? { priceCents: Math.round(num(leg.unitPrice) * num(leg.quantity)) }
          : {}),
        ...due(leg.due),
        ...repeat(leg.repeat, leg.due),
      };
    if (leg.kind === 'habit')
      return {
        kind: 'habit',
        ...side(leg.from),
        spec: Object.fromEntries(
          Object.entries(leg.spec).map(([key, v]) => [
            key,
            typeof v === 'string' && v.startsWith('$') ? value(v) : v,
          ]),
        ),
        summary: leg.summary.replace(/\$([a-zA-Z][a-zA-Z0-9]*)/gu, (_, name: string) =>
          String(values[name] ?? `$${name}`),
        ),
      };
    if (leg.kind === 'employ')
      return {
        kind: 'employ',
        ...side(leg.from),
        // The place until the caller resolves the firm that does business there.
        enterpriseId: str(leg.place),
        occupation: str(leg.occupation),
        dailyCents: num(leg.wage),
        everyMs: Math.round(num(leg.everyDays) * dayLengthMs),
        until: num(leg.until),
      };
    if (leg.kind === 'pledge')
      return {
        kind: 'pledge',
        ...side(leg.from),
        asset:
          leg.property !== undefined
            ? { kind: 'property', propertyId: str(leg.property) }
            : {
                kind: 'goods',
                commodity: str(leg.commodity ?? ''),
                quantity: num(leg.quantity ?? '0'),
              },
      };
    return {
      kind: 'deed',
      ...side(leg.from),
      text: str(leg.text),
      ...(given(leg.place) ? { placeId: str(leg.place) } : {}),
      ...(given(leg.price) ? { priceCents: num(leg.price) } : {}),
      due: num(leg.due),
      ...repeat(leg.repeat, leg.due),
    };
  });
  return refused === undefined ? { legs } : { refused };
}
