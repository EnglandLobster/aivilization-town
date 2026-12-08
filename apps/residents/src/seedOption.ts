/**
 * `init --seed`: the founding seed the manifest already accepts (`createOpenSocietyManifest`'s
 * `seed`), exposed on the operator CLI.
 *
 * Absent is exactly the old behaviour: the manifest keeps its own default (`open-residents-v1`),
 * so a town founded without `--seed` is byte-identical to one founded before this option existed.
 * A given seed makes founding deterministic: the same seed and the same founding inputs produce
 * the same residents, the same initial world and the same policy seeds, and two seeds differ.
 *
 * The seed is an operator input, not a resident capability: it is never exposed to a resident and
 * never enters a context or a journal event.
 */
export const MAX_TOWN_SEED_LENGTH = 200;

export function townSeedOption(value: string | undefined): { readonly seed?: string } {
  if (value === undefined) return {};
  if (value.trim().length === 0 || value.length > MAX_TOWN_SEED_LENGTH)
    throw new Error('invalid-seed');
  return { seed: value };
}
