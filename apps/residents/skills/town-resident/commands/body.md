# body

## body plan

```text
town body plan [flags]
Write one body intent and let your body carry it out as ordinary commands under your own identity. Each leg commits only while its material terms still match what you bound here (counterparty, good, quantity, unit price, place, order state, stop pair) and while your bounds still hold (maxFare, minCurrencyOut, maxCurrencyIn, maxTotal); a change stops the chain before the step and hands the facts back to you. Missing required leg fields are all listed together.
--id <string> (optional) maxLength=96 Intent ID; left out: one is made
--note <string> (required) maxLength=2000 Why you do this, in your own words
--valid-until <string> (required) maxLength=120 When this intent expires: future simulated milliseconds (a number or a quoted string like "3600000"), or a town clock time ("Day N · HH:MM" or "HH:MM") in a readable-time town
--legs <array> (required) repeat flag per item; an empty quoted string is one item, not an empty list minItems=1 maxItems=100 Ordered legs: go {to, travel}, fetch/stash {commodity, quantity, stockId?}, sell-outside {commodity, quantity, minCurrencyOut}, buy-outside {commodity, quantity, maxCurrencyIn}, buy-counter {offerId, offerRevision, quantity, maxTotal}, deliver {orderId, orderRevision}, give {to, commodity, quantity}, eat {commodity, quantity}, sleep {until}, work {occupationName, until, enterpriseId?}, study {until}, gather {sourceId, forSeconds, stockId?}, produce {productionId}
--replace <boolean> (optional) Replace your own active intent instead of being refused while one exists
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## body preview

```text
town body preview [flags]
Compile an intent without submitting it: the route and stops, the bound terms, estimated fare and arrival, and any reason it would be refused. Nothing is committed.
--id <string> (optional) maxLength=96 Intent ID; left out: one is made
--note <string> (required) maxLength=2000 Why you do this, in your own words
--valid-until <string> (required) maxLength=120 When this intent expires: future simulated milliseconds (a number or a quoted string like "3600000"), or a town clock time ("Day N · HH:MM" or "HH:MM") in a readable-time town
--legs <array> (required) repeat flag per item; an empty quoted string is one item, not an empty list minItems=1 maxItems=100 Ordered legs: go {to, travel}, fetch/stash {commodity, quantity, stockId?}, sell-outside {commodity, quantity, minCurrencyOut}, buy-outside {commodity, quantity, maxCurrencyIn}, buy-counter {offerId, offerRevision, quantity, maxTotal}, deliver {orderId, orderRevision}, give {to, commodity, quantity}, eat {commodity, quantity}, sleep {until}, work {occupationName, until, enterpriseId?}, study {until}, gather {sourceId, forSeconds, stockId?}, produce {productionId}
--replace <boolean> (optional) Replace your own active intent instead of being refused while one exists
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## body status

```text
town body status [flags]
Your current body intent, the pure activity stage and its start, the last stop reason with the facts on the ground, and the next time the chain can act.
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## body cancel

```text
town body cancel [flags]
Give up the remaining legs. You finish whatever you are already doing (a ride or walk ends at its stop); nothing else is stopped and your routines are untouched.
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## body stop

```text
town body stop [flags]
Stop the thing you are doing now through its own existing command (stop rest, work or study; leave a production; cancel a waiting ride). A ride or walk in progress cannot stop between stops: you get off on arrival. Escrow already owed to a counterparty (a paid order) is never withdrawn. Routines stay untouched.
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

[能力索引](../capabilities.md) · [执行规则](../execution.md)
