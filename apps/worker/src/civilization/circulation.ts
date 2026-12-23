/**
 * The share of the trade crossing a town's border that stays among the member towns; `null` while
 * nothing has crossed it. For people to read: no rule looks at it.
 */
export function computeInternalCirculationShare(input: {
  readonly interTownVolumeCents: number;
  readonly externalVolumeCents: number;
}): number | null {
  const total = input.interTownVolumeCents + input.externalVolumeCents;
  return total > 0 ? Math.round((input.interTownVolumeCents / total) * 10_000) / 10_000 : null;
}
