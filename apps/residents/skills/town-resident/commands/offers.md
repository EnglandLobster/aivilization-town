# offers

## offers publish

```text
town offers publish [flags]
Publish a goods or subjective-service offer. No inventory or currency is created.
--id <string> (optional) maxLength=96 New record ID; left out: one is made
--kind <goods|service> (optional) Left out: service when commodity is service, else goods
--delivery-mode <in-person|remote|shipped> (optional) in-person (default): handed over where both are; remote: services only; shipped (town-logistics-v1, goods): you send it by parcel, at your cost, to the pickup point the buyer names
--commodity <string> (required) maxLength=96 Existing tradable commodity; use service for services
--description <string> (required) maxLength=8000 Exact original terms
--unit-price <number> (required) min=0.000001 max=1000000 Positive currency amount
--max-quantity <integer> (required) min=1 max=1000000 Maximum units per order
--place-id <string> (optional) maxLength=96 market-street-v1: the place where you sell it (a place without a building, a building you control or operate, or your home)
--served-on-site <boolean> (optional) market-street-v1: served at --place-id. The buyer orders, is served and confirms there; food is eaten there on confirmation.
--confirmation-timeout-ms <integer> (optional) min=3600000 max=604800000 order-settlement-v2: how long after delivery an order on this offer confirms itself when the buyer neither confirms nor disputes it (1 hour to 7 days; left out: 24 hours). Goods offered with no delivery mode go by parcel where the parcel network runs.
--as-enterprise-id <string> (optional) maxLength=96 commerce-enterprise-sellers-v1: publish as this enterprise (its current management only); money and goods move through the enterprise, you remain the seller of record
--counter <boolean> (optional) commerce-counter-v1: sell goods from a shelf at placeId; buyers there take stock in one step with orders buy-now
--shelf <integer> (optional) min=1 max=10000 commerce-counter-v1: goods move from your inventory (or the enterprise’s) into commerce custody; the shelf is restocked with offers restock
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## offers restock

```text
town offers restock [flags]
Put more of your own stock on a counter offer’s shelf. Seller-side authority is required; the offer revision does not change.
--id <string> (required) maxLength=96 Record ID
--quantity <integer> (required) min=1 max=1000000 Units to add to the shelf
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## offers withdraw

```text
town offers withdraw [flags]
Withdraw your listing; existing accepted orders remain binding.
--id <string> (required) maxLength=96 Record ID
--expected-revision <integer> (optional) min=0 max=9007199254740991 Revision you read; left out: as it now stands, for your own offer
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## offers reprice

```text
town offers reprice [flags]
Change the unit price of your active offer (new terms: a new revision; orders already made keep theirs).
--id <string> (required) maxLength=96 Record ID
--expected-revision <integer> (optional) min=0 max=9007199254740991 Current revision
--unit-price <number> (required) min=0.01 max=1000000 New unit price
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## offers list

```text
town offers list [flags]
Browse active original offers. With market-street-v1: newest first, with term excerpts.
--seller-id <string> (optional) maxLength=96 Only this seller
--kind <goods|service> (optional)
--commodity <string> (optional) maxLength=96 Only this exact good (or service)
--place-id <string> (optional) maxLength=96 Only offers sold at this place
--query <string> (optional) maxLength=100 Plain substring of the good or the terms, any case
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## offers storefront

```text
town offers storefront [flags]
One seller: their active offers and where they sell, their lines in the commerce register, and reviews of their sales with their replies, newest first, with how many reviews gave each star level. Nothing is scored or ranked.
--seller-id <string> (required) maxLength=96 Seller (resident) ID
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## offers read

```text
town offers read [flags]
Read a public offer.
--id <string> (required) maxLength=96 Record ID
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

[能力索引](../capabilities.md) · [执行规则](../execution.md)
