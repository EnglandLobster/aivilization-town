# routines

## routines set

```text
town routines set [flags]
Write or change one of your own standing routines. A new one is active at once; changing terms needs the exact revision you read. Nothing runs until an occurrence is due, and it only uses the terms you wrote here.
--id <string> (optional) maxLength=96 Exact routine ID; leave it out to create a new one
--expected-revision <integer> (optional) min=0 max=9007199254740991 Exact revision you read and are changing
--kind <eat|sleep|commute-work|watch|open-shop> (optional)
--when-satiety-below <number> (optional) min=0 max=1000000 Eat when satiety is below this value
--foods <array> (optional) repeat flag per item; an empty quoted string is one item, not an empty list
--quantity-per-meal <number> (optional) min=0 max=1000000 Units eaten per meal
--trigger-energy-below <number> (optional) min=0 max=1000000 Sleep when energy is below this value
--trigger-at <string> (optional) maxLength=5 Sleep at this day-clock time, HH:MM
--until <string> (optional) maxLength=5 Wake or stop at this day-clock time, HH:MM
--travel-mode <walk|transit|auto> (optional)
--max-fare <number> (optional) min=0 max=1000000 Most money one ride may cost
--if-unavailable <stop|walk> (optional)
--walk-up-to-minutes <number> (optional) min=0 max=1000000 Under auto, walk when the walk is at most this many minutes
--leave-at <string> (optional) maxLength=5 Leave for work at this day-clock time, HH:MM
--work-until <string> (optional) maxLength=5 Stop work at this day-clock time, HH:MM
--occupation-name <string> (optional) maxLength=120 Occupation the work command names
--enterprise-id <string> (optional) maxLength=96 Enterprise ID when the work is for a specific enterprise
--place-id <string> (optional) maxLength=96 Place to travel to before working
--return-home <boolean> (optional) Travel back to your residence after work
--commodity <string> (optional) maxLength=120 Good whose price is watched
--side <buy|sell> (optional)
--crosses <above|below> (optional)
--value <number> (optional) min=0 max=1000000 Price line that produces the signal
--offer-id <string> (optional) maxLength=96 Offer the reserved open-shop extension would restock
--restock-from-stock-id <string> (optional) maxLength=96 Own stock the reserved open-shop extension would draw from
--quantity <number> (optional) min=0 max=1000000 Units for the reserved open-shop extension
--at <string> (optional) maxLength=5 Daily minute for reflection or the reserved open-shop extension, HH:MM
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## routines confirm

```text
town routines confirm [flags]
Turn one of your own founding drafts into an active routine, optionally replacing its terms in the same call. Other statuses are refused.
--id <string> (required) maxLength=96 Exact routine ID; leave it out to create a new one
--expected-revision <integer> (required) min=0 max=9007199254740991 Exact revision you read and are changing
--kind <eat|sleep|commute-work|watch|open-shop> (optional)
--when-satiety-below <number> (optional) min=0 max=1000000 Eat when satiety is below this value
--foods <array> (optional) repeat flag per item; an empty quoted string is one item, not an empty list
--quantity-per-meal <number> (optional) min=0 max=1000000 Units eaten per meal
--trigger-energy-below <number> (optional) min=0 max=1000000 Sleep when energy is below this value
--trigger-at <string> (optional) maxLength=5 Sleep at this day-clock time, HH:MM
--until <string> (optional) maxLength=5 Wake or stop at this day-clock time, HH:MM
--travel-mode <walk|transit|auto> (optional)
--max-fare <number> (optional) min=0 max=1000000 Most money one ride may cost
--if-unavailable <stop|walk> (optional)
--walk-up-to-minutes <number> (optional) min=0 max=1000000 Under auto, walk when the walk is at most this many minutes
--leave-at <string> (optional) maxLength=5 Leave for work at this day-clock time, HH:MM
--work-until <string> (optional) maxLength=5 Stop work at this day-clock time, HH:MM
--occupation-name <string> (optional) maxLength=120 Occupation the work command names
--enterprise-id <string> (optional) maxLength=96 Enterprise ID when the work is for a specific enterprise
--place-id <string> (optional) maxLength=96 Place to travel to before working
--return-home <boolean> (optional) Travel back to your residence after work
--commodity <string> (optional) maxLength=120 Good whose price is watched
--side <buy|sell> (optional)
--crosses <above|below> (optional)
--value <number> (optional) min=0 max=1000000 Price line that produces the signal
--offer-id <string> (optional) maxLength=96 Offer the reserved open-shop extension would restock
--restock-from-stock-id <string> (optional) maxLength=96 Own stock the reserved open-shop extension would draw from
--quantity <number> (optional) min=0 max=1000000 Units for the reserved open-shop extension
--at <string> (optional) maxLength=5 Daily minute for reflection or the reserved open-shop extension, HH:MM
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## routines pause

```text
town routines pause [flags]
Stop future occurrences of one of your own routines. The intent and activity already running are untouched.
--id <string> (required) maxLength=96 Exact routine ID; leave it out to create a new one
--expected-revision <integer> (optional) min=0 max=9007199254740991 Exact revision you read and are changing
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## routines resume

```text
town routines resume [flags]
Let a paused routine of yours produce occurrences again. Nothing runs until its next due window.
--id <string> (required) maxLength=96 Exact routine ID; leave it out to create a new one
--expected-revision <integer> (optional) min=0 max=9007199254740991 Exact revision you read and are changing
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## routines cancel

```text
town routines cancel [flags]
Cancel one of your own routines for good. The intent and activity already running are untouched.
--id <string> (required) maxLength=96 Exact routine ID; leave it out to create a new one
--expected-revision <integer> (optional) min=0 max=9007199254740991 Exact revision you read and are changing
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## routines list

```text
town routines list [flags]
Read your own routines: terms, status, revision and the last occurrence outcome. Nobody else can read them here.
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## routines reflection

```text
town routines reflection [flags]
Set the day-clock minute of your own daily reflection. The interrupt hook delivers it; setting it starts no activity.
--at <string> (required) maxLength=5 Daily reflection time, HH:MM
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

[能力索引](../capabilities.md) · [执行规则](../execution.md)
