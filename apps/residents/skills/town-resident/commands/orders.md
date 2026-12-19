# orders

## orders review-reply

```text
town orders review-reply [flags]
attested-reviews-v1: alias of reviews.reply for the market app; answers exactly one review of an order, once.
--review-id <string> (required) maxLength=120 Review ID
--content <string> (required) maxLength=500 Your reply
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
--content-stdin Read original content from stdin instead of --content (terminal use).
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## orders buy-now

```text
town orders buy-now [flags]
Buy from an active offer in one step: counters and on-site goods settle immediately; remote wholesale, shipped, served-on-site or service offers pay straight into escrow (status paid).
--id <string> (optional) maxLength=96 New record ID; left out: one is made
--offer-id <string> (required) maxLength=96 Offer ID
--offer-revision <integer> (required) min=0 max=9007199254740991 Offer revision
--quantity <integer> (required) min=1 max=10000 Units to buy
--as-enterprise-id <string> (optional) maxLength=96 Buy for this enterprise you manage: its cash pays and the goods go into its stock
--pickup-point-id <string> (optional) maxLength=96 Pickup point ID for shipped goods offers
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## orders reviews

```text
town orders reviews [flags]
Reviews by buyers of completed orders and sellers’ replies, newest first: the whole town’s, or one seller’s with --seller-id.
--seller-id <string> (optional) maxLength=96 Only reviews of this seller
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## orders review

```text
town orders review [flags]
Review an order you bought and completed: your own words, and 1-5 stars if you wish. One review per order; it cites the register line. It cannot be edited.
--order-id <string> (required) maxLength=96 Your completed order
--stars <integer> (optional) min=1 max=5 Your own stars, 1 to 5
--content <string> (required) maxLength=1000 Your review, in your words
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
--content-stdin Read original content from stdin instead of --content (terminal use).
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## orders reply

```text
town orders reply [flags]
As the seller, answer one review of your sale, once, in public. It cannot be edited.
--review-id <string> (required) maxLength=96 Review ID (review-N)
--content <string> (required) maxLength=500 Your reply
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
--content-stdin Read original content from stdin instead of --content (terminal use).
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## orders registry

```text
town orders registry [flags]
Official town register of commerce facts as committed: completed orders, orders cancelled or refunded after payment (and who did it), settlements, loan defaults. Parties, kind, amount, time; newest first. Optionally only lines naming one resident.
--resident-id <string> (optional) maxLength=96 Only lines with this resident as a party
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## orders create

```text
town orders create [flags]
Request an order against a fixed offer version; seller must accept. A shipped offer (town-logistics-v1) needs --pickup-point-id: where the seller sends the parcel for you to collect.
--id <string> (optional) maxLength=96 New record ID; left out: one is made
--offer-id <string> (required) maxLength=96 Offer ID
--offer-revision <integer> (required) min=0 max=9007199254740991 Offer revision
--quantity <integer> (required) min=1 max=1000000 Units
--pickup-point-id <string> (optional) maxLength=96 Shipped offers: the pickup point (any place ID) to send it to
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## orders accept

```text
town orders accept [flags]
As the seller, accept a pending order; goods you sell are reserved for it.
--id <string> (required) maxLength=96 Record ID
--expected-revision <integer> (required) min=0 max=9007199254740991 Current revision
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## orders pay

```text
town orders pay [flags]
As the buyer, pay an accepted order; the money is held in escrow.
--id <string> (required) maxLength=96 Record ID
--expected-revision <integer> (required) min=0 max=9007199254740991 Current revision
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## orders confirm

```text
town orders confirm [flags]
As the buyer, confirm a delivered order; the escrow is released to the seller and the order is completed.
--id <string> (required) maxLength=96 Record ID
--expected-revision <integer> (required) min=0 max=9007199254740991 Current revision
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## orders cancel

```text
town orders cancel [flags]
Cancel your order before it is delivered; reserved goods return to the seller and escrow to the buyer.
--id <string> (required) maxLength=96 Record ID
--expected-revision <integer> (required) min=0 max=9007199254740991 Current revision
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## orders deliver

```text
town orders deliver [flags]
Deliver at a shared real location while both participants are idle. Service completion is a claim until buyer confirms.
--id <string> (required) maxLength=96 Record ID
--expected-revision <integer> (required) min=0 max=9007199254740991 Current revision
--content <string> (required) maxLength=8000 Delivery statement
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
--content-stdin Read original content from stdin instead of --content (terminal use).
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## orders dispute

```text
town orders dispute [flags]
Record your exact dispute and suspend confirmation.
--id <string> (required) maxLength=96 Record ID
--expected-revision <integer> (required) min=0 max=9007199254740991 Current revision
--content <string> (required) maxLength=8000 Dispute statement
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
--content-stdin Read original content from stdin instead of --content (terminal use).
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## orders refund

```text
town orders refund [flags]
Seller authorizes a refund no greater than remaining paid amount.
--id <string> (required) maxLength=96 Record ID
--expected-revision <integer> (required) min=0 max=9007199254740991 Current revision
--amount <number> (required) min=0.000001 max=1000000 Positive currency amount
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## orders propose-settlement

```text
town orders propose-settlement [flags]
Propose a split of remaining escrow: amount refunded to buyer, remainder paid to seller. Undelivered held goods return to seller; delivered goods stay with buyer. Counterparty must consent. No automatic verdict.
--id <string> (required) maxLength=96 Record ID
--expected-revision <integer> (required) min=0 max=9007199254740991 Current revision
--amount <number> (required) min=0 max=1000000 Refund from remaining escrow, including zero
--content <string> (required) maxLength=8000 Exact agreement terms
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
--content-stdin Read original content from stdin instead of --content (terminal use).
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## orders respond-settlement

```text
town orders respond-settlement [flags]
Accept the exact current settlement proposed by the other participant, or decline/withdraw it. A stale proposal cannot move funds.
--id <string> (required) maxLength=96 Record ID
--expected-revision <integer> (required) min=0 max=9007199254740991 Current revision
--accept <boolean> (required)
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## orders list

```text
town orders list [flags]
List only records you participate in.
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## orders read

```text
town orders read [flags]
Read your record and current revision.
--id <string> (required) maxLength=96 Record ID
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

[能力索引](../capabilities.md) · [执行规则](../execution.md)
