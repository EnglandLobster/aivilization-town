/**
 * Goods somebody else has in their hands that stay whose they are: given to be kept, mended, sold
 * for them or worked on. They are in no stock of whoever holds them, so they are not theirs to sell,
 * use, count or lose. A firm that owes the owner something it makes works their materials into it
 * first (`industryFactory.ts`). What was given, used and taken back is counted beside what is left.
 */
import { normalizeInventoryQuantity } from '@aivilization/economy';
import type { WorldProjection } from './projection';

export type Entrusted = {
  /** What is there now. */
  readonly held: number;
  readonly given: number;
  readonly used: number;
  /** Made for them of what they gave. */
  readonly made: number;
  readonly back: number;
  readonly spoiled: number;
};
/** One owner's goods in one holder's hands, by the good. */
export type EntrustedGoods = Readonly<Record<string, Entrusted>>;
/** By holder, then owner: a resident, or `enterprise:<id>`. */
export type EntrustedState = Readonly<Record<string, Readonly<Record<string, EntrustedGoods>>>>;
type WithEntrusted = WorldProjection & { readonly entrusted?: EntrustedState };

const NOTHING: Entrusted = { held: 0, given: 0, used: 0, made: 0, back: 0, spoiled: 0 };

export const entrustedOf = (w: WorldProjection): EntrustedState =>
  (w as WithEntrusted).entrusted ?? {};
export const heldFor = (w: WorldProjection, holderId: string, ownerId: string): EntrustedGoods =>
  entrustedOf(w)[holderId]?.[ownerId] ?? {};

/** Every lot of goods that is in one pair of hands and somebody else's. */
export const entrustedLots = (
  w: WorldProjection,
): readonly {
  readonly holderId: string;
  readonly ownerId: string;
  readonly commodity: string;
  readonly goods: Entrusted;
}[] =>
  Object.entries(entrustedOf(w)).flatMap(([holderId, owners]) =>
    Object.entries(owners).flatMap(([ownerId, lots]) =>
      Object.entries(lots).map(([commodity, goods]) => ({ holderId, ownerId, commodity, goods })),
    ),
  );

/** The town after some of it came, was used, went back or spoiled; `undefined`: there is less. */
export function withEntrusted(
  w: WorldProjection,
  { holderId, ownerId }: { readonly holderId: string; readonly ownerId: string },
  commodity: string,
  what: 'given' | 'used' | 'made' | 'back' | 'spoiled',
  /** Less than nothing: what was taken to be used and was not. */
  quantity: number,
): WorldProjection | undefined {
  const before = heldFor(w, holderId, ownerId)[commodity] ?? NOTHING;
  const held = before.held + (what === 'given' || what === 'made' ? quantity : -quantity);
  if (held < -1e-6) return undefined;
  const lot: Entrusted = {
    ...before,
    [what]: normalizeInventoryQuantity(before[what] + quantity),
    held: normalizeInventoryQuantity(Math.max(0, held)),
  };
  const all = entrustedOf(w);
  const { [commodity]: _before, ...others } = heldFor(w, holderId, ownerId);
  void _before;
  // All of it back or worked up: the account between them is closed with the last of it.
  const lots = { ...others, [commodity]: lot };
  const { [ownerId]: _owner, ...otherOwners } = all[holderId] ?? {};
  void _owner;
  const owners = Object.values(lots).every((one) => one.held === 0)
    ? otherOwners
    : { ...otherOwners, [ownerId]: lots };
  const { [holderId]: _holder, ...otherHolders } = all;
  void _holder;
  return {
    ...w,
    entrusted:
      Object.keys(owners).length === 0 ? otherHolders : { ...otherHolders, [holderId]: owners },
  } as WithEntrusted;
}
