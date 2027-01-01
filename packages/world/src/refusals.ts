/** The refusals of this package that a person may meet, each with its facts. */
import type {} from '@aivilization/sim-core';
import type { LotSize } from '@aivilization/premises';
import type { AgentActivityKind } from './events';

declare module '@aivilization/sim-core' {
  interface RefusalCatalog {
    'already-applied': { readonly occupation: string };
    'route-unavailable': null;
    'ebike-unavailable': null;
    /** No bus goes there, or none any more today. */
    'no-bus-there-now': null;
    'bus-fare-above': { readonly fareCents: number };
    'agent-busy': { readonly activity: AgentActivityKind; readonly until: number };
    'already away on outwork': null;
    'bank-unavailable': null;
    'bundle:insufficient-funds': null;
    'bundle:unknown': null;
    'bundle:your-own': null;
    'bundle:no-card': null;
    'can only start early return while working at the outside destination': null;
    'cannot depart for outwork while busy with an in-town activity': null;
    'cannot depart for outwork while in transit': null;
    'construction:above-parcel-ceiling': { readonly ceilingSqm: number };
    'construction:builder-not-holder': null;
    'construction:building-exists': null;
    /** The holder's own crew is on it. */
    'construction:crew-at-work': { readonly firmName: string; readonly enterpriseId: string };
    /** A firm has promised it by a day that has not come. */
    'construction:under-contract': { readonly firmName: string; readonly dueAt: number };
    'construction:not-as-permitted': { readonly permitted: string };
    'construction:parcel-not-held': null;
    /** Nothing in the town's catalogue goes by that name, or several do. */
    'house-type:unknown': { readonly asked: string; readonly like: readonly string[] };
    'house-type:missing': null;
    'house-type:lot-too-small': {
      readonly name: string;
      readonly needs: LotSize;
      readonly lot: LotSize;
    };
    'construction:permit-already-used': null;
    'construction:permit-required': null;
    'current-public-employment-required': null;
    'custom-venue:insufficient-funds': null;
    'delivery-not-arrived': { readonly arrivesAt: number };
    'dividend-cuts-payroll': { readonly cashCents: number; readonly reserveCents: number };
    'firm-lacks-inputs': { readonly commodities: readonly string[] };
    'insufficient funds for home leave fare': null;
    'insufficient funds for outwork fare': null;
    'insufficient funds for return fare': null;
    'insufficient funds for return-to-work fare': null;
    'labor-effort-spent': null;
    'leave-town:goods-on-the-way': { readonly goods: string };
    'leave-town:not-at-gate': { readonly placeId: string };
    'leave-town:office-held': null;
    'leave-town:owns-firm': { readonly enterpriseId: string };
    'leave-town:owns-property': { readonly propertyId: string };
    'leave-town:ward': { readonly wardId: string };
    'land-grant:grantee-cannot-pay': null;
    'land-grant:homestead-local-household-only': null;
    'leave your local job before departing for out-of-town work': null;
    'market:insufficient-funds': null;
    /** The town days of the next few. */
    'market:not-a-market-day': { readonly next: readonly number[] };
    'market:not-a-market-place': { readonly placeIds: readonly string[] };
    'market:not-at-place': { readonly placeId: string };
    'market:stall-already-open': null;
    'market:stall-window': null;
    'no-public-job-to-leave': null;
    'not currently away on outwork': null;
    'not currently on home leave': null;
    'not-a-final-good': null;
    'not-edible': null;
    'not-eaten-alone': null;
    'not-in-one-place': { readonly residentId: string };
    'online-order-not-ready': null;
    'online-order-not-returnable': null;
    'online-order-waits-at': { readonly placeId: string };
    'agent-in-transit': null;
    'only another resident may gig-deliver; buyer should call online_pickup': null;
    'only the assigned courier may complete it': null;
    'only the buyer may pick up this order': null;
    'only the buyer may request delivery': null;
    'only the buyer may return this order': null;
    'outwork-stay': { readonly minDays: number; readonly maxDays: number };
    'owner-work-makes-a-recipe': null;
    /** Somebody is making something in the firm: it closes when that is done or put down. */
    'enterprise-work-under-way': null;
    'prepaid-card:insufficient-funds': null;
    'prepaid-card:seller-refunds': { readonly sellerId: string };
    'prepaid-card:seller-insufficient-funds': null;
    'property:seller-not-a-co-owner': null;
    'property:unknown-buyer': null;
    'public-labor-enterprise-owner': null;
    /** Whoever holds a public post runs no firm of their own; `personId` is null for whoever asks. */
    'public-post-or-firm': { readonly personId: string | null; readonly job: string };
    'no-application-waiting': null;
    /** Too little energy or health left for a public post's shift. */
    'public-worker-physically-unavailable': null;
    /** The treasury holds less than the wage of the shift. */
    'treasury-short-of-wages': null;
    'residence-not-permitted: no title to a home here, no tenancy in force here and no registered family living here': null;
    /** As many are there, or on the way there, as it has room for. */
    'place-full': { readonly placeId: string; readonly room: number };
    /** Away from town: at work there, or on the way until the given instant. */
    'no-building-site-hires': null;
    /** Of a home in an ordinary house: what it costs for as long as was asked. */
    'rent:below-asking': { readonly askedCents: number; readonly offeredCents: number };
    'rent:no-ordinary-home': null;
    /** The place of the lease the case was about: with several, it says which one to end. */
    'case:outside-the-town': { readonly placeId: string | null };
    'outwork-away': {
      readonly working: boolean;
      readonly until: number | undefined;
      /** What they are short of for the fare back; 0: they can come back early. */
      readonly fareShortCents: number;
    };
    'return window has passed': null;
    'see-doctor-no-staff-on-duty': null;
    'see-doctor-not-at-a-clinic': null;
    'shift-too-short': {
      readonly shiftMinutes: number;
      readonly needMinutes: number;
      /** What the line takes at full skill, and this worker's skill. */
      readonly baseMinutes?: number;
      readonly proficiencyPercent?: number;
    };
    'station-required': {
      readonly station: 'careStations' | 'teachingStations' | 'workstations';
      readonly nearestPlaceId?: string;
    };
    'stop-public-work-first': null;
    'study-place-required': null;
    'trade:not-authorized': null;
    /** Whoever agreed to give the goods of a deal has not got them. */
    'trade:seller-has-none': null;
    'trade:deal-over': null;
    'unknown-online-listing': null;
    'unknown-online-order': null;
    'unknown-outwork-destination': null;
    'vote-not-yet': null;
    'workplace-required': { readonly nearestPlaceId?: string };
    'enterprise-closed': null;
    'exam-already-taken-this-cycle': null;
    'property:buyer-cannot-pay': { readonly priceCents: number };
    /** All of the price was paid before, and the seller has not got the town's fee. */
    'property:seller-cannot-pay-fee': { readonly feeCents: number };
    'place-held-by': { readonly firmName: string };
    'founder-must-be-at': { readonly placeId: string };
    'home-change-at-place': { readonly placeId: string };
    'not-a-workplace': { readonly placeId: string };
    /** Somebody else holds the building. */
    'place-not-yours': { readonly placeId: string };
    /** A clinic, a school, an office, a utility, the market: nobody's shop. */
    'place-is-public': { readonly placeId: string };
    'shop-rent-short': { readonly rentCents: number; readonly availableCents: number };
    'firm-at-work': null;
    'land-grant:unknown-grantee': null;
    'dividend-above-cash': { readonly cashCents: number };
    'state-owned-price-out-of-range': { readonly minCents: number; readonly maxCents: number };
    'state-owned-utility-reserve-protected': {
      readonly minimum: number;
      readonly commodity: string;
    };
    'state-owned-enterprise-no-private-dividend': null;
    /** Whoever runs a firm of the town's leaves it to its staff or to the mayor. */
    'town-firm-needs-somebody': null;
    /** In charge of a firm of the town's is one of its staff, or the mayor. */
    'state-owned:manager-from-outside': null;
    /** A decision would set what stands already. */
    'public-already-so': null;
    'pay-earned-wages-first': { readonly owedCents: number; readonly cashCents: number };
    'partner-short-of-money': { readonly personId: string };
    'enterprise-has-open-commerce': {
      readonly offers: readonly string[];
      readonly orders: readonly string[];
      /** Where to be to take goods off the counter, for somebody who is elsewhere. */
      readonly goTo?: string;
      /** It is in the way of leaving the town. */
      readonly isLeaving?: true;
      /** Who sees to it, for a partner who does not run the firm. */
      readonly runBy?: string;
    };
    'not-a-home': null;
    /** Nobody sleeps in the beds that are left, but others have rented them. */
    'residence-beds-let': null;
    /** Money or goods for (or from) a firm that has closed. */
    'settlement:firm-closed': { readonly firmName: string };
    /** Whoever pays in a settlement, a person, a firm or the town, has not that much. */
    'settlement:payer-short': { readonly payerId: string };
    'property:unknown-lien': null;
    /** Somebody makes things at home, or for a firm at its place of work. */
    'recipe:place-required': { readonly placeId: string | null; readonly firmName: string | null };
    'recipe:tool-needed': { readonly capability: string };
    /** The most times over one sitting has room for. */
    'recipe:too-long': { readonly mostTimes: number };
    'recipe:too-many-steps': { readonly most: number };
    'recipe:name': null;
    /** The town knows another thing by that name, and trades it as that. */
    'recipe:name-taken': { readonly label: string };
    'recipe:not-tried': null;
    'recipe:unknown': null;
    'recipe:not-yours': { readonly registrantId: string };
    'recipe:already-registered': { readonly recipeId: string; readonly registrantId: string };
    'price-limit-missed': {
      readonly side: 'buy' | 'sell';
      readonly limitCents: number;
      readonly quotedCents: number;
    };
    'factory:use-right-expired': null;
    /** Staff named another recipe than the one the firm makes. */
    'firm-line-is-not-yours-to-choose': null;
    'study-physical-unavailable': null;
    'study-fixed-unit-funding-unavailable': null;
    'a-holder-is-not-in-town': null;
    'logistics-courier-must-be-idle-in-town': null;
    'logistics-courier-on-outwork': null;
    'logistics-sender-must-be-idle-at-a-pickup-point': null;
    'logistics-unknown-recipient': null;
    'custom-venue:own-venue': null;
    'custom-venue:owes-back': { readonly cents: number; readonly tickets: number };
    'custom-venue:unknown-venue': null;
    'bundle:too-many-items': null;
    'prepaid-card:not-card-holder': null;
    'prepaid-card:unknown-card': null;
    'industry:nothing-under-way': null;
    'can only start home leave while working at the outside destination': null;
    'can only return to work while on home leave': null;
    'resident is busy with an activity': null;
    'resident is in transit': null;
    'resident is on outwork': null;
    'delivery is not in transit': null;
    'no delivery requested for this order': null;
    'parcel station is closed': null;
    'only the station owner or one of its couriers may deliver': null;
    'return shipping fee is not less than the item refund': null;
    'no route to delivery destination': null;
    'order buyer is not in town': null;
    /** A tool of the firm is in somebody's hands, or every work place in it is taken. */
    'work-place-taken': {
      readonly tool: string | null;
      readonly by: readonly string[];
      readonly until: number;
    };
    'work-tool-needed': { readonly commodity: string; readonly wornOut: boolean };
    'work-needs-more-room': { readonly needs: number; readonly holds: number };
    'work-makes-nothing': { readonly cause: string };
    'not-a-pickup-point': { readonly placeId: string };
  }
}
