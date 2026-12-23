import { tool, text, number, integer, choice, page } from './capabilitySchema';

const tier = choice(['standard', 'express']);
/** town-logistics-v1: the parcel network (pickup points at every place). */
export const LOGISTICS_TOOLS = [
  tool(
    'parcels.send',
    'Send goods by parcel from the pickup point where you are (present and idle) to a pickup point, for a named recipient who collects them there when they choose. You pay the fee to the treasury. Gift or own transfer: --recipient-id, --pickup-point-id, --commodity, --quantity, from what you carry or, with --stock-id, from a stock here you may withdraw from. A shipped order: --order-id and --expected-revision (the order’s goods, to the pickup point the buyer named). The goods are in custody until collected; uncollected after the holding period they go back to where they were sent from and wait for you.',
    true,
    {
      tier,
      recipientId: text('Recipient resident ID (may be you)', 96),
      pickupPointId: text('Destination pickup point (any place ID)', 96),
      commodity: text('Good', 100),
      quantity: number('Units', 0.000001),
      stockId: text('Take the goods from this stock here (town stocks withdraw rules apply)', 96),
      orderId: text('A paid shipped order you sell', 96),
      expectedRevision: integer('The order’s current revision'),
      note: text('Your own note to the recipient; no effect', 300),
      gigDelivery: {
        type: 'boolean',
        description:
          'When true, dispatch a paid goods order into the local crowdsourced gig delivery queue',
      },
      bountyCents: integer('Optional gig courier bounty in whole cents'),
    },
    ['tier'],
  ),
  tool(
    'parcels.collect',
    'Collect a parcel that waits for you, where it waits, while present and idle: as recipient at its pickup point until its holding period ends, or as sender at its origin once it has come back. Collecting a shipped order’s parcel delivers the order.',
    true,
    {
      id: text('Parcel ID (parcel-N)', 96),
      gigDeliver: {
        type: 'boolean',
        description:
          'When true, accept and complete crowdsourced gig delivery of an open parcel to its recipient',
      },
    },
    ['id'],
  ),
];
