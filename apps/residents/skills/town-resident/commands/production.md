# production

## production gather

```text
town production gather [flags]
Reserve units of a finite source for actual labor into a stock at that same location; sourceId and quantity are enough, and forSeconds also starts your own work now. Nothing is harvested until someone personally works. Cancellation returns unearned material to its original source.
--enterprise-id <string> (optional) maxLength=96 Optional explicit employer paying the assigned workers from its real account; requires productive employment mode and current employer authority
--id <string> (optional) maxLength=96 New batch ID; left out: one is made
--stock-id <string> (optional) maxLength=96 Stock at the source; left out: your own stock there, made if you have none
--expected-revision <integer> (optional) min=0 max=9007199254740991 Stock revision you read; left out: as it now stands (your own)
--source-id <string> (required) maxLength=96 Exact resource ID
--source-revision <integer> (optional) min=0 max=9007199254740991 Source revision you read; left out: as it now stands
--quantity <integer> (required) min=0 max=100 Whole units
--product-name <string> (optional) maxLength=120 Resident name; left out: the source's good
--description <string> (optional) maxLength=2000 Original description; left out: none
--workers <array> (optional) repeat flag per item; an empty quoted string is one item, not an empty list minItems=1 Resident IDs permitted to work; left out: you alone. Authorization does not start anyone; each person starts independently.
--for-seconds <integer> (optional) min=1 max=86400 Also start your own work on it now, for this many simulated seconds
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## production recipes

```text
town production recipes [flags]
Read the versioned supported conversions, materials, work and effort costs. Product names cannot invent new physical effects.
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## production products

```text
town production products [flags]
Read resident-defined products (resident-products-v1): the public rule, limits, seeded goods with their effects, then products in the order they were defined, or one by ID.
--id <string> (optional) maxLength=48 One product ID
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## production define

```text
town production define [flags]
Define a new product as a recipe over existing goods (resident-products-v1). Its satiety and utility per unit are what its inputs supply, divided by the units made; work is at least one minute per input unit. A public, permanent definition under your name: anyone may then make it with town production create --recipe-id ID. A name grants no effect or value.
--id <string> (required) maxLength=48 New product ID: 2-48 lowercase letters, digits or -
--name <string> (required) maxLength=60 Your product name
--description <string> (optional) maxLength=300 Your description
--inputs <object> (required) JSON object of existing goods (seeded or earlier products) to whole units per batch unit, e.g. {"Wheat":2,"Apple":1}
--output-quantity <integer> (optional) min=1 max=20 Units made per batch unit, at most the input units
--work-ms <integer> (optional) min=0 max=9007199254740991 Work per batch unit in ms; default and minimum: 60000 per input unit
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## production list

```text
town production list [flags]
List production orders you may inspect as authorized worker or stock reader/controller.
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## production read

```text
town production read [flags]
Read immutable recipe, actual progress and held inputs. A planned order is not completed output.
--id <string> (required) maxLength=96 Exact resource ID
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## production create

```text
town production create [flags]
Current stock controller reserves real inputs for a named product using a registered recipe and willing workers; recipeId and quantity are enough, and forSeconds also starts your own work now. Nobody is made to work.
--enterprise-id <string> (optional) maxLength=96 Optional explicit employer paying the assigned workers from its real account; requires productive employment mode and current employer authority
--id <string> (optional) maxLength=96 New batch ID; left out: one is made
--stock-id <string> (optional) maxLength=96 Stock holding the inputs; left out: your own stock here
--expected-revision <integer> (optional) min=0 max=9007199254740991 Revision you read; left out: as it now stands (your own)
--recipe-id <string> (required) maxLength=96 Exact resource ID
--quantity <integer> (required) min=0 max=100 Whole product units
--product-name <string> (optional) maxLength=120 Resident product name; left out: the recipe's output
--description <string> (optional) maxLength=2000 Original description; left out: none
--workers <array> (optional) repeat flag per item; an empty quoted string is one item, not an empty list minItems=1 Resident IDs permitted to work; left out: you alone. Authorization does not start anyone; each person starts independently.
--for-seconds <integer> (optional) min=1 max=86400 Also start your own work on it now, for this many simulated seconds
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## production start

```text
town production start [flags]
Personally work while present, capable and idle with an available workstation where required. Give --until, an absolute simulation deadline, or --for-seconds, a duration from now. Partial work is allowed; asking for more than the work left or the longest shift (workWindow in town production read) ends with the work. Leave early with town production leave; output requires actual labor.
--id <string> (required) maxLength=96 Exact resource ID
--expected-revision <integer> (optional) min=0 max=9007199254740991 Revision you read; left out: as it now stands (you are listed)
--until <integer> (optional) min=0 max=9007199254740991 Simulation milliseconds
--for-seconds <integer> (optional) min=1 max=86400 Simulated seconds from now
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## production leave

```text
town production leave [flags]
Personally stop your own participation, preserving actual elapsed effort and progress for a later worker.
--id <string> (required) maxLength=96 Exact resource ID
--expected-revision <integer> (optional) min=0 max=9007199254740991 Revision you read; left out: as it now stands, for your own work on a batch you are listed on
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## production cancel

```text
town production cancel [flags]
Current stock controller cancels future work, returns unconsumed inputs, and retains actual completed outputs and labor facts.
--id <string> (required) maxLength=96 Exact resource ID
--expected-revision <integer> (optional) min=0 max=9007199254740991 Revision you read; left out: as it now stands, for your own stock
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

[能力索引](../capabilities.md) · [执行规则](../execution.md)
