import { HABIT_TOOLS } from './routines/routineCatalog';
import { AGREEMENT_TOOLS } from './agreements/agreementCatalog';
import type { OpenToolDefinition } from '@aivilization/agent-runtime';
import type { OpenSocietyEffects, OpenSocietyState } from './types';
import { capabilityRuleIds, SOCIETY_RULES } from './ruleDefinitions';
import { BODY_TOOLS_V1 } from './body/bodyCatalog';
import { TRANSIT_CANCEL_TOOLS_V1 } from './transitCatalog';
import { NEARBY_CAPABILITY_TOOLS_V1 } from './nearby/nearbyCatalog';
import { REVIEW_TOOLS_V1 } from './reviews/reviewTools';
import { HOUSEHOLD_CAPABILITY_TOOLS_V1 } from './household/householdCatalog';

const CAPABILITY_BOUNDARY_VERSION = 'resident-capability-boundaries-v2';
type EffectFamily = keyof OpenSocietyEffects;
type Meaning = 'world-fact' | 'attributed-claim' | 'consent' | 'authority' | 'interpretation';
type Feature =
  | 'base'
  | 'public-housing'
  | 'housing-occupancy'
  | 'resource-principals'
  | 'housing-choice'
  | 'public-employment'
  | 'public-governance'
  | 'public-offices'
  | 'communication'
  | 'collaboration'
  | 'commerce'
  | 'records'
  | 'collectives'
  | 'common-accounts'
  | 'resource-control'
  | 'group-control'
  | 'materials'
  | 'finite-material-sources'
  | 'premises'
  | 'public-registries'
  | 'market-street'
  | 'public-transit'
  | 'logistics'
  | 'courts'
  | 'town-archive'
  | 'resident-body'
  | 'resident-routines'
  | 'resident-nearby'
  | 'resident-mood'
  | 'city-ledgers'
  | 'attested-reviews'
  | 'resident-follow'
  | 'household'
  | 'agreements';
type Boundary = {
  readonly domain: string;
  readonly feature: Feature;
  readonly records: readonly Meaning[];
  readonly effects: readonly EffectFamily[];
  readonly participation: 'none' | 'personal-authorization' | 'personal-physical-action';
  readonly changes: string;
  readonly neverImplies: string;
  readonly receiptOnly?: true;
};
type Declaration = Boundary & { readonly names: readonly string[] };
const declare = (names: string, boundary: Boundary): Declaration => ({
  names: names.split(' '),
  ...boundary,
});
const query = (domain: string, feature: Feature, records: readonly Meaning[]): Boundary => ({
  domain,
  feature,
  records,
  effects: [],
  participation: 'none',
  changes: 'Authorized observation only; the runtime may record the actual reading separately.',
  neverImplies: 'Visibility is not agreement, authority, truth of a claim, or permission to act.',
});
const claim = (domain: string, feature: Feature, effects: readonly EffectFamily[]): Boundary => ({
  domain,
  feature,
  effects,
  records: ['attributed-claim'],
  participation: 'personal-authorization',
  changes: 'Attributed original statements, versions and their explicit publication state.',
  neverImplies:
    'No objective satisfaction, title, money, bodily effect, qualification or public authority is created by the statement.',
});
const authority = (
  domain: string,
  feature: Feature,
  effects: readonly EffectFamily[],
): Boundary => ({
  domain,
  feature,
  effects,
  records: ['consent', 'authority'],
  participation: 'personal-authorization',
  changes:
    'Only the named resource permission or independently attributed agreement under its domain protocol.',
  neverImplies:
    'No consent by another identity, unlimited delegation, bodily participation, or consent to a future revision.',
});
const physical = (
  domain: string,
  feature: Feature,
  effects: readonly EffectFamily[],
): Boundary => ({
  domain,
  feature,
  effects,
  records: ['world-fact'],
  participation: 'personal-physical-action',
  changes:
    'An action checked against actual location, activity time, resources and the active world policy; completion may require later simulation time.',
  neverImplies:
    'Starting or reserving is not completion, subjective success or another person participating.',
});
const resource = (domain: string, feature: Feature): Boundary => ({
  domain,
  feature,
  effects: ['worldEvents'],
  records: ['world-fact', 'authority'],
  participation: 'personal-authorization',
  changes:
    'Domain-authorized resource or institutional state, including any balanced settlement and reservations specified by that operation.',
  neverImplies:
    'No unrestricted policy editing, free assets, right to operate someone else, or objective social reputation.',
});

// Names are explicit: adding a command without a reviewed boundary fails at startup and in tests.
// Families bound adapter writes; the owning domain still enforces event semantics and authorization.
const declarations: readonly Declaration[] = [
  declare('body.plan body.stop', {
    domain: 'body/world/society',
    feature: 'resident-body',
    records: ['world-fact'],
    effects: ['residents'],
    participation: 'personal-physical-action',
    changes:
      'Only your own one body intent and its roll-forward progress; each leg later runs as your ordinary authorized command under your identity, checked against the terms you bound.',
    neverImplies:
      'No step is carried out by the body itself, no counterparty, price, route or quantity is replaced, and stopping never withdraws escrow owed to another party.',
  }),
  declare('transit.cancel', {
    ...physical('society/world/economy', 'public-transit', ['worldEvents']),
    changes:
      'While still waiting, your own booked ride: the seat is released, the fare returns from escrow and your reserved time ends now.',
    neverImplies:
      'No cancellation after departure, no withdrawal of another party’s escrow, no new money and no change to the terms in force.',
  }),
  declare('nearby.speak', {
    domain: 'nearby/information',
    feature: 'resident-nearby',
    records: ['attributed-claim'],
    effects: ['inPersonStatements'],
    participation: 'personal-authorization',
    changes:
      'Only your own words, at the place you are standing, to named residents who are there and not travelling, with the place and instant recorded; only the speaker and recipients may read the text.',
    neverImplies:
      'No agreement, no delivery to a remote person, no public content, no command over another resident, and no wake of a sleeping recipient before their next checkpoint.',
  }),
  declare('reviews.attach', {
    ...claim('information/commerce/governance', 'attested-reviews', ['reviewEvents']),
    records: ['attributed-claim', 'world-fact'],
    changes:
      'One attributed review, in the author’s own words and with their optional 1-5 stars, attached only to a fact the one FactRef resolver says this viewer may review; or the reviewed party’s one public reply.',
    neverImplies:
      'No money, goods, obligation, verdict, edit or second record moves; no average, score, rank or recommendation is made; a fact’s private fields never enter the projection.',
  }),
  declare('housing.leave', {
    ...resource('society/world', 'housing-occupancy'),
    changes:
      'Only the authenticated resident releases their exact registered home. Physical location, contracts, debts, deposits and personal standard remain unchanged.',
  }),
  declare(
    'governance.propose governance.vote governance.close governance.execute governance.object',
    {
      ...authority('governance/world/society', 'public-governance', ['worldEvents']),
      records: ['attributed-claim', 'consent', 'authority', 'world-fact'],
      changes:
        'Explicit public jurisdiction, exact original proposal, independently attributed ballots, and atomically enacted approved policy (where granted, public relief terms the code then pays from existing treasury money at each daily boundary), procedure or, where granted, one whole balanced payment of existing public money.',
      neverImplies:
        'No private group becomes a government; approval is not truth, arbitrary policy permission, new physical rules, retroactive history changes or invented public money.',
    },
  ),
  declare('governance.stand governance.withdraw-candidacy governance.elect', {
    ...authority('governance/world', 'public-offices', ['worldEvents']),
    records: ['attributed-claim', 'consent'],
    changes:
      'Your own candidacy (with a statement that has no effect) or your one ballot for a seat; the count at the close seats the winner for the term.',
    neverImplies:
      'A candidacy or ballot is not a promise, a delegation of your other powers or a claim about anyone; it pays nothing and wakes nobody.',
  }),
  declare('governance.act', {
    ...authority('governance/world/society', 'public-offices', ['worldEvents']),
    records: ['authority', 'world-fact'],
    changes:
      'The current holder of an elected office issues one action the office lists, through the same checks and atomic execution as an approved public decision; recorded as a public act.',
    neverImplies:
      'Holding an office grants no other power, no payment to oneself, no debt for the treasury and no change to physical rules; residents can invalidate the act or remove the holder.',
  }),
  declare('world.observe', query('world', 'base', ['world-fact'])),
  declare(
    'files.create files.update files.delete',
    claim('information', 'base', ['informationEvents']),
  ),
  declare('messages.send', claim('information', 'base', ['informationEvents', 'residents'])),
  declare('feature.invoke', {
    ...authority('world', 'base', ['worldEvents', 'agreementEvents', 'interruptPreferences']),
    changes:
      "The enabled mechanism performs its own ordinary command (a lease, a reservation, a sleep exception list …) with that mechanism's balances, assets and facts. An act that needs others' consent proposes an agreement to them and runs only when all accept it.",
    neverImplies:
      "An enabled-catalog entry is not permission: the mechanism re-checks its own policy, the caller's identity, location, resources and authorization.",
  }),
  declare('agreements.propose agreements.withdraw cases.answer cases.withdraw', {
    ...authority('agreements', 'agreements', ['agreementEvents']),
    changes:
      'Your own offer, its withdrawal, or your own words in a case; nothing moves until everybody it names accepts.',
  }),
  declare('agreements.respond obligations.settle obligations.release cases.file cases.rule', {
    ...authority('agreements', 'agreements', ['agreementEvents', 'worldEvents', 'residents']),
    changes:
      "Accepting settles the immediate legs through the town's own commands (money, goods in person, the institution's own act, a habit the accepting side takes on as their own) and records the rest as obligations; meeting, releasing or judging an obligation moves only the money the terms or the ruling name, up to what the payer holds; enforcing a security right moves only its pledged asset.",
  }),
  declare('habits.set', {
    domain: 'scheduling/routines/world',
    feature: 'resident-routines',
    records: ['authority', 'world-fact'],
    effects: ['residents'],
    participation: 'personal-authorization',
    changes:
      'Only your own habit (a routine with the generation-2 kinds and your written tolerance): terms, revision and status. A due occurrence later compiles an ordinary body intent under the same identity.',
    neverImplies:
      'A habit chooses no counterparty or price beyond the tolerance you wrote, grants no authority over resources and never runs while its status is not active.',
  }),
  declare('schedule.wait', {
    ...authority('scheduling', 'base', ['residents', 'turns']),
    changes: 'Your own next opportunity or waiting state; does not itself advance simulation time.',
  }),
  declare('schedule.remind', authority('scheduling', 'base', ['reminders'])),
  declare(
    'groups.create groups.invite',
    authority('information', 'communication', ['communicationEvents']),
  ),
  declare('groups.send', claim('information', 'communication', ['communicationEvents'])),
  declare(
    'offers.publish offers.take-own offers.withdraw offers.reprice orders.buy-now orders.confirm orders.cancel orders.refund payments.transfer deposits.lock deposits.release deposits.settle',
    resource('commerce', 'commerce'),
  ),
  declare('orders.deliver', {
    ...physical('commerce', 'commerce', ['worldEvents']),
    records: ['world-fact', 'attributed-claim'],
    changes:
      'Real co-located goods delivery, or an attributed service delivery statement under its order protocol.',
  }),
  declare('parcels.send parcels.collect', {
    ...physical('society/commerce/materials/world', 'logistics', ['worldEvents']),
    changes:
      'Present and idle at a pickup point: your goods (or a shipped order’s, or a stock’s you may withdraw from) into custody in a parcel for a named recipient, with the fee you pay to the treasury under the terms in force; or a parcel that waits for you, there, into your hands (a shipped order is then delivered).',
    neverImplies:
      'Sending is not the recipient accepting anything or an order being confirmed; a note has no effect; nobody carries goods anywhere else; uncollected goods go back to their sender, never to the treasury or the code.',
  }),
  declare('transit.ride', {
    ...physical('society/world/economy', 'public-transit', ['worldEvents']),
    changes:
      'At a stop: the fare into escrow and the rider time reserved through the wait and the ride on the first departure with a free seat; boarding, arrival, or cancellation with refund happen at the departure under the terms then in force.',
  }),
  declare(
    'world.move world.eat world.consume world.sleep world.stop_rest world.stop_study world.stop_work world.doctor world.study world.work world.give world.choose_residence',
    physical('world/society/economy', 'base', ['worldEvents', 'residents']),
  ),
  declare(
    'world.claim_wage world.trade world.apply_job world.found_enterprise world.join_enterprise world.leave_enterprise world.leave_public_job world.layoff_employee world.fund_enterprise world.pay_dividend world.set_production_line world.outwork world.online_trade world.close_enterprise world.post_job world.deposit world.withdraw world.borrow world.export world.import world.upgrade_home world.apply_exam',
    {
      ...resource('world/economy/enterprise/credit/society', 'base'),
      effects: ['worldEvents', 'residents'],
    },
  ),
];
/**
 * Track 3's reviewed boundaries for the routine commands (the `[STAGE1-ROUTINES-ANCHOR]` block
 * above explains why they are exported rather than live in Wave 1). Wave 2 spreads this exact list
 * into `declarations` when it wires `ROUTINE_TOOLS_V1` and catalog v90.
 */
type RoutineCapabilityDeclaration = Declaration;
export const ROUTINE_CAPABILITY_DECLARATIONS_V1: readonly RoutineCapabilityDeclaration[] = [
  declare('routines.set routines.confirm routines.pause routines.resume routines.cancel', {
    domain: 'scheduling/routines/world',
    feature: 'resident-routines',
    records: ['authority', 'world-fact'],
    effects: ['residents'],
    participation: 'personal-authorization',
    changes:
      'Only the authenticated resident’s own standing instructions: written terms, revision, draft/active/paused/cancelled status and the last occurrence outcome. A due occurrence later compiles an ordinary body intent under the same identity.',
    neverImplies:
      'A routine is not an action at the moment it is written, chooses no counterparty, price or destination beyond its written terms, grants no authority over resources, and never runs while its status is not active. Pausing or cancelling never touches an intent or activity already running.',
  }),
];
/**
 * Track T5's reviewed boundaries (`household-registry-v1`). Wave 1 keeps `HOUSEHOLD_TOOLS` empty,
 * so these are exported for Wave 2 to spread into `declarations` with catalog v91. The runtime
 * dispatch already dispatches `household.*` behind the policy, and validation includes the tools
 * below so an unknown command or a missing boundary fails at startup, not in a live call.
 */
type HouseholdCapabilityDeclaration = Declaration;
const HOUSEHOLD_CAPABILITY_DECLARATIONS_V1: readonly HouseholdCapabilityDeclaration[] = [];
const contracts = new Map<string, Boundary>();
for (const { names, ...boundary } of [
  ...declarations,
  ...ROUTINE_CAPABILITY_DECLARATIONS_V1,
  ...HOUSEHOLD_CAPABILITY_DECLARATIONS_V1,
])
  for (const name of names) {
    if (contracts.has(name)) throw new Error(`duplicate-capability-boundary:${name}`);
    contracts.set(name, boundary);
  }
export function capabilityBoundary(tool: OpenToolDefinition) {
  const boundary = contracts.get(tool.name);
  if (!boundary) throw new Error(`missing-capability-boundary:${tool.name}`);
  if (tool.mutates !== boundary.effects.length > 0 && !boundary.receiptOnly)
    throw new Error(`capability-mutation-boundary-mismatch:${tool.name}`);
  return {
    version: CAPABILITY_BOUNDARY_VERSION,
    name: tool.name,
    ...boundary,
    governingRules: capabilityRuleIds(tool).map((id) => {
      const r = SOCIETY_RULES.find((r) => r.id === id)!;
      return { id, source: r.kind, changeAuthority: r.changeAuthority };
    }),
    choosesPurpose: 'resident' as const,
    executionAuthority: 'domain-validated-command' as const,
    automation: 'no-independent-automatic-execution' as const,
  };
}
export function validateCapabilityBoundaries(tools: readonly OpenToolDefinition[]) {
  const all = [...tools];
  // Stage 1 body commands and the Stage 2 city facade are invokable before Wave 2 adds them to the
  // shared catalog; validation still covers them here so a missing declaration fails at startup.
  for (const extra of [
    ...BODY_TOOLS_V1,
    ...TRANSIT_CANCEL_TOOLS_V1,
    ...NEARBY_CAPABILITY_TOOLS_V1,
    ...REVIEW_TOOLS_V1,
    ...HOUSEHOLD_CAPABILITY_TOOLS_V1,
    ...AGREEMENT_TOOLS,
    ...HABIT_TOOLS,
  ])
    if (!all.some((tool) => tool.name === extra.name)) all.push(extra);
  const names = new Set(all.map((t) => t.name));
  if (names.size !== all.length) throw new Error('duplicate-capability-name');
  for (const tool of all) capabilityBoundary(tool);
  // Feature-gated tools are not in the base catalog; they are validated when a town assembles them.
  const featureGated = new Set(['feature.invoke']);
  for (const name of contracts.keys())
    if (!names.has(name) && !featureGated.has(name))
      throw new Error(`orphan-capability-boundary:${name}`);
}

/** Guard adapter separation before durable commit. Does not replace domain event validation. */
export function assertCapabilityEffects(tool: OpenToolDefinition, effects: OpenSocietyEffects) {
  const boundary = capabilityBoundary(tool);
  for (const [key, value] of Object.entries(effects)) {
    if (value === undefined || (Array.isArray(value) && !value.length)) continue;
    if (key === 'experiences') continue;
    if (!boundary.effects.includes(key as EffectFamily))
      throw new Error(`capability-effect-boundary-violation:${tool.name}:${key}`);
  }
  if (
    tool.name.startsWith('resources.') &&
    effects.worldEvents?.some((e) => e.type !== 'ResidentEnterpriseControlCommitted')
  )
    throw new Error(`capability-resource-authority-only:${tool.name}`);
  if (boundary.receiptOnly) {
    const events = [...(effects.informationEvents ?? []), ...(effects.communicationEvents ?? [])];
    const allowed = new Set(['MessageRead', 'GroupMessagesRead', 'PublicationRead']);
    for (const event of events)
      if (!allowed.has(event.type))
        throw new Error(`capability-receipt-boundary-violation:${tool.name}:${event.type}`);
  }
}
