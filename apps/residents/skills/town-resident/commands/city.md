# city

## city mine

```text
town city mine [flags]
List your own roles beyond an ordinary resident, from committed facts: public seats, district offices, commercial-bank seats, charter grants and enterprises you own, each with what it governs, since when, and the town groups (and this town’s operations) it works through. The answer differs by who asks; the operation is the same for everyone.
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## city query

```text
town city query [flags]
Read one city app by name (market, reviews, work, life, bank, government) and one view it lists. Lists are newest first by time, ties by record ID, with total, start, end and revision. Facts are shown by their §4.4 visibility; nothing is scored, averaged, ranked or recommended.
--app <market|reviews|work|life|bank|government> (required)
--operation <string> (optional) maxLength=64 View to read, as listed by the app catalogue (for example offers, orders, posts, account, decisions)
--args <object> (optional) View filters: residentId, sellerId, commodity, subjectId, factKind, factSourceId, query, offset, limit
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## city act

```text
town city act [flags]
Do one business operation through a city app. The operation names a catalogue entry; it runs the exact existing capability (same checks, same events) and returns that capability result. No new money, title or permission is created by the facade.
--app <market|reviews|work|life|bank|government> (required)
--operation <string> (required) maxLength=64 Act entry, as listed by the app catalogue (for example publish-offer, create-order, apply-job, deposit, propose)
--args <object> (optional) The exact arguments of the underlying capability
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## city review

```text
town city review [flags]
Attach one review to an existing fact, or reply once as the reviewed party, through the one shared review record. The text is your own words; stars are optional and yours. A duplicate (fact, you) is refused and only per-band counts are shown.
--app <market|reviews|work|life|bank|government> (required)
--operation <string> (required) maxLength=64 Review entry: attach or reply
--args <object> (optional) attach: {factKind, sourceId, text, stars?}; reply: {reviewId, text}
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## city observe

```text
town city observe [flags]
Read your own state, location/people, public destinations, market, rules, running action, or fiscal tax/subsidy aggregates. Fiscal is a bounded historical subset, not a complete treasury ledger; use its cursor. Others private state is not visible.
--view <self|location|locations|market|rules|action|study|qualifications|labor|enterprises|fiscal> (required)
--section <string> (optional) maxLength=200 Rule group (index lists names), your exact own session ID when view=study/labor, or a good (or service) when view=market to read its recent town prices
--cursor <string> (optional) maxLength=160 Only view=fiscal: use its returned nextCursor for older facts; do not use section/offset/limit for this view.
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

[能力索引](../capabilities.md) · [执行规则](../execution.md)
