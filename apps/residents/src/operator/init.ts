import type { OperatorCommand } from './command';
import { print } from './command';
import { foundingManifest } from './founding';
import { openOperatorRuntime } from './runtime';

/**
 * `init` — founds a town from the flags (optionally from a definition file).
 *
 * One file per subcommand: the routing seam added in W0.2 so later tracks can add a command
 * without editing a shared switch.
 */
export const initCommand: OperatorCommand = {
  name: 'init',
  help: [
    '  init    --root DIR --count 40 (40 for the fishbowl, or 150/300) --initialization settled|newcomers [--profile county-g2 (the only profile and the default: county-town-2024-g2)]',
    '          Every town is founded whole: people meet, talk, keep habits, go hungry, remember and hold office; no flag turns that on or off.',
    '          [--seed STRING (a founding seed; the same seed and inputs found the same town, omitted keeps open-residents-v1)]',
    '          [--definition FILE.json (found the town from a town definition, see definition below; absent is aivilization-v0.',
    '          The definition decides what the town is; flags may only choose what it leaves open, and a contradiction is',
    "          refused, never ignored: --count must equal an explicit population's residents (absent: their number, or 3 for a",
    '          generated population); --districts and --residence-capacity need a replicated-districts layout;',
    '          --initialization newcomers is refused for explicit residents.',
    '          --profile and the feature flags below apply on top of any definition)]',
    '          [--districts N (more districts than the count needs: room to grow)]',
    "          [--residence-capacity N (registered places in each district's residential block, default 100; as low as the",
    '          residents a district starts with, so that further housing must be built)]',
    '          [--addressed-wake (resident-addressed-wake-v1: a request addressed to a resident personally wakes them, paced like a direct message)]',
    '          [--balance-of-payments (balance-of-payments-v1: keep an optional boundary-flow sub-projection and serve one',
    '          read-only international-payments report; no profile turns it on)]',
    "          [--price-index-winsor (price-index-winsorized-v1: each commodity's ratio in the price index is bounded)]",
    '          [--bank-distribution-guard (bank-capital-distribution-v1: a bank dividend may not exceed retained earnings and',
    '          must leave the bank within its reserve and capital floors; no profile turns it on)]',
    '          [--engine scale-engine-v3 (the W5 engine: changes how the town is computed, never what it commits)]',
    '          [--schedule-order seeded-shuffle|reversed[:SEED] (schedule-order-v1, an experiment arm: residents due at the',
    '          same instant start in a seeded per-instant permutation, or longest-waiting first with ties by descending id;',
    '          the seed defaults to the founding seed; absent: longest-waiting first, ties by id)]',
    '          [--g2-variant no-circumstances|traits|no-contact-book|public-premium-0.5|1|2|5 (county-g2 --count 40 only: an',
    '          experiment arm of the fishbowl: without its opening circumstances; with personality adjectives; without the',
    '          contact book; public posts paid K times the private tier)]',
    '          [--wake-steps N (the one wake step guardrail for every wake class, default 40; also overridable per run',
    '          with AIVILIZATION_RESIDENT_WAKE_STEPS=N; a guardrail only, not a per-turn budget)]',
    '          [--wake-lookahead-minutes N (a gen2 town: replace only the wake window lookahead, in whole minutes 1-1440',
    '          on the 5-minute grid; recorded in manifest provenance, default keeps the definition terms)]',
  ],
  run({ root, values }) {
    const { runtime } = openOperatorRuntime(root, foundingManifest(values));
    try {
      print({
        root,
        residents: runtime.manifest.residents.map((resident) => resident.id),
        schema: runtime.manifest.schemaVersion,
        profile: runtime.manifest.provenance.runProfile ?? null,
        ...(runtime.manifest.provenance.townDefinition === undefined
          ? {}
          : { townDefinition: runtime.manifest.provenance.townDefinition }),
      });
    } finally {
      runtime.close();
    }
  },
};
