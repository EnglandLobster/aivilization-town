/**
 * The civilization definition and its founding checks (W5 Wave 0, RFC W5 §4, §6 S3).
 *
 * A civilization is orchestration over towns, never one merged state (D1): its definition names the
 * member towns (each a content-addressed `TownDefinition`), the trunk lines between them and the
 * epoch length. It is content-addressed like a town definition. The checks below are structural
 * and run once when a civilization is founded; every failure is an error.
 *
 * - CF1 every envelope kind's minimum latency on every line is at least `epochMs`;
 * - CF2 every member has the same day length and start instant;
 * - CF3 the members' id namespaces are disjoint (no prefix is a prefix of another);
 * - CF4 a good several members name has the same catalogue entry and unit weight everywhere;
 * - CF5 the lines connect every member, and each member embeds exactly its own lines;
 * - CF6 each member names a passenger and a freight station among its places' templates.
 *
 * No business logic: this decides whether a civilization may be founded, nothing else.
 */
import { canonicalJsonDigest } from '@aivilization/sim-core';
import type { TownDefinition } from './townDefinition';
import { assertInterTownRoute, type InterTownRouteTerms } from './interTownTradeTerms';

export const CIVILIZATION_DEFINITION_VERSION = 'civilization-definition-v1' as const;

export type CivilizationMember = {
  readonly townId: string;
  readonly namespacePrefix: string;
  readonly definitionId: string;
  readonly definitionDigest: string;
};

export type CivilizationDefinition = {
  readonly version: typeof CIVILIZATION_DEFINITION_VERSION;
  readonly id: string;
  readonly epochMs: number;
  readonly dayLengthMs: number;
  readonly startsAt: number;
  readonly towns: readonly CivilizationMember[];
  readonly routes: readonly InterTownRouteTerms[];
  /** Total active member town count when explicitly recorded (optional for legacy digests). */
  readonly townCount?: number;
  /** Outside World Node 0 valve scale derived from townCount or explicit override (optional). */
  readonly outsideValveScale?: number;
};

export const CIVILIZATION_FOUNDING_CHECKS = ['CF1', 'CF2', 'CF3', 'CF4', 'CF5', 'CF6'] as const;

export function civilizationDefinitionDigest(definition: CivilizationDefinition): string {
  return canonicalJsonDigest(definition);
}

const HOUR_MS = 3_600_000;

/** The least latency of each envelope family on a line (a departure can be no earlier than now). */
export function minimumRouteLatencies(route: InterTownRouteTerms): {
  readonly message: number;
  readonly shipment: number;
  readonly journey: number;
  readonly gazette: number;
} {
  return {
    message: route.messageLatencyMs,
    shipment: Math.ceil((route.distanceKm / route.freight.speedKmPerHour) * HOUR_MS),
    journey: Math.ceil((route.distanceKm / route.passenger.speedKmPerHour) * HOUR_MS),
    gazette: route.gazetteLatencyMs,
  };
}

/**
 * Every founding-check failure, as `CFn:<detail>`; empty when the civilization may be founded.
 * `towns` are the member definitions, in any order.
 */
export function civilizationFoundingFailures(
  definition: CivilizationDefinition,
  towns: readonly TownDefinition[],
): string[] {
  const failures: string[] = [];
  if (definition.version !== CIVILIZATION_DEFINITION_VERSION) failures.push('shape:version');
  if (!Number.isSafeInteger(definition.epochMs) || definition.epochMs <= 0)
    failures.push('shape:epochMs');
  const members = new Map(definition.towns.map((member) => [member.townId, member]));
  if (members.size !== definition.towns.length || members.size < 2) failures.push('shape:towns');
  const byId = new Map<string, TownDefinition>();
  for (const town of towns) {
    const townId = town.civ?.trade?.federation?.townId;
    if (townId === undefined) failures.push(`shape:not-federated:${town.id}`);
    else byId.set(townId, town);
  }
  for (const member of definition.towns) {
    const town = byId.get(member.townId);
    if (town === undefined) failures.push(`shape:missing-town:${member.townId}`);
    else if (town.id !== member.definitionId) failures.push(`shape:definition-id:${member.townId}`);
  }
  for (const route of definition.routes) {
    try {
      assertInterTownRoute(route);
    } catch (error) {
      failures.push(`shape:${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    // CF1: no envelope can arrive inside the epoch it was sent in.
    for (const [family, latency] of Object.entries(minimumRouteLatencies(route)))
      if (latency < definition.epochMs) failures.push(`CF1:${route.routeId}:${family}`);
    for (const townId of route.towns)
      if (!members.has(townId)) failures.push(`CF5:unknown-town:${route.routeId}:${townId}`);
  }
  // CF2: one clock.
  for (const [townId, town] of byId) {
    const federation = town.civ!.trade!.federation!;
    if (
      federation.dayLengthMs !== definition.dayLengthMs ||
      federation.startsAt !== definition.startsAt ||
      federation.epochMs !== definition.epochMs
    )
      failures.push(`CF2:${townId}`);
    if (federation.civilizationId !== definition.id) failures.push(`shape:civilization:${townId}`);
  }
  // CF3: disjoint namespaces.
  const prefixes = definition.towns.map((member) => [member.townId, member.namespacePrefix]);
  for (const [townId, prefix] of prefixes) {
    const town = byId.get(townId!);
    if (town !== undefined && town.civ!.trade!.federation!.namespacePrefix !== prefix)
      failures.push(`CF3:prefix-mismatch:${townId}`);
    for (const [otherId, other] of prefixes)
      if (otherId !== townId && (prefix === '' || other!.startsWith(prefix!)))
        failures.push(`CF3:${townId}:${otherId}`);
  }
  // CF4: a shared good means the same thing everywhere.
  const goods = new Map<string, { readonly townId: string; readonly digest: string }>();
  const weights = new Map<string, { readonly townId: string; readonly kg: number }>();
  for (const [townId, town] of byId) {
    for (const good of town.economy.goods.goods) {
      const digest = canonicalJsonDigest(good);
      const seen = goods.get(good.name);
      if (seen === undefined) goods.set(good.name, { townId, digest });
      else if (seen.digest !== digest) failures.push(`CF4:good:${good.name}:${townId}`);
    }
    for (const good of town.w1?.port.goods ?? []) {
      const seen = weights.get(good.commodity);
      if (seen === undefined) weights.set(good.commodity, { townId, kg: good.unitWeightKg });
      else if (seen.kg !== good.unitWeightKg)
        failures.push(`CF4:weight:${good.commodity}:${townId}`);
    }
  }
  // CF5: connected, and each member embeds exactly its own lines.
  const reached = new Set<string>(definition.towns.slice(0, 1).map((member) => member.townId));
  for (let grown = true; grown; ) {
    grown = false;
    for (const route of definition.routes) {
      const [left, right] = route.towns;
      if (reached.has(left) !== reached.has(right)) {
        reached.add(left);
        reached.add(right);
        grown = true;
      }
    }
  }
  for (const member of definition.towns)
    if (!reached.has(member.townId)) failures.push(`CF5:unreached:${member.townId}`);
  for (const [townId, town] of byId) {
    const own = definition.routes.filter((route) => route.towns.includes(townId));
    if (canonicalJsonDigest(town.civ!.trade!.federation!.routes) !== canonicalJsonDigest(own))
      failures.push(`CF5:embedded-routes:${townId}`);
  }
  // CF6: both stations are named (walk reachability is checked on the founded layout).
  for (const [townId, town] of byId) {
    const federation = town.civ!.trade!.federation!;
    if (federation.passengerStationId === federation.freightStationId)
      failures.push(`CF6:one-station:${townId}`);
  }
  return [...new Set(failures)];
}
