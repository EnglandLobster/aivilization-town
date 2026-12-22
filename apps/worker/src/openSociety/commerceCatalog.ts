import { tool, text, integer, number, choice, strings, page } from './capabilitySchema';
const id = text('Record ID', 96),
  newId = text('New record ID; left out: one is made', 96),
  expectedRevision = integer('Current revision'),
  amount = number('Positive currency amount', 0.000001);
export const COMMERCE_TOOLS = [
  tool(
    'offers.publish',
    'Publish a goods or subjective-service offer. No inventory or currency is created.',
    true,
    {
      id: newId,
      kind: {
        ...choice(['goods', 'service']),
        description: 'Left out: service when commodity is service, else goods',
      },
      deliveryMode: {
        ...choice(['in-person', 'remote', 'shipped']),
        description:
          'in-person (default): handed over where both are; remote: services only; shipped (town-logistics-v1, goods): you send it by parcel, at your cost, to the pickup point the buyer names',
      },
      commodity: text('Existing tradable commodity; use service for services', 96),
      description: text('Exact original terms'),
      unitPrice: amount,
      maxQuantity: { ...integer('Maximum units per order', 1000000), minimum: 1 },
      placeId: text(
        'market-street-v1: the place where you sell it (a place without a building, a building you control or operate, or your home)',
        96,
      ),
      servedOnSite: {
        type: 'boolean',
        description:
          'market-street-v1: served at --place-id. The buyer orders, is served and confirms there; food is eaten there on confirmation.',
      },
      confirmationTimeoutMs: {
        ...integer('order-settlement-v2: milliseconds after delivery', 604_800_000),
        minimum: 3_600_000,
        description:
          'order-settlement-v2: how long after delivery an order on this offer confirms itself when the buyer neither confirms nor disputes it (1 hour to 7 days; left out: 24 hours). Goods offered with no delivery mode go by parcel where the parcel network runs.',
      },
      asEnterpriseId: text(
        'commerce-enterprise-sellers-v1: publish as this enterprise (its current management only); money and goods move through the enterprise, you remain the seller of record',
        96,
      ),
      counter: {
        type: 'boolean',
        description:
          'commerce-counter-v1: sell goods from a shelf at placeId; buyers there take stock in one step with orders buy-now',
      },
      shelf: {
        ...integer('commerce-counter-v1: units put on the shelf now', 10000),
        minimum: 1,
        description:
          'commerce-counter-v1: goods move from your inventory (or the enterprise’s) into commerce custody; the shelf is restocked with offers restock',
      },
    },
    ['commodity', 'description', 'unitPrice', 'maxQuantity'],
  ),
  tool(
    'offers.restock',
    'Put more of your own stock on a counter offer’s shelf. Seller-side authority is required; the offer revision does not change.',
    true,
    { id, quantity: { ...integer('Units to add to the shelf', 1000000), minimum: 1 } },
    ['id', 'quantity'],
  ),
  tool(
    'offers.take-own',
    'Take goods of a firm you own and run for yourself, at its shop, paying the firm its posted price.',
    true,
    {
      enterpriseId: text('Your firm', 96),
      commodity: text('Good to take', 96),
      quantity: { ...integer('Units to take', 10000), minimum: 1 },
    },
    ['enterpriseId', 'commodity', 'quantity'],
  ),
  tool('offers.withdraw', 'Withdraw your listing; existing accepted orders remain binding.', true, {
    id,
    expectedRevision,
  }),
  tool(
    'offers.reprice',
    'Change the unit price of your active offer (new terms: a new revision; orders already made keep theirs).',
    true,
    { id, expectedRevision, unitPrice: number('New unit price', 0.01) },
    ['id', 'unitPrice'],
  ),
  tool(
    'orders.buy-now',
    'Buy from an active offer in one step: counters and on-site goods settle immediately; remote wholesale, shipped, served-on-site or service offers pay straight into escrow (status paid).',
    true,
    {
      id: newId,
      offerId: text('Offer ID', 96),
      offerRevision: integer('Offer revision'),
      quantity: { ...integer('Units to buy', 10000), minimum: 1 },
      asEnterpriseId: text(
        'Buy for this enterprise you manage: its cash pays and the goods go into its stock',
        96,
      ),
      pickupPointId: text('Pickup point ID for shipped goods offers', 96),
    },
    ['offerId', 'offerRevision', 'quantity'],
  ),
  tool(
    'market.compare',
    'Compare what one good costs now: the outside’s buy and sell quotes, then active offers with their unit price, place, delivery and availability, newest first. Ordered by time, never by price or a score; nothing is recommended.',
    false,
    {
      commodity: text('Existing tradable good', 96),
      quantity: { ...integer('Units to price', 1000000), minimum: 1 },
      limit: { ...integer('Offer rows (1-50; left out: 10)', 50), minimum: 1 },
      cursor: text('nextCursor of the previous comparison', 160),
    },
    ['commodity', 'quantity'],
  ),
  tool(
    'offers.list',
    'Browse active original offers. With market-street-v1: newest first, with term excerpts.',
    false,
    {
      sellerId: text('Only this seller', 96),
      kind: choice(['goods', 'service']),
      commodity: text('Only this exact good (or service)', 96),
      placeId: text('Only offers sold at this place', 96),
      query: text('Plain substring of the good or the terms, any case', 100),
      ...page,
    },
    [],
  ),
  tool(
    'offers.storefront',
    'One seller: their active offers and where they sell, their lines in the commerce register, and reviews of their sales with their replies, newest first, with how many reviews gave each star level. Nothing is scored or ranked.',
    false,
    { sellerId: text('Seller (resident) ID', 96), ...page },
    ['sellerId'],
  ),
  tool(
    'orders.reviews',
    'Reviews by buyers of completed orders and sellers’ replies, newest first: the whole town’s, or one seller’s with --seller-id.',
    false,
    { sellerId: text('Only reviews of this seller', 96), ...page },
    [],
  ),
  tool(
    'orders.review',
    'Review an order you bought and completed: your own words, and 1-5 stars if you wish. One review per order; it cites the register line. It cannot be edited.',
    true,
    {
      orderId: text('Your completed order', 96),
      stars: { ...integer('Your own stars, 1 to 5', 5), minimum: 1 },
      content: text('Your review, in your words', 1000),
    },
    ['orderId', 'content'],
  ),
  tool(
    'orders.reply',
    'As the seller, answer one review of your sale, once, in public. It cannot be edited.',
    true,
    { reviewId: text('Review ID (review-N)', 96), content: text('Your reply', 500) },
  ),
  tool(
    'orders.registry',
    'Official town register of commerce facts as committed: completed orders, orders cancelled or refunded after payment (and who did it), settlements, loan defaults. Parties, kind, amount, time; newest first. Optionally only lines naming one resident.',
    false,
    { residentId: text('Only lines with this resident as a party', 96), ...page },
    [],
  ),
  tool('offers.read', 'Read a public offer.', false, { id }),
  tool(
    'orders.create',
    'Request an order against a fixed offer version; seller must accept. A shipped offer (town-logistics-v1) needs --pickup-point-id: where the seller sends the parcel for you to collect.',
    true,
    {
      id: newId,
      offerId: text('Offer ID', 96),
      offerRevision: integer('Offer revision'),
      quantity: { ...integer('Units', 1000000), minimum: 1 },
      pickupPointId: text('Shipped offers: the pickup point (any place ID) to send it to', 96),
    },
    ['offerId', 'offerRevision', 'quantity'],
  ),
  // The order goes pending, accepted, paid, delivered, completed; each step is one party's.
  ...(
    [
      ['accept', 'As the seller, accept a pending order; goods you sell are reserved for it.'],
      ['pay', 'As the buyer, pay an accepted order; the money is held in escrow.'],
      [
        'confirm',
        'As the buyer, confirm a delivered order; the escrow is released to the seller and the order is completed.',
      ],
      [
        'cancel',
        'Cancel your order before it is delivered; reserved goods return to the seller and escrow to the buyer.',
      ],
    ] as const
  ).map(([op, description]) => tool(`orders.${op}`, description, true, { id, expectedRevision })),
  tool(
    'orders.deliver',
    'Deliver at a shared real location while both participants are idle. Service completion is a claim until buyer confirms.',
    true,
    { id, expectedRevision, content: text('Delivery statement') },
  ),
  tool('orders.dispute', 'Record your exact dispute and suspend confirmation.', true, {
    id,
    expectedRevision,
    content: text('Dispute statement'),
  }),
  tool('orders.refund', 'Seller authorizes a refund no greater than remaining paid amount.', true, {
    id,
    expectedRevision,
    amount,
  }),
  tool(
    'orders.propose-settlement',
    'Propose a split of remaining escrow: amount refunded to buyer, remainder paid to seller. Undelivered held goods return to seller; delivered goods stay with buyer. Counterparty must consent. No automatic verdict.',
    true,
    {
      id,
      expectedRevision,
      amount: number('Refund from remaining escrow, including zero'),
      content: text('Exact agreement terms'),
    },
  ),
  tool(
    'orders.respond-settlement',
    'Accept the exact current settlement proposed by the other participant, or decline/withdraw it. A stale proposal cannot move funds.',
    true,
    { id, expectedRevision, accept: { type: 'boolean' } },
  ),
  ...['orders', 'payments', 'deposits'].flatMap((group) => [
    tool(`${group}.list`, 'List only records you participate in.', false, { ...page }, []),
    tool(`${group}.read`, 'Read your record and current revision.', false, { id }),
  ]),
  tool(
    'payments.transfer',
    'Send your own money (or an enterprise’s, with asEnterpriseId when you act for it) to a resident, an enterprise (enterprise:<id> or its id) or the town public account (public). Works from anywhere; the balanced transaction is the receipt both sides see. purpose is one of family|gift|debt|goods|wages|remittance|rent|medical|fee|other; ref optionally links an activity/agreement/service order.',
    true,
    {
      targetId: text('Recipient: resident ID, enterprise:<id>, or public', 96),
      amount,
      note: text('Original transfer note'),
      purpose: choice([
        'family',
        'gift',
        'debt',
        'goods',
        'wages',
        'remittance',
        'rent',
        'medical',
        'fee',
        'other',
      ]),
      ref: text('Optional linked activity/agreement/service-order ID', 160),
      asEnterpriseId: text('Pay from this enterprise’s account (you must manage it)', 96),
    },
    ['targetId', 'amount', 'note'],
  ),
  tool(
    'payments.request',
    'Request equal amounts from listed payers. Each pays independently; no automatic deductions.',
    true,
    { id: newId, payers: strings, amountEach: amount, description: text('Payment purpose') },
    ['payers', 'amountEach', 'description'],
  ),
  ...['pay', 'cancel'].map((op) =>
    tool(
      `payments.${op}`,
      'Pay your share or cancel your own request. Already paid shares are not undone.',
      true,
      { id, expectedRevision },
    ),
  ),
  tool(
    'deposits.lock',
    'Voluntarily lock your money in escrow for a named beneficiary.',
    true,
    {
      id: newId,
      beneficiaryId: text('Beneficiary ID', 96),
      amount,
      purpose: text('Deposit purpose'),
    },
    ['beneficiaryId', 'amount', 'purpose'],
  ),
  tool('deposits.release', 'Beneficiary returns a held deposit to its payer.', true, {
    id,
    expectedRevision,
  }),
  tool(
    'deposits.settle',
    'Payer authorizes payment of the held deposit to its beneficiary.',
    true,
    { id, expectedRevision },
  ),
];
