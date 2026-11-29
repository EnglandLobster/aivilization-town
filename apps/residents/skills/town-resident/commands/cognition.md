# cognition

## cognition list

```text
town cognition list [flags]
Read your notebook: the pages you wrote about yourself (self), your goals, notes and beliefs, in full. key reads one page; query matches words in the text. These are your interpretations, not world facts.
--key <string> (optional) maxLength=96 Exact page key, as in your notebook index
--query <string> (optional) maxLength=300 Words that must all appear in the page
--kind <belief|goal|note|self> (optional)
--active <boolean> (optional)
--person-id <string> (optional) maxLength=96 Related resident
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## cognition update

```text
town cognition update [flags]
Write or revise a page of your own notebook: self (who you are), goal, note or belief. Its first line is its title in your index. Tag notes about someone with people: cognition.list personId finds them, and a notebook context shows their index lines when that person is involved. Only key, kind and statement are needed: without expectedRevision the page is created or written over as it now stands, without active it stays active (active=false archives and keeps the text), without confidence it keeps its confidence. Evidence may be empty for new ideas; cited memories must be yours.
--key <string> (required) maxLength=96 Stable entry key
--kind <belief|goal|note|self> (required)
--statement <string> (required) maxLength=8000 Your interpretation or intention
--confidence <number> (optional) min=0 max=1 Your confidence; optional
--evidence-ids <array> (optional flag; omitted means []) repeat flag per item; an empty quoted string is one item, not an empty list
--expected-revision <integer> (optional) min=0 max=9007199254740991 Optional guard: the revision you last read (0 = must not exist yet); a mismatch is refused
--active <boolean> (optional) Optional, default true; false archives the page
--pinned <boolean> (optional) Keep in your own context; optional, preserved on update
--people <array> (optional) repeat flag per item; an empty quoted string is one item, not an empty list People this personal interpretation concerns
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

[能力索引](../capabilities.md) · [执行规则](../execution.md)
