import { HABIT_TOOLS } from './routines/routineCatalog';
import { AGREEMENT_TOOLS } from './agreements/agreementCatalog';
import { AFFORDANCE_TOOLS } from './affordances/affordanceTools';
import type { OpenToolDefinition } from '@aivilization/agent-runtime';
import type { OpenSocietyEffects, OpenSocietyState } from './types';
import { capabilityRuleIds, SOCIETY_RULES } from './ruleDefinitions';
import { residentCapabilityRoute } from './capabilityRoutes';
import { BODY_TOOLS_V1 } from './body/bodyCatalog';
import { TRANSIT_CANCEL_TOOLS_V1 } from './transitCatalog';
import { NEARBY_CAPABILITY_TOOLS_V1 } from './nearby/nearbyCatalog';
import { FOLLOW_CAPABILITY_TOOLS_V1 } from './follow/followCatalog';
import { REVIEW_TOOLS_V1 } from './reviews/reviewTools';
import { CITY_APP_CAPABILITY_TOOLS_V1 } from './cityApps/cityAppTools';
import { HOUSEHOLD_CAPABILITY_TOOLS_V1 } from './household/householdCatalog';

const CAPABILITY_BOUNDARY_VERSION = 'resident-capability-boundaries-v2';
type EffectFamily = keyof OpenSocietyEffects;
type Meaning = 'world-fact' | 'attributed-claim' | 'consent' | 'authority' | 'interpretation';
type Feature =
  | 'base'
  | 'action-plans'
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
  | 'program-conditions'
  | 'resource-control'
  | 'group-control'
  | 'materials'
  | 'finite-material-sources'
  | 'resident-products'
  | 'premises'
  | 'coordination'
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
  | 'agreements'
  | 'affordances';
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
/** A query that also records how far the reader has looked (public-registries-v1 signposts). */
const looked = (b: Boundary): Boundary => ({
  ...b,
  effects: [...b.effects, 'placeReads'],
  receiptOnly: true,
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
  // [STAGE1-BODY-ANCHOR] Track 1 only: body.* and transit.cancel.
  declare('body.preview body.status', {
    ...query('body/world/society', 'resident-body', ['world-fact']),
    changes:
      'Authorized observation of your own intent, the pure-derived activity stage and the compiled route; a preview commits nothing.',
  }),
  declare('body.plan body.cancel body.stop', {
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
  // [STAGE1-ROUTINES-ANCHOR] Track 3 only: declare routines.* here, with feature
  // 'resident-routines'. Wave 0 leaves this empty.
  //
  // Track 3 ships `ROUTINE_TOOLS_V1` but keeps the live catalog at v89, so these declarations stay
  // out of `declarations` while `ROUTINE_TOOLS` is empty: `validateCapabilityBoundaries()` rejects
  // a declaration with no catalogued tool as an orphan. Wave 2 spreads
  // `ROUTINE_CAPABILITY_DECLARATIONS_V1` (below) into `declarations` in the same change that sets
  // `ROUTINE_TOOLS = ROUTINE_TOOLS_V1` and bumps the catalog to v90.
  //
  // [STAGE2-T1-ANCHOR] Track T1 only: presence, face-to-face talk and following. The live catalog
  // stays v90 (`NEARBY_CAPABILITY_TOOLS`/`FOLLOW_CAPABILITY_TOOLS` empty), so these reviewed
  // boundaries join `all` in `validateCapabilityBoundaries` exactly as the stage 1 body tools do.
  declare(
    'nearby.look',
    query('nearby/information/commerce/world', 'resident-nearby', [
      'world-fact',
      'attributed-claim',
    ]),
  ),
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
  declare('nearby.speech', query('nearby/information', 'resident-nearby', ['attributed-claim'])),
  declare('follow.follow follow.unfollow', {
    domain: 'information/social',
    feature: 'resident-follow',
    records: ['attributed-claim'],
    effects: ['followEdges'],
    participation: 'personal-authorization',
    changes:
      'Only the authenticated resident’s own follow edge and its cursor; the edge is a public fact.',
    neverImplies:
      'Following is not agreement, a recommendation, a subscription to private channels, a claim on anyone’s attention or a change to anyone’s wake time.',
  }),
  declare('follow.list', query('information/social', 'resident-follow', ['attributed-claim'])),
  declare('follow.read', {
    domain: 'information/social',
    feature: 'resident-follow',
    records: ['attributed-claim'],
    effects: ['followEdges'],
    participation: 'personal-authorization',
    changes:
      'Only your own read cursor, over public posts, reviews and replies by the people you follow; it wakes nobody and ranks nothing.',
    neverImplies:
      'No direct message, group message or face-to-face text is included, and reading is not agreement with what was said.',
  }),
  // [STAGE2-T3-ANCHOR] Track T3 only: `attested-reviews-v1`. These tools are invokable before
  // Wave 2 spreads `REVIEW_CAPABILITY_TOOLS_V1` into the shared catalog, exactly as the stage 1
  // body tools were; `validateCapabilityBoundaries` includes `REVIEW_TOOLS_V1` for that reason.
  declare(
    'reviews.list reviews.facts',
    query('information/commerce/governance', 'attested-reviews', [
      'world-fact',
      'attributed-claim',
    ]),
  ),
  declare('reviews.attach reviews.reply orders.review-reply', {
    ...claim('information/commerce/governance', 'attested-reviews', ['reviewEvents']),
    records: ['attributed-claim', 'world-fact'],
    changes:
      'One attributed review, in the author’s own words and with their optional 1-5 stars, attached only to a fact the one FactRef resolver says this viewer may review; or the reviewed party’s one public reply.',
    neverImplies:
      'No money, goods, obligation, verdict, edit or second record moves; no average, score, rank or recommendation is made; a fact’s private fields never enter the projection.',
  }),
  // [STAGE2-T4-ANCHOR] Track T4 only: declare the six `city.*` facade entries here with feature
  // 'city-ledgers'. An act alias routes to an existing command and is not declared twice.
  declare('city.query', {
    ...looked(
      query('economy/commerce/information/governance/society', 'city-ledgers', [
        'world-fact',
        'attributed-claim',
        'authority',
      ]),
    ),
    changes:
      'Authorized observation of one app view: public facts and per-band review counts, newest first by time then ID, with the total and page positions counted on the committed revision.',
    neverImplies:
      'Reading is not agreement, does not reveal another party’s private facts, and never produces an average, score, ranking or recommendation.',
  }),
  declare('city.act', {
    ...resource('economy/commerce/information/governance/society/credit', 'city-ledgers'),
    records: ['world-fact', 'attributed-claim'],
    changes:
      'The exact existing capability the catalogue entry names, under the authenticated caller’s identity: the facade rewrites the request before dispatch, so checks, events and state are the same as the old path.',
    neverImplies:
      'No second implementation, no new money, title, permission or authority, and no operation the underlying capability would refuse.',
  }),
  declare('city.review', {
    ...claim('information', 'attested-reviews', ['reviewEvents']),
    changes:
      'One review attached to one existing verified fact, or one reply by the reviewed party, in the single shared review record; the text is the author’s own words and stars are the author’s own.',
    neverImplies:
      'No second copy, no fact is created or changed, no average, score, ranking or recommendation, and no eligibility the fact resolver would refuse.',
  }),
  // [STAGE2-T5-ANCHOR] Track T5 only: declare `household.*` here with feature 'household' when its
  // tools land.
  declare(
    'principals.list principals.read',
    query('authority/materials/premises/mobility/services/world', 'resource-principals', [
      'world-fact',
      'authority',
    ]),
  ),
  declare(
    'principals.control principals.operate',
    resource('authority/materials/premises/mobility/services/world', 'resource-principals'),
  ),
  declare(
    'governance.housing',
    query('governance/society/world', 'public-housing', ['world-fact', 'authority']),
  ),
  declare(
    'housing.occupancy',
    query('society/world', 'housing-occupancy', ['world-fact', 'authority']),
  ),
  declare('housing.leave', {
    ...resource('society/world', 'housing-occupancy'),
    changes:
      'Only the authenticated resident releases their exact registered home. Physical location, contracts, debts, deposits and personal standard remain unchanged.',
  }),
  declare('housing.standard', query('society/world', 'housing-choice', ['world-fact'])),
  declare('housing.lower', {
    ...resource('society/world', 'housing-choice'),
    changes:
      'Only the authenticated resident selects a lower supported personal service standard. Existing debt, assets, body, residence, jobs and private contracts remain unchanged.',
  }),
  declare(
    'governance.employment',
    query('governance/society/world', 'public-employment', ['world-fact', 'authority']),
  ),
  declare(
    'governance.list',
    looked(
      query('governance/world', 'public-governance', [
        'world-fact',
        'attributed-claim',
        'consent',
        'authority',
      ]),
    ),
  ),
  declare(
    'governance.status governance.read governance.votes governance.objections',
    query('governance/world', 'public-governance', [
      'world-fact',
      'attributed-claim',
      'consent',
      'authority',
    ]),
  ),
  declare(
    'governance.propose governance.vote governance.close governance.withdraw governance.execute governance.object',
    {
      ...authority('governance/world/society', 'public-governance', ['worldEvents']),
      records: ['attributed-claim', 'consent', 'authority', 'world-fact'],
      changes:
        'Explicit public jurisdiction, exact original proposal, independently attributed ballots, and atomically enacted approved policy (where granted, public relief terms the code then pays from existing treasury money at each daily boundary), procedure or, where granted, one whole balanced payment of existing public money.',
      neverImplies:
        'No private group becomes a government; approval is not truth, arbitrary policy permission, new physical rules, retroactive history changes or invented public money.',
    },
  ),
  declare(
    'governance.offices',
    looked(
      query('governance/world', 'public-offices', ['world-fact', 'attributed-claim', 'authority']),
    ),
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
  declare(
    'courts.cases courts.read',
    query('governance/commerce', 'courts', ['world-fact', 'attributed-claim', 'authority']),
  ),
  declare('courts.file courts.answer', {
    ...claim('governance/commerce', 'courts', ['worldEvents']),
    records: ['attributed-claim', 'world-fact'],
    changes:
      'A case linking a real commerce record you are a party to, with your claim in your own words and the filing fee moved to the treasury; or your one answer to a case against you.',
    neverImplies:
      'A claim or answer is not a finding: it moves no escrow, creates no debt and decides nothing; only a ruling does.',
  }),
  declare('courts.rule', {
    ...authority('governance/commerce/world', 'courts', ['worldEvents']),
    records: ['authority', 'world-fact'],
    changes:
      'The elected judge rules on a pending case they are not a party to, within enforceable remedies (divide escrow held now, a payment capped by the court maximum and by what the payer has, or dismiss), executed at once as a public office act.',
    neverImplies:
      'A ruling creates no debt (a shortfall is recorded, not owed), no money and no other power; residents can reverse the act, which returns nothing already moved.',
  }),
  declare('city.mine', {
    ...query('society/governance/enterprise', 'base', ['world-fact', 'authority']),
    changes:
      'Authorized observation of the caller’s own roles: seats, offices, bank seats, charter grants and enterprises, from committed facts.',
    neverImplies:
      'Listing a role grants nothing new and checks nothing in advance: every operation is still decided on its own call.',
  }),
  declare(
    'history.list',
    looked(query('governance/world/society', 'town-archive', ['world-fact'])),
  ),

  declare(
    'sites.list sites.read construction.plan construction.list construction.read premises.list premises.read materials.list materials.read',
    query('premises/materials/world', 'premises', ['world-fact', 'authority', 'attributed-claim']),
  ),
  declare(
    'construction.start construction.leave premises.collect-salvage',
    physical('premises/world', 'premises', ['worldEvents']),
  ),
  declare(
    'construction.create construction.cancel construction.finish premises.configure premises.close premises.reopen premises.offer premises.accept premises.cancel-offer materials.reserve materials.withdraw',
    resource('premises/materials/world', 'premises'),
  ),

  declare(
    'stocks.list stocks.read stocks.ledger production.list production.read production.recipes',
    query('materials/world', 'materials', ['world-fact', 'authority', 'attributed-claim']),
  ),
  declare(
    'stocks.create stocks.deposit stocks.withdraw',
    physical('materials/world', 'materials', ['worldEvents']),
  ),
  declare(
    'stocks.configure stocks.offer stocks.accept stocks.cancel-offer stocks.settle stocks.close',
    resource('materials/world', 'materials'),
  ),
  declare('production.start production.leave', {
    ...physical('materials/society/enterprise/economy/world', 'materials', ['worldEvents']),
    changes:
      'Actual personal production and, only under explicit employer authorization, personal earned wage debt/payment from the same work receipts.',
    neverImplies:
      'No second body reservation or effort charge, invented output, forced participation, automatic stock ownership transfer, or wages for unperformed time.',
  }),
  declare(
    'sources.list sources.read',
    query('materials/world', 'finite-material-sources', ['world-fact', 'authority']),
  ),
  declare('production.gather', resource('materials/enterprise/world', 'finite-material-sources')),
  declare(
    'production.products',
    query('materials/world', 'resident-products', ['world-fact', 'attributed-claim']),
  ),
  declare('production.define', {
    ...resource('materials/world', 'resident-products'),
    records: ['world-fact'],
    changes:
      'A public, immutable product definition under its author: a recipe over existing goods whose effects per unit are derived from its inputs by the public rule.',
    neverImplies:
      'No goods, money, licence, ownership of who may make it, or effect beyond what the inputs supply; the name and description change nothing.',
  }),
  declare('production.create production.cancel', {
    ...resource('materials/enterprise/world', 'materials'),
    changes:
      'Exact material task and resource authorization; an explicit employer may bind real contracted workers and its wage funding to the task.',
    neverImplies:
      'A task, employer name or payment is not actual attendance, completed output or transfer of stock ownership. Each worker starts personally.',
  }),

  declare(
    'programs.check',
    query('collaboration/conditions', 'program-conditions', [
      'world-fact',
      'attributed-claim',
      'interpretation',
      'authority',
    ]),
  ),
  declare(
    'funds.list funds.read funds.ledger',
    query('economy/common-accounts', 'common-accounts', ['world-fact', 'authority']),
  ),
  declare('funds.open funds.contribute', resource('economy/common-accounts', 'common-accounts')),
  declare('collectives.execute', {
    ...authority('collaboration/world-common-resources', 'collectives', [
      'collectiveEvents',
      'worldEvents',
      'informationEvents',
      'sharedRecordsEvents',
      'communicationEvents',
    ]),
    records: ['authority', 'world-fact'],
    changes:
      'Execute only the exact passed amendment or supported owned-resource action, atomically consuming its finite authority proof.',
  }),
  declare(
    'collectives.list collectives.read collectives.history collectives.decisions collectives.decision',
    query('collaboration/collectives', 'collectives', ['authority', 'consent', 'attributed-claim']),
  ),
  declare(
    'collectives.create collectives.respond collectives.withdraw collectives.leave collectives.propose collectives.vote collectives.decide collectives.join',
    authority('collaboration/collectives', 'collectives', ['collectiveEvents']),
  ),
  declare('collectives.apply', {
    ...claim('collaboration/collectives', 'public-registries', ['collectiveEvents']),
    changes:
      'Your own application text to one listed association, addressed to its voters; a new text replaces yours.',
    neverImplies:
      'No membership, vote, obligation or claim on its resources: admission is still the members’ amendment and your own join.',
  }),
  declare(
    'collectives.applications',
    query('collaboration/collectives', 'public-registries', ['attributed-claim']),
  ),
  declare(
    'collectives.directory orders.registry',
    looked(
      query('collaboration/commerce/credit', 'public-registries', [
        'world-fact',
        'attributed-claim',
      ]),
    ),
  ),
  declare(
    'rules.list rules.read rules.capabilities rules.capability',
    query('integration', 'base', ['world-fact']),
  ),
  declare('world.observe', query('world', 'base', ['world-fact'])),
  declare('memory.search memory.read', query('memory', 'base', ['world-fact', 'attributed-claim'])),
  declare('cognition.list', query('memory', 'base', ['interpretation'])),
  declare('cognition.update', {
    ...claim('memory', 'base', ['cognitiveEvents']),
    records: ['interpretation'],
    changes:
      'Only this resident personal interpretations and goals; cited experiences remain separate.',
  }),
  declare('files.index', looked(query('information', 'base', ['attributed-claim', 'authority']))),
  declare(
    'files.read files.list files.search files.history spaces.list messages.list',
    query('information', 'base', ['attributed-claim', 'authority']),
  ),
  declare('spaces.create', authority('information', 'base', ['informationEvents'])),
  declare(
    'files.create files.update files.delete',
    claim('information', 'base', ['informationEvents']),
  ),
  declare('messages.send', claim('information', 'base', ['informationEvents', 'residents'])),
  declare('messages.read', {
    ...query('information', 'base', ['attributed-claim']),
    effects: ['informationEvents', 'residents'],
    receiptOnly: true,
  }),
  declare('schedule.list', query('scheduling', 'base', ['world-fact'])),
  declare('feature.invoke', {
    ...authority('world', 'base', [
      'worldEvents',
      'agreementEvents',
      'interruptPreferences',
      'appointments',
    ]),
    changes:
      "The enabled mechanism performs its own ordinary command (a pledge, a lease, a directive, a reservation, a sleep exception list …) with that mechanism's balances, assets and facts. A two-party act proposes an agreement to the other party and runs only when they accept it.",
    neverImplies:
      "An enabled-catalog entry is not permission: the mechanism re-checks its own policy, the caller's identity, location, resources and authorization.",
  }),
  declare(
    'agreements.list agreements.read',
    query('agreements', 'agreements', ['consent', 'world-fact']),
  ),
  declare('agreements.propose agreements.withdraw cases.answer cases.withdraw', {
    ...authority('agreements', 'agreements', ['agreementEvents']),
    changes:
      'Your own offer, its withdrawal, or your own words in a case; nothing moves until the other party accepts.',
  }),
  declare('agreements.respond obligations.settle obligations.release cases.file cases.rule', {
    ...authority('agreements', 'agreements', ['agreementEvents', 'worldEvents']),
    changes:
      "Accepting settles the immediate legs through the town's own commands (money, goods in person, the institution's own act) and records the rest as obligations; meeting, releasing or judging an obligation moves only the money the terms or the ruling name, up to what the payer holds.",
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
  declare('affordances.look', query('affordances', 'affordances', ['world-fact', 'consent'])),
  declare('affordances.do', {
    ...authority('affordances', 'affordances', ['worldEvents']),
    changes:
      'Nothing of its own: the handle is rewritten into the capability it names before the call is journalled, and that capability decides.',
  }),
  declare('schedule.wait schedule.configure', {
    ...authority('scheduling', 'base', ['residents', 'turns']),
    changes: 'Your own next opportunity or waiting state; does not itself advance simulation time.',
  }),
  declare('schedule.remind schedule.cancel', authority('scheduling', 'base', ['reminders'])),
  declare('schedule.plan schedule.plan-cancel', {
    ...authority('scheduling', 'action-plans', ['residents']),
    changes:
      'Only your own queued actions, written as town command lines or typed {tool, arguments} calls; each step later runs as your ordinary authorized command and can be refused.',
  }),
  declare(
    'notifications.settings groups.list groups.invitations groups.members blocks.list',
    query('information', 'communication', ['authority', 'consent']),
  ),
  declare('groups.messages', {
    ...query('information', 'communication', ['attributed-claim']),
    effects: ['communicationEvents', 'placeReads'],
    receiptOnly: true,
  }),
  declare(
    'groups.create groups.invite groups.join-request groups.accept groups.reject groups.transfer groups.leave groups.close blocks.add blocks.remove notifications.configure',
    authority('information', 'communication', ['communicationEvents']),
  ),
  declare(
    'groups.withdraw-request groups.withdraw-invitation',
    authority('information', 'group-control', ['communicationEvents']),
  ),
  declare('groups.send', claim('information', 'communication', ['communicationEvents'])),
  declare(
    'proposals.list proposals.read proposals.history commitments.list commitments.read',
    query('collaboration', 'collaboration', ['attributed-claim', 'consent']),
  ),
  declare(
    'proposals.create proposals.revise proposals.respond proposals.withdraw',
    authority('collaboration', 'collaboration', ['collaborationEvents']),
  ),
  declare('commitments.declare', claim('collaboration', 'collaboration', ['collaborationEvents'])),
  declare(
    'offers.list offers.read orders.list orders.read payments.list payments.read deposits.list deposits.read market.compare',
    query('commerce', 'commerce', ['world-fact', 'attributed-claim', 'consent']),
  ),
  declare(
    'offers.publish offers.restock offers.withdraw orders.create orders.buy-now orders.accept orders.pay orders.confirm orders.cancel orders.refund orders.propose-settlement orders.respond-settlement payments.transfer payments.request payments.pay payments.cancel deposits.lock deposits.release deposits.settle',
    resource('commerce', 'commerce'),
  ),
  declare(
    'offers.storefront orders.reviews',
    looked(query('commerce', 'market-street', ['world-fact', 'attributed-claim'])),
  ),
  declare('orders.review orders.reply', {
    // market-street-v1 writes world events; attested-reviews-v1 writes the unified review store.
    ...claim('commerce', 'market-street', ['worldEvents', 'reviewEvents']),
    changes:
      'Your own public words about one completed order you bought (with your own stars), or your one reply to a review of your sale; it names the order and its register line.',
    neverImplies:
      'No money, goods, refund, obligation or verdict moves; no score, average or ranking is made from it.',
  }),
  declare('orders.dispute', {
    ...resource('commerce', 'commerce'),
    records: ['attributed-claim'],
    changes:
      'A signed dispute and the domain-defined suspension of settlement; no automatic verdict.',
  }),
  declare('orders.deliver', {
    ...physical('commerce', 'commerce', ['worldEvents']),
    records: ['world-fact', 'attributed-claim'],
    changes:
      'Real co-located goods delivery, or an attributed service delivery statement under its order protocol.',
  }),
  declare(
    'parcels.quote parcels.list',
    query('society/commerce/world', 'logistics', ['world-fact', 'attributed-claim']),
  ),
  declare('parcels.send parcels.collect', {
    ...physical('society/commerce/materials/world', 'logistics', ['worldEvents']),
    changes:
      'Present and idle at a pickup point: your goods (or a shipped order’s, or a stock’s you may withdraw from) into custody in a parcel for a named recipient, with the fee you pay to the treasury under the terms in force; or a parcel that waits for you, there, into your hands (a shipped order is then delivered).',
    neverImplies:
      'Sending is not the recipient accepting anything or an order being confirmed; a note has no effect; nobody carries goods anywhere else; uncollected goods go back to their sender, never to the treasury or the code.',
  }),
  declare('housing.list', query('society', 'base', ['world-fact', 'attributed-claim'])),
  declare(
    'registers.list registers.read',
    query('information/shared-records', 'records', ['authority']),
  ),
  declare(
    'records.list records.read records.history',
    query('information/shared-records', 'records', ['attributed-claim']),
  ),
  declare(
    'registers.create registers.configure registers.nominate registers.accept',
    authority('information/shared-records', 'records', ['sharedRecordsEvents']),
  ),
  declare(
    'records.put records.append records.delete',
    claim('information/shared-records', 'records', ['sharedRecordsEvents']),
  ),
  declare(
    'programs.list programs.read programs.history mandates.list mandates.read programs.schedules programs.runs',
    query('collaboration/programs', 'coordination', [
      'attributed-claim',
      'authority',
      'world-fact',
    ]),
  ),
  declare(
    'resources.list resources.read',
    query('authority/information/services/enterprise', 'resource-control', ['authority']),
  ),
  declare(
    'resources.offer resources.accept resources.cancel resources.manage',
    authority('authority/information/services/enterprise', 'resource-control', [
      'worldEvents',
      'informationEvents',
      'sharedRecordsEvents',
      'communicationEvents',
    ]),
  ),
  declare('programs.publish programs.revise programs.disable', {
    ...claim('collaboration/programs', 'coordination', ['coordinationEvents']),
    changes:
      'An exact procedure definition or its availability. Publishing or revising grants no resource authority.',
  }),
  declare(
    'mandates.grant mandates.revoke programs.schedule programs.cancel',
    authority('collaboration/programs', 'coordination', ['coordinationEvents']),
  ),
  declare('programs.run', {
    ...authority('collaboration/programs', 'coordination', [
      'coordinationEvents',
      'sharedRecordsEvents',
      'informationEvents',
      'worldEvents',
      'residents',
      'communicationEvents',
      'effectOrder',
    ]),
    records: ['world-fact', 'attributed-claim'],
    changes:
      'Only the fixed approved steps under independently valid mandates, atomically; failed execution has an attributed record.',
  }),
  declare('transit.departures', query('society/world', 'public-transit', ['world-fact'])),
  declare('transit.ride', {
    ...physical('society/world/economy', 'public-transit', ['worldEvents']),
    changes:
      'At a stop: the fare into escrow and the rider time reserved through the wait and the ride on the first departure with a free seat; boarding, arrival, or cancellation with refund happen at the departure under the terms then in force.',
  }),
  declare(
    'world.move world.eat world.consume world.sleep world.stop_rest world.stop_study world.stop_work world.doctor world.study world.work world.produce world.give world.build_housing world.choose_residence',
    physical('world/society/economy', 'base', ['worldEvents', 'residents']),
  ),
  declare(
    'world.claim_wage world.trade world.apply_job world.found_enterprise world.join_enterprise world.leave_enterprise world.layoff_employee world.fund_enterprise world.close_enterprise world.post_job world.deposit world.withdraw world.borrow world.repay_loan world.export world.import world.upgrade_home world.apply_exam',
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
  declare(
    'routines.list',
    query('scheduling/routines', 'resident-routines', ['authority', 'world-fact']),
  ),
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
  declare('routines.reflection', {
    ...authority('scheduling/routines', 'resident-routines', ['residents']),
    records: ['authority', 'world-fact'],
    changes:
      'Only the authenticated resident’s own daily reflection minute inside the attention hook; the hook still owns deduplication and delivery.',
    neverImplies:
      'Setting a reflection time starts no activity, wakes nobody and grants no authority over another resident’s attention.',
  }),
];
/**
 * Track T5's reviewed boundaries (`household-registry-v1`). Wave 1 keeps `HOUSEHOLD_TOOLS` empty,
 * so these are exported for Wave 2 to spread into `declarations` with catalog v91. The runtime
 * dispatch already dispatches `household.*` behind the policy, and validation includes the tools
 * below so an unknown command or a missing boundary fails at startup, not in a live call.
 */
type HouseholdCapabilityDeclaration = Declaration;
const HOUSEHOLD_CAPABILITY_DECLARATIONS_V1: readonly HouseholdCapabilityDeclaration[] = [
  declare('household.relations household.agreements', {
    ...query('household/registry', 'household', ['world-fact']),
    changes:
      'Only the caller’s own agreement details; registered partnership and kin membership is a verifiable fact, while amounts and care details stay with the members.',
  }),
  declare('household.propose household.accept household.withdraw household.end', {
    ...authority('household/registry', 'household', ['householdEvents', 'worldEvents']),
    changes:
      'One member’s proposal, the named counterpart’s acceptance of its exact revision, or either member’s unilateral end. An end settles any period already due first, then records which dependent agreements terminate; nothing else changes automatically.',
    neverImplies:
      'No automatic link, match, affection score, or consent to a later revision; a proposal alone changes no relationship.',
  }),
  declare('household.agree household.sign household.revoke', {
    ...authority('household/registry', 'household', ['householdEvents', 'worldEvents']),
    changes:
      'The signed terms of one active cost share, care arrangement or bounded payment limit between the named members; it activates only when every member has signed. Ending an agreement settles what already fell due first and stops future periods.',
    neverImplies:
      'No payment beyond the written share or cap, no authority over another member’s body or choices, and no automatic household link.',
  }),
  declare('household.will', {
    ...authority('household/registry/world', 'household', ['worldEvents']),
    changes:
      'Only the authenticated owner’s own succession instruction: a personal-cash gift, its revise/withdraw at an exact revision, or an independent executor/beneficiary response. Cash is paid first at death up to its written maximum.',
    neverImplies:
      'No consent for the other parties, no transfer before death, no ownership change while alive, and no cash in a town without the household settlement path.',
  }),
  declare('household.care', {
    ...resource('household/economy/services', 'household'),
    effects: ['worldEvents', 'householdEvents'],
    changes:
      'Only the caller’s own money, voluntarily advanced for a registered family member and clamped to any signed payment-limit cap; the existing medical-treatment transfer records it.',
    neverImplies:
      'No automatic care, no doctor or diagnosis decision by code, no payment over the cap, and no access to another resident’s account.',
  }),
];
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
const delegated = new Set(['payments.transfer', 'records.put', 'records.append', 'messages.send']);

export function capabilityBoundary(tool: OpenToolDefinition) {
  const boundary = contracts.get(tool.name);
  if (!boundary) throw new Error(`missing-capability-boundary:${tool.name}`);
  if (tool.mutates !== boundary.effects.length > 0 && !boundary.receiptOnly)
    throw new Error(`capability-mutation-boundary-mismatch:${tool.name}`);
  return {
    version: CAPABILITY_BOUNDARY_VERSION,
    name: tool.name,
    cli: `town ${residentCapabilityRoute(tool.name)}`,
    ...boundary,
    governingRules: capabilityRuleIds(tool).map((id) => {
      const r = SOCIETY_RULES.find((r) => r.id === id)!;
      return { id, source: r.kind, changeAuthority: r.changeAuthority };
    }),
    choosesPurpose: 'resident' as const,
    executionAuthority: 'domain-validated-command' as const,
    delegation: delegated.has(tool.name)
      ? ('exact-version-limited-mandate' as const)
      : ('not-enabled' as const),
    automation:
      tool.name === 'programs.run'
        ? ('explicit-bounded-program-schedule' as const)
        : ('no-independent-automatic-execution' as const),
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
    ...FOLLOW_CAPABILITY_TOOLS_V1,
    ...REVIEW_TOOLS_V1,
    ...CITY_APP_CAPABILITY_TOOLS_V1,
    ...HOUSEHOLD_CAPABILITY_TOOLS_V1,
    ...AGREEMENT_TOOLS,
    ...AFFORDANCE_TOOLS,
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
export function boundaryAvailability(tool: OpenToolDefinition, state: OpenSocietyState) {
  const { feature } = capabilityBoundary(tool);
  const enabled: Record<Feature, boolean> = {
    base: true,
    'action-plans': !!state.actionPlans,
    'public-housing': !!state.world.publicHousing,
    'housing-occupancy': !!state.world.housingOccupancy,
    'resource-principals': !!state.world.materials?.resourcePrincipals,
    'housing-choice': !!state.world.housingChoice,
    'public-employment': !!state.world.publicEmployment,
    'public-governance': !!state.world.publicGovernance,
    'public-offices': !!state.world.publicGovernance?.authority.offices,
    communication: !!state.communication,
    collaboration: !!state.collaboration,
    commerce: !!state.world.residentCommerce,
    records: !!state.sharedRecords,
    collectives: !!state.collectives,
    'common-accounts': !!state.world.commonAccounts,
    'resource-control': !!state.resourceControlPolicy,
    materials: !!state.world.materials,
    'finite-material-sources': !!state.world.materials?.extraction,
    'resident-products': !!state.world.materials?.products,
    premises: !!state.world.premises,
    'group-control': !!state.communication?.groupControlPolicy,
    'program-conditions': !!state.coordination?.conditionsPolicy,
    coordination: !!state.coordination,
    'public-registries': !!state.publicRegistries,
    'market-street': !!state.world.residentCommerce?.market,
    'public-transit': !!state.world.publicTransit,
    logistics: !!state.world.residentLogistics,
    courts: !!state.world.publicCourts,
    'town-archive': !!state.townArchive,
    'resident-body': !!state.body,
    'resident-routines': !!state.routines,
    'resident-nearby': !!state.nearby,
    'resident-mood': !!state.mood,
    'city-ledgers': !!state.cityLedgers,
    'attested-reviews': !!state.attestedReviews,
    'resident-follow': !!state.follow,
    household: !!state.household,
    agreements: !!state.agreements,
    affordances: !!state.affordanceMenu,
  };
  return {
    feature,
    adapterEnabled: enabled[feature],
    authorization: 'checked-on-each-call',
    note: 'Adapter availability does not guarantee permission, domain policy activation, sufficient resources, correct location or successful execution.',
  };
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
