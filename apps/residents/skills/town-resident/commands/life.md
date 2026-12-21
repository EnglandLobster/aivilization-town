# life

## life eat

```text
town life eat [flags]
Eat food you own. World determines nutrition and resource consumption.
--commodity-name <string> (required) maxLength=100 Commodity name
--quantity <number> (required) min=0.000001 max=1000000 Positive quantity
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## life consume

```text
town life consume [flags]
Use a consumable or durable good you own under existing rules.
--commodity-name <string> (required) maxLength=100 Commodity name
--quantity <number> (required) min=0.000001 max=1000000 Positive quantity
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## life sleep

```text
town life sleep [flags]
Sleep for a duration; world enforces location, time and physiological recovery.
--duration-seconds <number> (required) min=1 max=28800 Duration in simulated seconds
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## life doctor

```text
town life doctor [flags]
Seek medical treatment. World determines eligibility and price.
--duration-seconds <number> (required) min=1 max=28800 Duration in simulated seconds
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## life wake

```text
town life wake [flags]
Personally stop your active elapsed sleep. Read its id and revision with town city observe --view action. Only already elapsed recovery is retained; requires elapsed-rest policy.
--id <string> (required) maxLength=200 Your active rest session ID
--expected-revision <number> (optional) min=1 max=1000000 Revision you read; left out: as it now stands, for your own rest
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## life stop-work

```text
town life stop-work [flags]
Personally end active actual enterprise labor at its current revision; earned wages remain yours. Query town city observe --view action for session revision.
--id <string> (required) maxLength=200 Own active labor session ID
--expected-revision <integer> (optional) min=0 max=9007199254740991 Revision you read; left out: as it now stands, for your own work session
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## life online-trade

```text
town life online-trade [flags]
online-trade-v1: buy from the online shop (buy), pick up an arrived order (pickup), request/start/complete a station delivery, return an order within its window, list or withdraw own goods for outside buyers (list, withdraw_listing), or run a parcel station (set_pickup_fee, set_delivery_fee, post_courier_job, join_courier, dismiss_courier).
--action <buy|pickup|request_delivery|start_delivery|complete_delivery|gig_deliver|return|list|withdraw_listing|set_pickup_fee|set_delivery_fee|post_courier_job|join_courier|dismiss_courier> (required)
--commodity <string> (optional) maxLength=96 Good
--quantity <number> (optional) min=0.000001 max=1000000 Quantity
--order-id <string> (optional) maxLength=96 Online order ID (online-order-N)
--listing-id <string> (optional) maxLength=96 Online listing ID (online-listing-N)
--enterprise-id <string> (optional) maxLength=96 Parcel station enterprise ID
--as-enterprise-id <string> (optional) maxLength=96 Sell as this enterprise you manage
--courier-id <string> (optional) maxLength=96 Courier resident ID to dismiss
--unit-price <number> (optional) min=0.01 max=1000000 Listing asking price per unit, 元
--amount <number> (optional) min=0.01 max=1000000 Per-piece fee or courier wage, 元
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## life outwork

```text
town life outwork [flags]
outwork: leave town temporarily for outside migrant work (depart); outwork-v2 pays daily net wages straight into your own account and money is sent home by ordinary transfer, and adds temporary home leave (leave), return to the outside job (return-to-work), or stay in town (stay). Old outwork-v1 towns keep early return (return) and remit.
--action <depart|remit|return|leave|return-to-work|stay> (required)
--destination-id <string> (optional) maxLength=96 Outwork destination ID (for depart)
--days <integer> (optional) min=0 max=365 Number of working days to stay outside (for depart)
--recipient-id <string> (optional) maxLength=96 Town resident ID to remit to (for remit)
--amount <number> (optional) min=0.01 max=1000000 Amount to remit in currency units (for remit)
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

[能力索引](../capabilities.md) · [执行规则](../execution.md)
