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
    '          --initialization newcomers is refused for explicit residents; immigration needs a newcomer generator; transit',
    '          needs two settlements. --profile and the feature flags below apply on top of any definition)]',
    '          [--districts N (more districts than the count needs: room to grow)]',
    "          [--residence-capacity N (registered places in each district's residential block, default 100; as low as the",
    '          residents a district starts with, so that further housing must be built)]',
    "          [--open-residence (premises-open-residence-v1: a building's controller may let anyone register residence",
    '          there while it has room; such free places count as homes for newcomers)]',
    '          [--immigration-max-per-day N --immigration-max-population N (resident-immigration-v1: newcomers arrive once a',
    '          simulated day, at most min(N per day, vacant homes, max population - population); off unless both are given)]',
    '          [--addressed-wake (resident-addressed-wake-v1: a request addressed to a resident personally wakes them, paced like a direct message)]',
    '          [--resident-products (resident-products-v1: residents define new products over existing goods; effects come only from the inputs)]',
    '          [--town-facilities (town-facilities-v1: treatment, study and processing need a free station where you are, trade',
    '          with the outside market needs a market place; resident buildings add stations and may post a use price)]',
    '          [--outside-trader (outside-market-trader-v1: the outside buys below and sells above spot by its spread, its prices drift back',
    '          toward reference prices each day and seeded outside events shift one good for a few days; completed resident orders',
    '          enter a public price record in city observe --view market)]',
    "          [--skilled-work (skilled-work-v1: a worker's education shortens production and gathering time and body effort:",
    '          time x 0.5/(0.5+0.5*min(score,500)/500), so 1x at score 0, 0.83x at 100, 0.5x at 500; times learning by doing',
    '          when that is on, never below 0.25x; nobody is refused work)]',
    "          [--transit (town-transit-v1, needs two or more districts: a stop at each district's town square; every",
    '          headway a departure with finite seats leaves each stop for any other, faster than walking; riders pay the',
    '          fare and wait in real time; operating cost per departure paid from the infrastructure budget account, then',
    '          the treasury, or the departure is cancelled and refunded; fare, headway, seats, speed and cost are a public',
    "          setting (set-transit; the mayor's too), founded on the town definition's terms)]",
    '          [--public-services (public-services-v1: the education account pays the public share of tuition and the healthcare',
    '          account the public share of care, before the treasury; public wages are paid from the treasury as work happens and',
    '          a session ends when public money runs out, the unpaid rest lapsing; a course falls back to self-pay for what public',
    "          money cannot cover; public wages and the hospital's fee, public share and admissions per hour are bounded settings",
    "          residents enact (set-services; the mayor's too))]",
    '          [--courts (town-courts-v1: a party to an order, deposit or payment request files a',
    '          case for a fee to the treasury; an elected judge rules (divide the escrow, order a capped payment paid from what',
    '          the payer has, or dismiss), executed at once and reversible like an office act; unruled cases lapse; the mayor',
    '          or a direct proposal sets fee, payment cap, pending limit and docket capacity)]',
    '          [--balance-of-payments (balance-of-payments-v1: keep an optional boundary-flow sub-projection and serve one',
    '          read-only international-payments report; no profile turns it on)]',
    '          [--town-archive (town-archive-v1: town history list, the public history',
    '          newest first (elections, office acts, decisions and reversals, rulings, arrivals and deaths, enterprises,',
    '          associations, shops), one line per committed fact, with a signpost count)]',
    "          [--price-index-winsor (price-index-winsorized-v1: each commodity's ratio in the price index is bounded)]",
    '          [--transit-demand (town-transit-v3, needs --transit: departures nobody booked do not run)]',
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
