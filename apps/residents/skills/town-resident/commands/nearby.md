# nearby

## nearby look

```text
town nearby look [flags]
Look around the place you are standing. Returns the people present (arrival order, capped with the real total), their pure activity stage, who is speaking with whom, active cash counters and public posts tied to this place, each capped with its total. It shows no one’s mood, stress, health, money or private words, and it cannot look at another place.
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## nearby speak

```text
town nearby speak [flags]
Say something face to face to up to the town limit of people who are standing here with you and not travelling. Where overhearing is on, the others here who are awake hear your words too, unless you whisper: a whisper reaches only the named recipients, and the others see only that you whispered. Where it is off, the words reach only the recipients and others see only that you are speaking with them. This is not a direct message and does not wake sleeping recipients until their next checkpoint. Leave recipientIds out to speak to everyone here who is not travelling and has not blocked you.
--recipient-ids <array> (optional) repeat flag per item; an empty quoted string is one item, not an empty list minItems=1 maxItems=20 Resident IDs present at your place; leave it out for everyone here
--content <string> (required) maxLength=8000 Your words
--whisper <boolean> (optional) Only the named recipients hear the words (where overhearing is on)
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
--content-stdin Read original content from stdin instead of --content (terminal use).
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## nearby speech

```text
town nearby speech [flags]
Read face-to-face statements you took part in (as speaker or recipient) or overheard where you stood, newest first. A whisper you were not named in shows no words.
--id <string> (optional) maxLength=200 One statement ID
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

[能力索引](../capabilities.md) · [执行规则](../execution.md)
