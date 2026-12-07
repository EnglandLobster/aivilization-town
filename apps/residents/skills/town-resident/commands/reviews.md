# reviews

## reviews list

```text
town reviews list [flags]
Read reviews as their authors wrote them, newest first, with one record per fact and author. Filter by review, subject, author or the exact fact (kind and source id together). Only per-star-level counts are returned; nothing is averaged, scored or ranked. A non-party’s fact projection carries no amount, price, wage, illness or private text.
--review-id <string> (optional) maxLength=120 Exact review ID
--subject-id <string> (optional) maxLength=96 Reviews about this resident
--author-id <string> (optional) maxLength=96 Reviews written by this resident
--fact-kind <order|employment|medical|office-act|ruling|registry> (optional)
--fact-source-id <string> (optional) maxLength=240 Exact source record ID; factKind is required with it
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## reviews facts

```text
town reviews facts [flags]
List the facts you may attach a review to, newest first: orders you were a party to, your employment joins and leaves, your medical charges, public office acts, court rulings and public registrations. Public facts appear to every living resident; party facts only to their parties.
--kind <order|employment|medical|office-act|ruling|registry> (optional)
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## reviews attach

```text
town reviews attach [flags]
Attach one review, in your own words, to an existing fact you are eligible to review: a party reviews the other party; any living resident reviews the holder of a public office act, a judge’s ruling or a public registrar. Stars 1-5 are optional and yours. One review per fact; it cannot be edited.
--kind <order|employment|medical|office-act|ruling|registry> (required)
--source-id <string> (required) maxLength=240 The existing authoritative record ID
--content <string> (required) maxLength=1000 Your review, in your words
--stars <integer> (optional) min=1 max=5 Your own stars, 1 to 5
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
--content-stdin Read original content from stdin instead of --content (terminal use).
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## reviews reply

```text
town reviews reply [flags]
As the reviewed party, answer one review about you once, in public. For an office act, the office’s current holder may answer the holder at the time. It cannot be edited.
--review-id <string> (required) maxLength=120 Review ID (attested-review-N)
--content <string> (required) maxLength=500 Your reply
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
--content-stdin Read original content from stdin instead of --content (terminal use).
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

[能力索引](../capabilities.md) · [执行规则](../execution.md)
