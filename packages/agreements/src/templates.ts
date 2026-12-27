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
        /** Given: the goods stay whose they are (a parameter that is there or not). */
        readonly stays?: string;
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
 * What goes without saying when a deal leaves it out: work nobody dated is done within a week,
 * several times is once a day, and what has no end goes on for a month. The terms of the offer say
 * what came of it, so whoever signs reads the dates. A town's journal is sealed with its
 * definition, so these are the custom of every town and not a term of one.
 */
export const CUSTOM = { workWithinDays: 7, everyDays: 1, forDays: 30 } as const;

type WrittenRepeat = {
  readonly everyMs?: number | undefined;
  readonly count?: number | undefined;
  /** The last one falls on this instant or before it. */
  readonly until?: number | undefined;
};
/** How far apart, when it is done more than once and that was written or goes without saying. */
const spacing = ({ everyMs, count, until }: WrittenRepeat, dayMs: number): number | undefined =>
  everyMs ?? (until === undefined && (count ?? 1) > 1 ? CUSTOM.everyDays * dayMs : undefined);

/**
 * How often something is done over, from what was written. Nothing, or one time, is once; half of
 * it is filled in by custom; with both a number and an end, it stops at whichever comes first. Only
 * an end after the first time, without how often, is asked about: that may be one long job or many.
 * The one reading of a repetition, for a template's values and for a payment in a table alike.
 */
export function repeatOf(
  written: WrittenRepeat & {
    /** When the first one is due. */
    readonly first: number;
  },
  dayMs = 86_400_000,
): { readonly repeat?: LegRepeat } | string {
  const { count, until, first } = written;
  if (count === 1) return {};
  const everyMs = spacing(written, dayMs);
  if (everyMs === undefined)
    return until === undefined || (count === undefined && until <= first)
      ? {}
      : refusal('agreement:how-often');
  if (until !== undefined && until < first) return refusal('agreement:ends-before-it-starts');
  const times = Math.min(
    count ?? Infinity,
    until === undefined
      ? count === undefined
        ? Math.max(1, Math.floor((CUSTOM.forDays * dayMs) / everyMs))
        : Infinity
      : Math.floor((until - first) / everyMs) + 1,
  );
  return times === 1 ? {} : { repeat: { everyMs, count: times } };
}

/**
 * The values with a first date where none was written: of what is done again and again, one stretch
 * from now; of one thing, by the end that was written; of paid work, within the week. A payment then
 * has none: it is made at the signing.
 */
function withUsualDate(
  template: TemplateShape,
  values: TemplateValues,
  at: number,
  dayMs: number,
): TemplateValues {
  if (values.due !== undefined) return values;
  const days = values.everyDays;
  const every = spacing(
    {
      everyMs: days === undefined ? undefined : Math.round(Number(days) * dayMs),
      count: values.count === undefined ? undefined : Number(values.count),
      until: values.until === undefined ? undefined : Number(values.until),
    },
    dayMs,
  );
  const paidWork = template.legs.some((leg) => leg.kind === 'deed' && leg.price !== undefined);
  const paidLater = template.legs.some((leg) => leg.kind === 'pay' && leg.repeat !== undefined);
  if (!paidWork && !paidLater) return values;
  if (every !== undefined && values.count !== 1) return { ...values, due: at + every };
  const week = at + CUSTOM.workWithinDays * dayMs;
  const { until } = values;
  if (until !== undefined && (values.count === 1 || !paidWork || Number(until) <= week))
    return { ...values, due: until };
  return paidWork ? { ...values, due: week } : values;
}

export function instantiateTemplate(
  template: TemplateShape,
  parties: {
    readonly proposerId: string;
    readonly counterpartyId: string;
    readonly providerId?: string;
    readonly payerId?: string;
  },
  written: TemplateValues,
  /** The town's day, for a period written in days. */
  dayLengthMs: number,
  /** When it is offered. */
  at: number,
):
  | { readonly legs: readonly AgreementLeg[] }
  | { readonly missing: readonly string[] }
  | { readonly refused: string } {
  const values = withUsualDate(template, written, at, dayLengthMs);
  // A payment with no date is made at the signing.
  const atSigning = template.legs.every((leg) => leg.kind === 'pay' && leg.repeat !== undefined);
  const missing = template.parameters
    .filter((p) => p.optional !== true && values[p.name] === undefined)
    .filter((p) => !(atSigning && p.name === 'due'))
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
  const due = (ref: string | undefined) => (given(ref) ? { due: num(ref) } : {});
  const given = (ref: string | undefined): ref is string =>
    ref !== undefined && (!ref.startsWith('$') || values[ref.slice(1)] !== undefined);
  let refused: string | undefined;
  const repeat = (ref: Repeat | undefined, first: string | undefined) => {
    if (ref === undefined || !given(first)) return {};
    const read = (one: string | undefined) => (given(one) ? num(one) : undefined);
    const everyDays = read(ref.everyDays);
    const found = repeatOf(
      {
        everyMs: everyDays === undefined ? undefined : Math.round(everyDays * dayLengthMs),
        count: read(ref.count),
        until: read(ref.until),
        first: num(first),
      },
      dayLengthMs,
    );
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
        ...(leg.stays !== undefined && given(leg.stays) ? { stays: true as const } : {}),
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
