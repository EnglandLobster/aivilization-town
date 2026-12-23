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
  ...(
    [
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
  tool('orders.refund', 'Seller authorizes a refund no greater than remaining paid amount.', true, {
    id,
    expectedRevision,
    amount,
  }),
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
