/**
 * Semantic map layout for the living map.
 *
 * Locations carry a normalized, **center-based** `mapPosition` rect in the observation contract
 * (the same shape the canonical map uses). This module turns those rects into pixel geometry for
 * one SVG view box, and places each person inside the location they were recorded at with a
 * deterministic drift — no randomness, no route inference. A location without a recorded rect
 * gets a deterministic grid slot and is labelled as a semantic position in the UI.
 *
 * The drift mirrors `client/map/logic/interpolation.js` (FNV-1a hash → sine periods); it is a
 * visualization of "inside this place", never a claim about where inside the building someone is.
 */
import type { PersonDot, PlaceKindGroup, PlaceNode, SocietyFrame, SocietyPlace } from '../model';
import { PLACE_GROUP_LABELS } from '../model';
import { hashAgentId } from '../../map/logic/interpolation.js';
import { stageView } from './stage';

export const MAP_VIEW = { width: 1000, height: 470, padding: 30 } as const;

const DRIFT_MARGIN = 0.02;
const DRIFT_PERIOD_MIN_MS = 9_000;
const DRIFT_PERIOD_SPAN_MS = 7_000;
const TWO_PI = Math.PI * 2;

const KIND_GROUPS: Record<string, PlaceKindGroup> = {
  residence: 'residence',
  housing: 'residence',
  home: 'residence',
  household: 'residence',
  market: 'commerce',
  shop: 'commerce',
  store: 'commerce',
  food: 'commerce',
  restaurant: 'commerce',
  cafe: 'commerce',
  bakery: 'commerce',
  office: 'commerce',
  healthcare: 'health',
  clinic: 'health',
  hospital: 'health',
  pharmacy: 'health',
  education: 'education',
  school: 'education',
  academy: 'education',
  library: 'education',
  social: 'civic',
  civic: 'civic',
  public: 'civic',
  'town-square': 'civic',
  square: 'civic',
  park: 'civic',
  government: 'civic',
  production: 'production',
  workshop: 'production',
  factory: 'production',
  farm: 'production',
  mine: 'production',
};

export function placeKindGroup(kind: string): PlaceKindGroup {
  return KIND_GROUPS[kind.trim().toLowerCase()] ?? 'other';
}

export function humanizeResidentId(id: string): string {
  const match = /^resident-(\d+)$/.exec(id);
  return match?.[1] ? `居民 ${match[1]}` : id;
}

export function humanizePlaceId(id: string): string {
  return id
    .replaceAll(/[-_]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
    .trim();
}

export function initialOf(name: string, id: string): string {
  const digits = /(\d+)$/.exec(id)?.[1];
  if (digits) return digits.slice(-2);
  const trimmed = name.trim();
  return trimmed ? ([...trimmed][0]?.toUpperCase() ?? '?') : '?';
}

export function personTone(id: string): number {
  return hashAgentId(id) % 6;
}

/** A deterministic grid slot (normalized, center-based) for a place without a recorded rect. */
export function gridSlot(
  index: number,
  count: number,
): { x: number; y: number; width: number; height: number } {
  const total = Math.max(1, count);
  const columns = Math.max(1, Math.ceil(Math.sqrt(total)));
  const rows = Math.max(1, Math.ceil(total / columns));
  const cellWidth = 1 / columns;
  const cellHeight = 1 / rows;
  const column = index % columns;
  const row = Math.floor(index / columns);
  return {
    x: cellWidth * (column + 0.5),
    y: cellHeight * (row + 0.5),
    width: cellWidth * 0.78,
    height: cellHeight * 0.72,
  };
}

function clampRect(rect: { x: number; y: number; width: number; height: number }) {
  const width = Math.min(1, Math.max(0.04, rect.width));
  const height = Math.min(1, Math.max(0.04, rect.height));
  const x = Math.min(1 - width / 2, Math.max(width / 2, rect.x));
  const y = Math.min(1 - height / 2, Math.max(height / 2, rect.y));
  return { x, y, width, height };
}

function validRect(
  place: SocietyPlace,
): { x: number; y: number; width: number; height: number } | null {
  const position = place.mapPosition;
  if (!position) return null;
  const values = [position.x, position.y, position.width, position.height];
  if (!values.every((value) => Number.isFinite(value))) return null;
  if (position.width <= 0 || position.height <= 0) return null;
  return clampRect(position);
}

function toPixels(
  normalized: { x: number; y: number; width: number; height: number },
  view: { width: number; height: number; padding: number },
) {
  const usableWidth = view.width - view.padding * 2;
  const usableHeight = view.height - view.padding * 2;
  const width = normalized.width * usableWidth;
  const height = normalized.height * usableHeight;
  const centerX = view.padding + normalized.x * usableWidth;
  const centerY = view.padding + normalized.y * usableHeight;
  return {
    rect: { x: centerX - width / 2, y: centerY - height / 2, width, height },
    center: { x: centerX, y: centerY },
  };
}

/**
 * Build one node per place. `extraIds` covers a frame that names a location the places catalogue
 * omits, so a person is never dropped off the map.
 */
export function buildPlaceNodes(
  places: readonly SocietyPlace[],
  extraIds: readonly string[] = [],
  view = MAP_VIEW,
): PlaceNode[] {
  const known = new Set(places.map((place) => place.locationId));
  const extras = extraIds.filter((id, index) => !known.has(id) && extraIds.indexOf(id) === index);
  const missing: SocietyPlace[] = [
    ...places.filter((place) => validRect(place) === null),
    ...extras.map((locationId) => ({
      locationId,
      kind: 'unknown',
      present: 0,
      traffic: [],
      residential: false,
    })),
  ];
  const slots = new Map<string, { x: number; y: number; width: number; height: number }>();
  missing.forEach((place, index) => slots.set(place.locationId, gridSlot(index, missing.length)));

  return places
    .map((place) => {
      const normalized = validRect(place) ?? slots.get(place.locationId) ?? gridSlot(0, 1);
      const pixels = toPixels(normalized, view);
      const group = placeKindGroup(place.kind);
      return {
        locationId: place.locationId,
        label: place.displayName ?? humanizePlaceId(place.locationId),
        kind: place.kind,
        group,
        groupLabel: PLACE_GROUP_LABELS[group],
        normalized,
        rect: pixels.rect,
        center: pixels.center,
        residential: place.residential,
        present: place.present,
        semantic: validRect(place) === null,
      };
    })
    .concat(
      extras.map((locationId, index) => {
        const normalized = slots.get(locationId) ?? gridSlot(index, extras.length);
        const pixels = toPixels(normalized, view);
        return {
          locationId,
          label: humanizePlaceId(locationId),
          kind: 'unknown',
          group: 'other' as const,
          groupLabel: PLACE_GROUP_LABELS.other,
          normalized,
          rect: pixels.rect,
          center: pixels.center,
          residential: false,
          present: 0,
          semantic: true,
        };
      }),
    );
}

/** Deterministic in-rect drift for a person, in normalized center-based coordinates. */
export function driftInside(
  id: string,
  rect: { x: number; y: number; width: number; height: number },
  atMs: number,
): { x: number; y: number } {
  const hash = hashAgentId(id);
  const halfWidth = Math.max(0, rect.width / 2 - DRIFT_MARGIN);
  const halfHeight = Math.max(0, rect.height / 2 - DRIFT_MARGIN);
  const periodX = DRIFT_PERIOD_MIN_MS + (hash % DRIFT_PERIOD_SPAN_MS);
  const periodY = DRIFT_PERIOD_MIN_MS + ((hash >>> 8) % DRIFT_PERIOD_SPAN_MS);
  const phaseX = ((hash >>> 16) % 1024) / 1024;
  const phaseY = ((hash >>> 4) % 1024) / 1024;
  const angleX = (atMs / periodX + phaseX) * TWO_PI;
  const angleY = (atMs / periodY + phaseY) * TWO_PI;
  return {
    x: rect.x + halfWidth * Math.sin(angleX),
    y: rect.y + halfHeight * Math.sin(angleY),
  };
}

/** Place every person of a frame on the map. A person is drawn only at the committed place. */
export function personDots(
  frame: SocietyFrame,
  nodes: readonly PlaceNode[],
  atMs: number,
  view = MAP_VIEW,
): PersonDot[] {
  const byId = new Map(nodes.map((node) => [node.locationId, node]));
  const usableWidth = view.width - view.padding * 2;
  const usableHeight = view.height - view.padding * 2;
  return frame.people.flatMap((person) => {
    const node = byId.get(person.locationId);
    if (!node) return [];
    const normalized = driftInside(person.residentId, node.normalized, atMs);
    const name = person.displayName ?? humanizeResidentId(person.residentId);
    const dot: PersonDot = {
      residentId: person.residentId,
      name,
      initial: initialOf(name, person.residentId),
      tone: personTone(person.residentId),
      locationId: person.locationId,
      placeLabel: node.label,
      stage: person.activity.stage,
      x: view.padding + normalized.x * usableWidth,
      y: view.padding + normalized.y * usableHeight,
      ...(person.activity.detail === undefined ? {} : { detail: person.activity.detail }),
    };
    return [dot];
  });
}

/** Width of an activity badge pill, in pixels, from its label. */
export function badgeWidth(label: string): number {
  const characters = [...label].length;
  return Math.max(44, Math.min(126, characters * 14 + 18));
}

export function badgeHeight(): number {
  return 20;
}

/** The badge occupies the space above a dot; keep it inside the view box. */
export function badgeTop(y: number): number {
  return y - 30;
}

export function stageDotClass(stage: string): string {
  return `soc-stage-${stageView(stage).tone}`;
}

/** True when every person in the frame resolved to a node (used by the smoke test). */
export function unmappedPeople(frame: SocietyFrame, nodes: readonly PlaceNode[]): string[] {
  const ids = new Set(nodes.map((node) => node.locationId));
  return frame.people.filter((person) => !ids.has(person.locationId)).map((p) => p.residentId);
}
