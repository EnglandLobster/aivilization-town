/**
 * The shared resident entry for enabled W1/W2a mechanisms (integration wiring).
 *
 * It is not part of the baseline catalog and not a general fragment tool: the runtime appends it
 * only when the town enabled at least one mechanism, so a v0 town's tool table stays exactly the
 * baseline. It is an ordinary tree operation, not a direct function tool.
 */
import type { OpenToolDefinition } from '@aivilization/agent-runtime';
import { tool, text } from './capabilitySchema';
import { W3_FEATURE_OPERATIONS } from './w3OperationCatalog';
import { INDUSTRY_FEATURE_OPERATIONS } from './industryOperationCatalog';
import { SERVICE_FEATURE_OPERATIONS } from './serviceOperationCatalog';
import { DEMAND_CALL_FEATURE_OPERATIONS } from './demandCallOperationCatalog';
import { INDUSTRY_FACTORY_FEATURE_OPERATIONS } from './industryFactoryOperationCatalog';
import { W4_FEATURE_OPERATIONS } from './w4OperationCatalog';
import { INTER_TOWN_FEATURE_OPERATIONS } from './featureOperations/catalog';

const DESCRIPTION_PREFIX =
  'Invoke an enabled versioned mechanism by operation name. The payload is the mechanism command as a JSON object; availability and permission are checked per call. Operation "list" returns every operation this town enabled, with its payload.';

/** The entry, with its description listing the operations a town enabled (all four when none). */
export function featureCommandToolFor(enabled: readonly string[]): OpenToolDefinition {
  const operations = featureOperationNames(enabled).join(' | ');
  return tool(
    'feature.invoke',
    `${DESCRIPTION_PREFIX} Operations: ${operations}.`,
    true,
    {
      operation: text(`Mechanism operation: list | ${operations}`, 96),
      payload: text('The operation command as a JSON object', 4000),
    },
    ['operation'],
  );
}

export type FeatureOperation = {
  readonly name: string;
  /** The W1–W4 feature key (or commercial-freedom key) that enables this operation. */
  readonly feature: string;
  readonly description: string;
  /** The payload fields, as a resident writes them (W2b operations; absent: see the mechanism). */
  readonly payload?: string;
};

const w2bOperation = (
  name: string,
  feature: string,
  description: string,
  payload: string,
): FeatureOperation => ({ name, feature, description, payload });

/**
 * Every operation the shared entry knows, with the mechanism that enables it. The runtime uses
 * this both for dispatch and for the per-town `features.operations` context the resident CLI
 * reads, so a town sees exactly what it enabled and a v0 town sees nothing.
 */
export const FEATURE_OPERATIONS: readonly FeatureOperation[] = [
  { name: 'lease.sign', feature: 'land-tenure-v1', description: 'Sign or grant a land lease.' },
  {
    name: 'report.period',
    feature: 'enterprise-pnl-v1',
    description: 'Close and read a report period.',
  },
  {
    name: 'attributes.reveal',
    feature: 'attribute-space-v1',
    description: 'Inspect a batch and reveal its hidden attributes.',
  },
  { name: 'charter.grant', feature: 'charter-kernel-v1', description: 'Issue a charter grant.' },
  {
    name: 'built-stock.complete',
    feature: 'built-stock-v1',
    description: 'Complete a built-stock process.',
  },
  {
    name: 'birth.agree',
    feature: 'life-course-v2',
    description: "Start a pregnancy with both partners' consent.",
  },
  {
    name: 'skill.practice',
    feature: 'skill-tiers-v2',
    description: 'Record practice hours toward a five-tier certificate.',
  },
  {
    name: 'skill.apprenticeship',
    feature: 'skill-tiers-v2',
    description: 'Agree an apprenticeship with a master.',
  },
  {
    name: 'skill.training',
    feature: 'skill-tiers-v2',
    description: 'Complete a vocational classroom session.',
  },
  {
    name: 'partnership.form',
    feature: 'partnership-v1',
    description: 'Form a partnership under the charter.',
  },
  {
    name: 'partnership.distribute',
    feature: 'partnership-v1',
    description: 'Distribute partnership surplus by shares.',
  },
  {
    name: 'presence.reserve',
    feature: 'presence-service-v2',
    description: 'Reserve a presence service slot.',
  },
  {
    name: 'presence.release',
    feature: 'presence-service-v2',
    description: 'Release your presence reservation.',
  },
  {
    name: 'durable.repair',
    feature: 'household-durables-v1',
    description: 'Repair one of your household durables.',
  },
  {
    name: 'interrupt.preferences',
    feature: 'interrupt-filter-v1',
    description: 'Read or change your sleep-wake exception list.',
  },
  {
    name: 'utility.connect',
    feature: 'utility-network-v1',
    description: 'Open or read a utility network connection.',
  },
  {
    name: 'waste.collect',
    feature: 'waste-stock-v1',
    description: 'Collect or process waste at a place.',
  },
  // W2b (integration): every resident act of the 19 keys and the commercial-freedom pair.
  w2bOperation(
    'insurance.buy',
    'outside-insurance-v1',
    'Buy outside insurance cover; the premium leaves town through the port.',
    '{"replacementValue": number, "termDays"?: 1..365, "deductible"?: number, "subjectId"?: text}',
  ),
  w2bOperation(
    'insurance.claim',
    'outside-insurance-v1',
    'Claim on your policy, citing committed loss facts; a refusal is committed too.',
    '{"policyId": text, "lossFactIds": [text], "claimedAmount": number}',
  ),
  w2bOperation(
    'attestation.issue',
    'attestations-v1',
    'Sign a statement about someone; a negative one must cite a committed fact.',
    '{"subjectId": text, "polarity": "positive"|"negative"|"neutral", "text"?: text, "factRefs"?: [text], "caseIds"?: [text]}',
  ),
  w2bOperation(
    'attestation.reply',
    'attestations-v1',
    'Reply once to a statement about you.',
    '{"attestationId": text, "text": text}',
  ),
  w2bOperation(
    'attestation.revoke',
    'attestations-v1',
    'Revoke a statement you signed; the revocation is permanent.',
    '{"attestationId": text}',
  ),
  w2bOperation(
    'commons.license',
    'metered-access-v1',
    'Take a metered licence to harvest a commons parcel.',
    '{"parcelId"?: text, "quota"?: number}',
  ),
  w2bOperation(
    'commons.harvest',
    'regenerating-stock-v1',
    'Harvest a commons stock under your licence; the stock regrows by its law, and collapses below its critical level.',
    '{"parcelId"?: text, "effort"?: hours}',
  ),
  w2bOperation(
    'commons.survey',
    'regenerating-stock-v1',
    'Survey a commons stock; the reading is yours to keep private or publish.',
    '{"parcelId"?: text, "visibility"?: "private"|"public"}',
  ),
  w2bOperation(
    'market.stall',
    'market-calendar-v1',
    'Take a temporary stall at a market place on a market day; the stall fee goes to the town treasury and the pass lasts until the next town midnight.',
    '{"placeId"?: text}',
  ),
  w2bOperation(
    'research.start',
    'research-trials-v1',
    'Start a production trial: a recipe law, a technique and substituted inputs you hold.',
    '{"parentArtifactId": text, "lawId": text, "substitutions": [{"commodity": text, "quantity": number}], "technique"?: {"technique": number}}',
  ),
  w2bOperation(
    'research.complete',
    'research-trials-v1',
    'Complete your trial: the inputs are used and the output enters your stock.',
    '{"trialId": text, "quantity"?: number}',
  ),
  w2bOperation(
    'invention.register',
    'invention-registry-v1',
    'Register the variant your completed trial proved; the fee goes to the town.',
    '{"trialId": text, "secrecy"?: "public"|"secret"}',
  ),
  w2bOperation(
    'knowledge.teach',
    'knowledge-transfer-v1',
    'Teach a registered variant you hold; both sides call with the same terms.',
    '{"artifactId": text, "counterpartyId": text, "fee"?: number}',
  ),
  w2bOperation(
    'knowledge.license',
    'knowledge-transfer-v1',
    'License an exact copy of a variant you hold; both sides call with the same terms.',
    '{"artifactId": text, "counterpartyId": text, "fee"?: number}',
  ),
  w2bOperation(
    'contacts.exchange',
    'contact-book-v1',
    'Give the person in front of you your contact; they give theirs by their own call. With noticeId instead: take down the contact a notice where you are gives.',
    '{"otherId": text} | {"noticeId": text}',
  ),
  w2bOperation('contacts.list', 'contact-book-v1', 'Read your own contact book.', '{}'),
  w2bOperation(
    'introduction.propose',
    'introductions-v1',
    'Introduce two of your contacts to each other.',
    '{"partyIds": [text, text], "factRefs"?: [text]}',
  ),
  w2bOperation(
    'introduction.accept',
    'introductions-v1',
    'Accept an introduction; it takes effect when both parties accept.',
    '{"introductionId": text}',
  ),
  w2bOperation(
    'notice.post',
    'place-notices-v1',
    'Post a notice at the place you are in; only people present can read it.',
    '{"body": text, "durationHours"?: number, "withContact"?: true}',
  ),
  w2bOperation(
    'notice.withdraw',
    'place-notices-v1',
    'Withdraw a notice at a place you control (or your own at a place nobody controls).',
    '{"noticeId": text}',
  ),
  w2bOperation('notice.read', 'place-notices-v1', 'Read the notices where you are.', '{}'),
  w2bOperation(
    'venue.open',
    'custom-venue-v1',
    'Open a venue of any kind you name on premises you hold; seats follow the floor area.',
    '{"premisesId": text, "serviceLabel": text, "unitPrice": number, "venueId"?: text}',
  ),
  w2bOperation(
    'venue.book',
    'custom-venue-v1',
    'Pay for a seat in a venue for a stay.',
    '{"venueId": text, "stayMinutes"?: number, "seat"?: integer}',
  ),
  w2bOperation(
    'bundle.publish',
    'bundles-v1',
    'Offer any combination of goods you stock plus a free-text service at one price, optionally with a prepaid use-card.',
    '{"items": [{"commodity": text, "quantity": number}], "price": number, "serviceText"?: text, "enterpriseId"?: text, "card"?: {"uses": integer, "price": number, "validDays": number}}',
  ),
  w2bOperation(
    'bundle.buy',
    'bundles-v1',
    'Buy a bundle: the goods come from the seller’s stock and the money goes to the seller.',
    '{"bundleId": text, "quantity"?: integer}',
  ),
  w2bOperation(
    'card.buy',
    'bundles-v1',
    'Buy the prepaid use-card a bundle offers; you pay now and redeem later.',
    '{"bundleId": text}',
  ),
  w2bOperation(
    'card.redeem',
    'bundles-v1',
    'Use your card: each use delivers the bundle’s goods.',
    '{"cardId": text, "uses"?: integer}',
  ),
  w2bOperation(
    'card.refund',
    'bundles-v1',
    'As the seller, refund the unused remainder of a card you sold.',
    '{"cardId": text}',
  ),
  w2bOperation(
    'activity.open',
    'gathering-v1',
    'Schedule a social activity (free or a small-stake card table) at the place you are standing in.',
    '{"title": text, "gatheringId"?: text, "placeId"?: text, "startsAt"?: number, "durationMs"?: number, "endsAt"?: number, "visibility"?: "public"|"invited", "inviteeIds"?: [text], "game"?: {"stakeCents": integer}}',
  ),
  w2bOperation(
    'activity.join',
    'gathering-v1',
    'Join a gathering at its place, reserving your body time until it ends.',
    '{"gatheringId": text}',
  ),
  w2bOperation(
    'activity.attend',
    'gathering-v1',
    'Alias of activity.join: record that you joined a public gathering or one you were invited to.',
    '{"gatheringId"?: text, "activityId"?: text}',
  ),
  w2bOperation(
    'activity.leave',
    'gathering-v1',
    'Leave a gathering early and release the time you reserved.',
    '{"gatheringId": text}',
  ),
  w2bOperation(
    'activity.play',
    'gathering-v1',
    'Settle the card table you are attending: random draw plus practice decides one winner and the zero-sum result.',
    '{"gatheringId": text}',
  ),
  w2bOperation(
    'activity.link',
    'gathering-v1',
    'As the host, link an agreement, service-order, transfer or other record that paid for the activity.',
    '{"gatheringId"?: text, "activityId"?: text, "kind": "agreement"|"service-order"|"transfer"|"other", "recordId": text}',
  ),
  w2bOperation(
    'activity.cancel',
    'gathering-v1',
    'As the host, cancel a scheduled activity and release attendee body time.',
    '{"gatheringId"?: text, "activityId"?: text}',
  ),
  w2bOperation(
    'activity.read',
    'gathering-v1',
    'Read a public activity or one you host, were invited to, or attended, with linked records.',
    '{"gatheringId"?: text, "activityId"?: text}',
  ),
  // appointments-v1: listed only where the town was founded with the policy.
  w2bOperation(
    'appointment.propose',
    'appointments-v1',
    'Propose a meeting: a kind, a place and a start time, to one to three people. It binds each of them only when they accept it themselves; when it stands, everyone’s body walks there in time.',
    '{"inviteeIds": [text], "kind": "business"|"interview"|"chat"|"errand", "placeId": text, "startAt": "Day N HH:MM"|number, "note"?: text}',
  ),
  w2bOperation(
    'appointment.respond',
    'appointments-v1',
    'Answer an appointment you were invited to: accept or decline (until it starts).',
    '{"appointmentId": text, "answer": "accept"|"decline"}',
  ),
  w2bOperation(
    'appointment.reschedule',
    'appointments-v1',
    'Offer a new time (and optionally place) for an appointment you are in; the old one closes and everyone answers again.',
    '{"appointmentId": text, "startAt": "Day N HH:MM"|number, "placeId"?: text}',
  ),
  w2bOperation(
    'appointment.cancel',
    'appointments-v1',
    'Cancel an appointment you organized (an invitee declines instead).',
    '{"appointmentId": text}',
  ),
  w2bOperation(
    'appointment.list',
    'appointments-v1',
    'Read your appointments: open ones and those that ended this week, with who came.',
    '{}',
  ),
  // W3 (W3.F): the three block tables, listed only where the manifest enabled their keys.
  ...W3_FEATURE_OPERATIONS,
  ...INDUSTRY_FEATURE_OPERATIONS,
  ...SERVICE_FEATURE_OPERATIONS,
  ...DEMAND_CALL_FEATURE_OPERATIONS,
  ...INDUSTRY_FACTORY_FEATURE_OPERATIONS,
  // W4 (Wave 0 seam): the two block catalogs, listed only where the manifest enabled their keys.
  ...W4_FEATURE_OPERATIONS,
  // W5 (Wave 0 seam): the 13 domain-registry names, listed only where the manifest enabled their keys.
  ...INTER_TOWN_FEATURE_OPERATIONS,
];

/**
 * S6: operations the generation-2 unified service order replaced. They remain callable in
 * generation-1 towns (where `service-orders-v1` is off) and are refused by name when it is on.
 */
const SERVICE_ORDER_REPLACED_OPERATIONS: ReadonlySet<string> = new Set([
  'carriage.fleet',
  'carriage.quote',
  'carriage.agree',
  'carriage.deliver',
  'knowledge.teach',
  'knowledge.license',
]);

/** The operations a manifest's enabled W1/W2a keys expose, in registry order. */
export function enabledFeatureOperations(enabled: readonly string[]): readonly FeatureOperation[] {
  const set = new Set(enabled);
  return FEATURE_OPERATIONS.filter(
    (operation) =>
      set.has(operation.feature) &&
      !(set.has('service-orders-v1') && SERVICE_ORDER_REPLACED_OPERATIONS.has(operation.name)),
  );
}

/** The operation names for the tool description, or the baseline four when nothing is enabled. */
export function featureOperationNames(enabled: readonly string[]): readonly string[] {
  const names = enabledFeatureOperations(enabled).map((operation) => operation.name);
  return names.length === 0 ? ['lease.sign', 'report.period', 'attributes.reveal'] : names;
}

import { W2B_INFORMATION_CLAUSE_KEYS, type TownDefinition } from '@aivilization/world';

type FeatureKeySource = {
  readonly townDefinition?: TownDefinition | undefined;
  readonly policy?: {
    readonly bankDistribution?: unknown;
    readonly scaleEngine?: unknown;
    readonly body?: { readonly inputTolerance?: unknown } | object | undefined;
    readonly appointments?: unknown;
  };
};

/** Feature keys derived directly from a town's structured definition (no stored flag arrays). */
export function manifestEnabledFeatures(manifest: FeatureKeySource): readonly string[] {
  const def = manifest.townDefinition;
  const keys: string[] = [];
  if (def?.w1 !== undefined) {
    keys.push(
      'production-process-v2',
      'premises-capacity-v2',
      'land-tenure-v1',
      'outside-port-v3',
      'sector-tax-v1',
    );
    if (def.w1.openingBalanceSheet !== undefined)
      keys.push('enterprise-pnl-v1', 'household-ledger-v1');
  }
  if (def?.w2 !== undefined) {
    keys.push(
      'charter-kernel-v1',
      'built-stock-v1',
      'life-course-v2',
      'partnership-v1',
      'visitors-v1',
      'utility-network-v1',
      'waste-stock-v1',
      'environment-field-v1',
      'sector-tax-v2',
      'interrupt-filter-v1',
    );
  }
  const w2b = def?.w2b;
  if (w2b !== undefined) {
    if (w2b.statistics !== undefined) keys.push('public-statistics-v1');
    if (w2b.hazard !== undefined) keys.push('hazard-physics-v1');
    if (w2b.loss !== undefined) keys.push('loss-facts-v1');
    if (w2b.insurance !== undefined) keys.push('outside-insurance-v1');
    if (w2b.regeneratingStock !== undefined && w2b.naturalStock !== undefined)
      keys.push('regenerating-stock-v1');
    if (w2b.meteredAccess !== undefined) keys.push('metered-access-v1');
    for (const key of W2B_INFORMATION_CLAUSE_KEYS)
      if (w2b.information?.[key] !== undefined) keys.push(key);
    if (w2b.commerce?.customVenue !== undefined) keys.push('custom-venue-v1');
    if (w2b.commerce?.bundles !== undefined) keys.push('bundles-v1');
  }
  const w3 = def?.w3;
  if (w3 !== undefined) {
    if (w3.custody !== undefined) keys.push('court-custody-v1');
    if (w3.insolvency !== undefined) keys.push('insolvency-procedure-v2');
    if (w3.claims !== undefined) keys.push('transferable-claims-v1');
    if (w3.permits !== undefined) keys.push('development-permit-v1');
    if (w3.property !== undefined) keys.push('property-transfer-v1');
    if (w3.districts !== undefined) keys.push('functional-districts-v1');
    if (w3.transit !== undefined) keys.push('cross-district-transit-v1');
    if (w3.diffusion !== undefined) keys.push('field-diffusion-v1');
    if (w3.migrantLabor !== undefined) keys.push('migrant-labor-v1');
    if (w3.naturalization !== undefined) keys.push('naturalization-v1');
    if (Object.keys(w3).length > 0) keys.push('live-cadences-v1');
  }
  const w4 = def?.w4;
  if (w4 !== undefined) {
    if (w4.banking !== undefined)
      keys.push(
        'local-commercial-bank-v1',
        'bank-liquidity-v1',
        'deposit-insurance-v1',
        'bank-resolution-v1',
      );
    if (w4.metro !== undefined)
      keys.push(
        'tax-collection-v1',
        'tiered-public-services-v1',
        'multi-branch-enterprise-v1',
        'district-administration-v1',
      );
    if (w4.brain !== undefined) keys.push('heterogeneous-brain-v1', 'scale-engine-v2');
  }
  const civ = def?.civ;
  if (civ?.trade?.federation !== undefined) keys.push('civilization-federation-v1');
  if (civ?.trade?.trade !== undefined) keys.push('inter-town-trade-v2');
  if (civ?.migration?.migration !== undefined) keys.push('inter-town-migration-v1');
  if (civ?.migration?.gazette !== undefined) keys.push('town-gazette-v1');
  if (manifest.policy?.bankDistribution !== undefined) keys.push('bank-capital-distribution-v1');
  if (manifest.policy?.scaleEngine !== undefined) keys.push('scale-engine-v3');
  if (def?.gen2 !== undefined) {
    const gen2 = def.gen2;
    if (gen2.agreements !== undefined) keys.push('agreements-v1');
    if (gen2.recurringPayments !== undefined) keys.push('recurring-payments-v1');
    if (gen2.marketCalendar !== undefined) keys.push('market-calendar-v1');
    if (gen2.townRules !== undefined) keys.push('town-rules-v1');
    if (gen2.habits !== undefined) keys.push('habit-v3');
    if (gen2.overhearing !== undefined) keys.push('overhearing-v1');
    if (gen2.stakesFeed !== undefined) keys.push('stakes-feed-v1');
    if (gen2.opening !== undefined) keys.push('opening-circumstances-v1');
    if (gen2.stakes !== undefined) keys.push('stakes-v1');
    if (gen2.mood !== undefined) keys.push('resident-mood-v3');
    if (gen2.childhood !== undefined) keys.push('childhood-v1');
    if (gen2.aging !== undefined) keys.push('life-course-aging-v2');
    if (gen2.memory !== undefined) keys.push('resident-memory-v2');
    if (gen2.experienceGraph !== undefined) keys.push('resident-experience-graph');
    if (gen2.spontaneousRecall !== undefined) keys.push('resident-spontaneous-recall');
    if (gen2.perception !== undefined) keys.push('resident-perception-v1');
    if (gen2.scheduling !== undefined) keys.push('wake-window-v1', 'life-scheduler-v1');
    if (gen2.temperament !== undefined) keys.push('resident-temperament-v1');
    if (gen2.intentions !== undefined) keys.push('resident-intentions-v1');
    if (gen2.governance !== undefined) keys.push('town-voice-v1');
    if (gen2.activities !== undefined) keys.push('gathering-v1');
    keys.push('human-units-v1');
  }
  if (def?.industry !== undefined) {
    keys.push(
      'use-space-v1',
      'transformation-laws-v1',
      'product-registry-v1',
      'factory-lines-v1',
      'demand-calls-v1',
      'service-orders-v1',
    );
  }
  if (manifest.policy?.appointments !== undefined) keys.push('appointments-v1');
  return keys;
}
