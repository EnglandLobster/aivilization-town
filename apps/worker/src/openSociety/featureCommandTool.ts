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
import { RENQING_FEATURE_OPERATIONS } from './renqing/renqingOperationCatalog';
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
  ...RENQING_FEATURE_OPERATIONS,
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

/** Every feature key the manifest enabled, across the waves, in wave order. */
export function manifestEnabledFeatures(manifest: {
  readonly enabledW1Features?: readonly string[];
  readonly enabledW2aFeatures?: readonly string[];
  readonly enabledW2bFeatures?: readonly string[];
  readonly enabledW3Features?: readonly string[];
  readonly enabledW4Features?: readonly string[];
  readonly enabledW5Features?: readonly string[];
  readonly enabledG2Features?: readonly string[];
  readonly enabledIndustryFeatures?: readonly string[];
  /** Founding-time policies whose operations ride the same entry (appointments-v1). */
  readonly policy?: { readonly appointments?: unknown };
}): readonly string[] {
  return [
    ...(manifest.enabledW1Features ?? []),
    ...(manifest.enabledW2aFeatures ?? []),
    ...(manifest.enabledW2bFeatures ?? []),
    ...(manifest.enabledW3Features ?? []),
    ...(manifest.enabledW4Features ?? []),
    ...(manifest.enabledW5Features ?? []),
    ...(manifest.enabledG2Features ?? []),
    ...(manifest.enabledIndustryFeatures ?? []),
    ...(manifest.policy?.appointments === undefined ? [] : ['appointments-v1']),
  ];
}
