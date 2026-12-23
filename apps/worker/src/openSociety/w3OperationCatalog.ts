/**
 * The W3 operation catalog (W3.F): every block's operation names, the key that enables each, and
 * the help a resident reads through `town feature`, `town find` and `features.md`.
 *
 * A leaf module: it imports types only, so the shared entry (`featureCommandTool.ts`) can list the
 * W3 operations without importing any block's handlers. Each block's runner imports its own key
 * table from here, so the dispatch gate and the help are one table, never two.
 */
import type { FeatureOperation } from './featureCommandTool';

/** Every operation this block knows, with the W3 key that enables it. */
export const W3_PROPERTY_FEATURE_OPERATION_KEYS = {
  'permit.apply': 'development-permit-v1',
  'permit.decide': 'development-permit-v1',
  'building.start': 'development-permit-v1',
  'building.contract': 'development-permit-v1',
  'land.grant': 'development-permit-v1',
  'property.sell': 'property-transfer-v1',
  'property.lien': 'property-transfer-v1',
  'property.release': 'property-transfer-v1',
} as const satisfies Readonly<Record<string, string>>;

/** Every operation this block knows, with the feature key that enables it. */
export const W3_CITY_FEATURE_OPERATION_KEYS = {
  'transit-line.board': 'cross-district-transit-v1',
  'town.leave': 'outside-candidates-v1',
} as const satisfies Readonly<Record<string, string>>;

/** One line per operation for the resident's `town feature` help (payload as a resident writes it). */
const W3_PROPERTY_OPERATION_HELP: Readonly<
  Record<keyof typeof W3_PROPERTY_FEATURE_OPERATION_KEYS, string>
> = {
  'permit.apply':
    'Apply for a development permit on a parcel whose use right you hold. {"parcelId": text, "floorAreaSqm": number, "heightM": number, "use"?: text, "workKind"?: text}',
  'permit.decide':
    'As the competent office, grant or refuse (with a reason) an application. {"permitId": text, "decision": "grant"|"refuse", "reason"?: text}',
  'building.start':
    'Build on a parcel you hold and have a permit for, or go on with a building left standing, with a crew of your own: the budget is its cash. {"parcelId": text, "specId"?: text, "floorAreaSqm"?: number, "budget": number, "wagePerDay": number, "hands": integer, "buyFrom": "cheapest"|"town-first"|"port-only"}',
  'building.contract':
    'Offer another firm the building of it for a price, part of it in advance. {"parcelId": text, "specId"?: text, "floorAreaSqm"?: number, "enterpriseId": text, "price": number, "amount"?: number, "due": time}',
  'land.grant':
    'Take a public parcel by its published method (auction ask, listed floor, or a negotiated price agreed with the office). {"parcelId": text, "offer": number, "granteeId"?: text}',
  'property.sell':
    'Sell or buy a property (both sides call with the same terms); money and title move together. A property held in shares: a co-owner sells the whole (every co-owner must first have consented: their own call with "coOwnerConsent": true and the same buyer and price; the price is split by shares) or with "share": true only their own share (to a co-owner buying them out, or to someone new). {"propertyId": text, "counterpartyId": text, "price": number, "share"?: boolean, "sellerId"?: text, "vacateBy"?: number, "coOwnerConsent"?: boolean}',
  'property.lien':
    'Register a pledge on a property (holder and lien holder call with the same terms). {"propertyId": text, "counterpartyId": text, "amount": number}',
  'property.release': 'As the lien holder, release a lien. {"propertyId": text, "lienId": text}',
};

/** The payload each operation reads, as a resident writes it (for `list` and the Skill page). */
const W3_CITY_OPERATION_PAYLOADS: Readonly<
  Record<keyof typeof W3_CITY_FEATURE_OPERATION_KEYS, string>
> = {
  'transit-line.board': '{"lineId": text}',
  'town.leave': '{}',
};

/** One line per block Ⅲ operation: what it does (its payload is `W3_CITY_OPERATION_PAYLOADS`). */
const W3_CITY_OPERATION_DESCRIPTIONS: Readonly<
  Record<keyof typeof W3_CITY_FEATURE_OPERATION_KEYS, string>
> = {
  'transit-line.board':
    'Book a seat on the next departure of a cross-district line; the fare goes to the treasury.',
  'town.leave': 'Leave the town for good, with the money and goods that are left to you.',
};

/** Splits a block Ⅱ help line into its description and its trailing JSON payload. */
function splitHelp(line: string): readonly [string, string] {
  const at = line.lastIndexOf(' {');
  return at < 0 ? [line, '{}'] : [line.slice(0, at), line.slice(at + 1)];
}

/**
 * Every W3 operation as a shared-entry row, in block order. `featureCommandTool.ts` appends these
 * to its table, so a county-v3 town lists exactly the W3 operations its manifest enabled and an
 * older town lists none of them.
 */
export const W3_FEATURE_OPERATIONS: readonly FeatureOperation[] = [
  ...Object.entries(W3_PROPERTY_FEATURE_OPERATION_KEYS).map(([name, feature]) => {
    const [description, payload] = splitHelp(
      W3_PROPERTY_OPERATION_HELP[name as keyof typeof W3_PROPERTY_OPERATION_HELP],
    );
    return { name, feature, description, payload };
  }),
  ...Object.entries(W3_CITY_FEATURE_OPERATION_KEYS).map(([name, feature]) => ({
    name,
    feature,
    description:
      W3_CITY_OPERATION_DESCRIPTIONS[name as keyof typeof W3_CITY_OPERATION_DESCRIPTIONS],
    payload: W3_CITY_OPERATION_PAYLOADS[name as keyof typeof W3_CITY_OPERATION_PAYLOADS],
  })),
];
