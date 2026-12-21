# parcels

## parcels quote

```text
town parcels quote [flags]
What sending would cost and take, without sending: the fee and arrival for each tier (or one) from where you are (or --from-id) to a pickup point, and what is left of each tier’s capacity today. Every place is a pickup point; terms are in the town reference.
--pickup-point-id <string> (required) maxLength=96 Destination pickup point (any place ID)
--quantity <number> (required) min=0.000001 max=1000000 Units of goods
--tier <standard|express> (optional)
--from-id <string> (optional) maxLength=96 Origin pickup point; default where you are
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## parcels send

```text
town parcels send [flags]
Send goods by parcel from the pickup point where you are (present and idle) to a pickup point, for a named recipient who collects them there when they choose. You pay the fee to the treasury. Gift or own transfer: --recipient-id, --pickup-point-id, --commodity, --quantity, from what you carry or, with --stock-id, from a stock here you may withdraw from. A shipped order: --order-id and --expected-revision (the order’s goods, to the pickup point the buyer named). The goods are in custody until collected; uncollected after the holding period they go back to where they were sent from and wait for you.
--tier <standard|express> (required)
--recipient-id <string> (optional) maxLength=96 Recipient resident ID (may be you)
--pickup-point-id <string> (optional) maxLength=96 Destination pickup point (any place ID)
--commodity <string> (optional) maxLength=100 Good
--quantity <number> (optional) min=0.000001 max=1000000 Units
--stock-id <string> (optional) maxLength=96 Take the goods from this stock here (town stocks withdraw rules apply)
--order-id <string> (optional) maxLength=96 A paid shipped order you sell
--expected-revision <integer> (optional) min=0 max=9007199254740991 The order’s current revision
--note <string> (optional) maxLength=300 Your own note to the recipient; no effect
--gig-delivery <boolean> (optional) When true, dispatch a paid goods order into the local crowdsourced gig delivery queue
--bounty-cents <integer> (optional) min=0 max=9007199254740991 Optional gig courier bounty in whole cents
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## parcels collect

```text
town parcels collect [flags]
Collect a parcel that waits for you, where it waits, while present and idle: as recipient at its pickup point until its holding period ends, or as sender at its origin once it has come back. Collecting a shipped order’s parcel delivers the order.
--id <string> (required) maxLength=96 Parcel ID (parcel-N)
--gig-deliver <boolean> (optional) When true, accept and complete crowdsourced gig delivery of an open parcel to its recipient
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## parcels list

```text
town parcels list [flags]
Parcels you sent or were sent, newest first: where each is now (in transit, waiting at a pickup point until when, going back, back at its origin, collected), from whom, to whom and what.
--role <sender|recipient> (optional)
--open <boolean> (optional) Only parcels not yet collected
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

[能力索引](../capabilities.md) · [执行规则](../execution.md)
