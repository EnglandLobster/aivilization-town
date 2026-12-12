/**
 * Agreement templates are data in the town's definition (`gen2.agreements.templates`): a label, an
 * example and leg patterns over named parameters. This module only fills one in. The shape is
 * structural so the definition's type (`@aivilization/world`) passes without a dependency edge.
 */
import type { AgreementLeg } from './model';

type Side = 'proposer' | 'counterparty';
export type TemplateShape = {
  readonly id: string;
  readonly parameters: readonly {
    readonly name: string;
    readonly unit: 'yuan' | 'quantity' | 'time' | 'text' | 'commodity' | 'property';
  }[];
  readonly legs: readonly (
    | { readonly kind: 'pay'; readonly from: Side; readonly amount: string; readonly due?: string }
    | {
        readonly kind: 'deliver';
        readonly from: Side;
        readonly commodity: string;
        readonly quantity: string;
        readonly due?: string;
      }
    | { readonly kind: 'deed'; readonly from: Side; readonly text: string; readonly due: string }
    | {
        readonly kind: 'habit';
        readonly from: Side;
        /** The habit's fields; a `$name` value is a template parameter. */
        readonly spec: Readonly<Record<string, string | number | boolean>>;
        readonly summary: string;
      }
    | {
        readonly kind: 'pledge';
        readonly from: Side;
        /** Goods: a commodity and a quantity; or a property. */
        readonly commodity?: string;
        readonly quantity?: string;
        readonly property?: string;
      }
  )[];
};

/**
 * Parameter values already read at the resident boundary: `yuan` as integer cents, `time` as a
 * simulated instant, `quantity` as a number, `text`, `commodity` and `property` as strings.
 */
export type TemplateValues = Readonly<Record<string, number | string>>;

export function instantiateTemplate(
  template: TemplateShape,
  parties: { readonly proposerId: string; readonly counterpartyId: string },
  values: TemplateValues,
): { readonly legs: readonly AgreementLeg[] } | { readonly missing: readonly string[] } {
  const missing = template.parameters
    .filter((p) => values[p.name] === undefined)
    .map((p) => p.name);
  if (missing.length > 0) return { missing };
  const units = new Map(template.parameters.map((p) => [p.name, p.unit]));
  const value = (ref: string): number | string =>
    ref.startsWith('$') ? values[ref.slice(1)]! : units.has(ref) ? values[ref]! : ref;
  const num = (ref: string) => Number(value(ref));
  const str = (ref: string) => String(value(ref));
  const side = (from: Side) => ({
    from: from === 'proposer' ? parties.proposerId : parties.counterpartyId,
    to: from === 'proposer' ? parties.counterpartyId : parties.proposerId,
  });
  const due = (ref: string | undefined) => (ref === undefined ? {} : { due: num(ref) });
  return {
    legs: template.legs.map((leg): AgreementLeg => {
      if (leg.kind === 'pay')
        return { kind: 'pay', ...side(leg.from), amountCents: num(leg.amount), ...due(leg.due) };
      if (leg.kind === 'deliver')
        return {
          kind: 'deliver',
          ...side(leg.from),
          commodity: str(leg.commodity),
          quantity: num(leg.quantity),
          ...due(leg.due),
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
      return { kind: 'deed', ...side(leg.from), text: str(leg.text), due: num(leg.due) };
    }),
  };
}
