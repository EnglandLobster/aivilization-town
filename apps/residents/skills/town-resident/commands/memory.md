# memory

## memory search

```text
town memory search [flags]
Search your experience archive, newest first. Narrow by text, person or simulation time; results link to original records. Where the context has a notebook (resident-memory-v1), one search reads a fixed window: continue older with cursor=nextCursor instead of offset.
--query <string> (optional) maxLength=300 Words to search
--person-id <string> (optional) maxLength=96 Related person
--after <integer> (optional) min=0 max=9007199254740991 Exclusive earliest observation time
--before <integer> (optional) min=0 max=9007199254740991 Exclusive latest observation time
--source-id <string> (optional) maxLength=240 Exact document, message or event source ID
--location-id <string> (optional) maxLength=96 Observed location ID
--cursor <integer> (optional) min=0 max=9007199254740991 nextCursor of the previous search, to continue with older experiences
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## memory read

```text
town memory read [flags]
Read one of your experiences including event sources. Another resident memory is private.
--id <string> (required) maxLength=200 Experience ID
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

[能力索引](../capabilities.md) · [执行规则](../execution.md)
