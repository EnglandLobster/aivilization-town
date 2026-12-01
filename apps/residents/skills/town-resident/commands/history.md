# history

## history list

```text
town history list [flags]
The town's public history (official archive), newest first: elections, office acts, public decisions and reversals, rulings, arrivals and deaths, enterprises founded and closed, associations listed, places of sale opened. Each line is a committed fact with its time, the people and record IDs, and where to read the full record. Optionally one kind and/or one resident.
--kind <election|office-act|decision|reversal|ruling|arrival|death|enterprise-founded|enterprise-closed|organization-listed|shop-opened> (optional)
--resident-id <string> (optional) maxLength=96 Only lines naming this resident
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

[能力索引](../capabilities.md) · [执行规则](../execution.md)
