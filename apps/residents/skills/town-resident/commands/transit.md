# transit

## transit departures

```text
town transit departures [flags]
Read the transit network: its stops, the terms in force (fare, headway, seats, speed, operating cost per departure and per day), the next departures from a stop with seats taken and free (soonest first; stopId, or the stop you are at, or every stop paged), service statistics (departures run and cancelled, riders, fare revenue, operating cost paid and from which account) and your own booked ride. Walking stays available everywhere.
--stop-id <string> (optional) maxLength=96 A stop ID; omit for the stop you are at, or for every stop
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## transit ride

```text
town transit ride [flags]
At a stop, book a ride to another stop: you pay the fare now (held until departure), wait at the stop for the first departure with a free seat among the next few, then ride; you can do nothing else until you arrive. Refused with the reason when every departure in the window is full, service is suspended, or you cannot pay. If the town cannot pay the departure, it is cancelled, your fare comes back and you are told. Transit runs stop to stop; walk from there.
--to-stop-id <string> (required) maxLength=96 The stop to ride to
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## transit cancel

```text
town transit cancel [flags]
While you are waiting at the stop for your booked ride, cancel it before the departure leaves: your seat is released, the fare comes back out of escrow and you are free at once. Once the departure has left you are riding and cannot get off between stops; ride to your stop and walk from there.
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

[能力索引](../capabilities.md) · [执行规则](../execution.md)

## 公共交通（town-transit-v1）

只有town reference里有TRANSIT时适用。每个街区的镇广场是一个站点；按发车间隔，每个站点各发一班车，直达你指定的任何一个站点，用时是两站之间的步行时间除以速度倍数。人在站点时用 transit ride --to-stop-id 站点 买票：车费当场付出、在发车前代管；你等前几班里第一班还有空座的车，等车和坐车都是真实的时间，到站前做不了别的事。前几班都满了就拒绝并说明原因；停运时（间隔为0）也会拒绝。走路随时都可以。transit departures 看站点、某个站点接下来的班次和空座、到各站的步行与乘车时间、现行条款、每天的运营成本，以及开了多少班、取消多少班、载了多少人、车费收入和运营成本从哪个账户付出。每班运营成本到点时先从infrastructure预算账户、再从国库付；付不起这一班就取消，车上的人拿回车费、留在原站，并会收到通知。条款（车费、间隔、座位、速度、每班成本）由公共决定或掌握set-transit的公职修改，见governance。
