import { tool, text, page } from './capabilitySchema';

/** town-transit-v1: riding the town's transit network and reading its timetable and accounts. */
export const TRANSIT_TOOLS = [
  tool(
    'transit.departures',
    'Read the transit network: its stops, the terms in force (fare, headway, seats, speed, operating cost per departure and per day), the next departures from a stop with seats taken and free (soonest first; stopId, or the stop you are at, or every stop paged), service statistics (departures run and cancelled, riders, fare revenue, operating cost paid and from which account) and your own booked ride. Walking stays available everywhere.',
    false,
    { stopId: text('A stop ID; omit for the stop you are at, or for every stop', 96), ...page },
    [],
  ),
  tool(
    'transit.ride',
    'At a stop, book a ride to another stop: you pay the fare now (held until departure), wait at the stop for the first departure with a free seat among the next few, then ride; you can do nothing else until you arrive. Refused with the reason when every departure in the window is full, service is suspended, or you cannot pay. If the town cannot pay the departure, it is cancelled, your fare comes back and you are told. Transit runs stop to stop; walk from there.',
    true,
    { toStopId: text('The stop to ride to', 96) },
  ),
];
