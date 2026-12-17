import { randomUUID } from 'node:crypto';
import { standingOf, temperamentOf } from '../residentAgentBrief';
import type { ResidentAgentInvoke, ResidentAgentToolOutcome } from '../residentAgentTools';
import type { TownConnection } from '../townConnection';
import { appendMemoryEvent, townRoster } from './memoryLog';
import {
  applyIntentionCall,
  INTENTION_HORIZON_LABELS,
  parseIntentionTemperament,
} from './intentions';
import {
  JOT_TEXT_CHARS,
  jotWeight,
  RESIDENT_INTENTIONS_VERSION,
  RESIDENT_MEMORY_V2_VERSION,
  type Intention,
  type TemperamentChange,
  type Jot,
  type JotAbout,
  type ResidentMemoryPolicy,
  type WorkingMemory,
} from './workingMemory';
import { detectNature, provenanceOfOwnMemory } from './provenance';

/**
 * resident-memory-v2's per-wake memory session. The dossier and `recall` read the snapshot frozen
 * at wake start; `remember` appends one `jot` event to the resident's own memory log and never
 * echoes it back into this wake. The session is private state of one wake, not a town fact.
 */
export type ResidentMemorySession = {
  readonly policy: ResidentMemoryPolicy;
  readonly turnId: string;
  /** The snapshot frozen when the wake began (recall and the dossier read this). */
  readonly snapshot: WorkingMemory;
  remember(
    args: Readonly<Record<string, unknown>>,
    connection: TownConnection,
    invoke: ResidentAgentInvoke,
  ): Promise<ResidentAgentToolOutcome>;
  recall(args: Readonly<Record<string, unknown>>): ResidentAgentToolOutcome;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

type PlaceName = { readonly id: string; readonly name: string };

function placesInContext(context: Readonly<Record<string, unknown>>): PlaceName[] {
  const places = new Map<string, PlaceName>();
  const add = (id: unknown, name: unknown) => {
    if (typeof id !== 'string' || id === '') return;
    if (!places.has(id))
      places.set(id, { id, name: typeof name === 'string' && name !== '' ? name : id });
  };
  const standing = standingOf(context);
  if (standing !== undefined) {
    if (standing.place !== null) add(standing.place.id, standing.place.name);
    if (standing.residence !== null) add(standing.residence.id, standing.residence.name);
  }
  const action = isObject(context.action) ? context.action : undefined;
  const travel = action !== undefined && isObject(action.travel) ? action.travel : undefined;
  if (travel !== undefined) add(travel.toLocationId, travel.toLocationName ?? travel.toLocationId);
  const place = isObject(context.place) ? context.place : undefined;
  if (place !== undefined) add(place.id, place.name);
  if (typeof context.placeId === 'string') add(context.placeId, context.placeName);
  const appointments = isObject(context.appointments) ? context.appointments.items : undefined;
  if (Array.isArray(appointments))
    for (const item of appointments.filter(isObject))
      if (typeof item.placeId === 'string') add(item.placeId, item.placeName ?? item.placeId);
  const placesBlock = isObject(context.places) ? context.places.items : context.places;
  if (Array.isArray(placesBlock))
    for (const item of placesBlock.filter(isObject)) add(item.id, item.name);
  return [...places.values()];
}

/** Whether a `when` string names a town clock time (only those set a reminder). */
export function looksLikeTownTime(text: string): boolean {
  const trimmed = text.trim();
  if (/\d{1,2}\s*[:：]\s*\d{2}/u.test(trimmed)) return true;
  if (/\d{1,2}\s*[点时]/u.test(trimmed)) return true;
  if (/(?:第\s*\d+\s*天|明天|后天|今晚|明早|明晚|\d+\s*(?:小时|天)后)/u.test(trimmed)) return true;
  return false;
}

function resolveAbout(
  about: string,
  people: ReadonlyMap<string, string>,
  places: readonly PlaceName[],
): { readonly resolved: JotAbout; readonly personIds: string[]; readonly placeIds: string[] } {
  if (people.has(about)) {
    const name = people.get(about) ?? about;
    return {
      resolved: { kind: 'person', id: about, name },
      personIds: [about],
      placeIds: [],
    };
  }
  const person = [...people].find(([, name]) => name === about);
  if (person !== undefined)
    return {
      resolved: { kind: 'person', id: person[0], name: person[1] },
      personIds: [person[0]],
      placeIds: [],
    };
  const placeById = places.find((place) => place.id === about);
  const placeByName = places.find((place) => place.name === about);
  const place = placeById ?? placeByName;
  if (place !== undefined)
    return {
      resolved: { kind: 'place', id: place.id, name: place.name },
      personIds: [],
      placeIds: [place.id],
    };
  if (/^A\d+(?:\.\d+)?$/iu.test(about)) {
    const id = about.toUpperCase();
    return { resolved: { kind: 'agreement', id, name: id }, personIds: [], placeIds: [] };
  }
  return { resolved: { kind: 'other', name: about }, personIds: [], placeIds: [] };
}

const atOf = (context: Readonly<Record<string, unknown>>): number => {
  const clock = isObject(context.clock) ? context.clock : undefined;
  if (typeof context.simulationTime === 'number') return context.simulationTime;
  if (typeof clock?.nowMs === 'number') return clock.nowMs;
  return 0;
};
const atLabelOf = (context: Readonly<Record<string, unknown>>): string | undefined => {
  const clock = isObject(context.clock) ? context.clock : undefined;
  return typeof clock?.now === 'string' && clock.now !== '' ? clock.now : undefined;
};

function clampJotText(text: string): string {
  const trimmed = text.trim().replace(/\s+/gu, ' ');
  const chars = [...trimmed];
  return chars.length <= JOT_TEXT_CHARS ? trimmed : chars.slice(0, JOT_TEXT_CHARS).join('');
}

function matchTerms(haystack: string, terms: readonly string[]): boolean {
  if (terms.length === 0) return true;
  const lower = haystack.toLowerCase();
  return terms.every((term) => lower.includes(term.toLowerCase()));
}

function queryTerms(value: string): string[] {
  return value
    .split(/[\s,，、;；]+/u)
    .map((word) => word.trim())
    .filter(Boolean);
}

function personTerms(
  value: string,
  roster: ReadonlyMap<string, string>,
): { readonly ids: string[]; readonly names: string[] } {
  const ids: string[] = [];
  const names: string[] = [value];
  if (roster.has(value)) {
    ids.push(value);
    const name = roster.get(value);
    if (name !== undefined && name !== value) names.push(name);
  } else {
    for (const [id, name] of roster)
      if (name === value) {
        ids.push(id);
        if (!names.includes(name)) names.push(name);
      }
  }
  return { ids, names };
}

function placeTerms(
  value: string,
  places: readonly PlaceName[],
): { readonly ids: string[]; readonly names: string[] } {
  const ids: string[] = [];
  const names: string[] = [value];
  for (const place of places) {
    if (place.id !== value && place.name !== value) continue;
    ids.push(place.id);
    if (!names.includes(place.name)) names.push(place.name);
  }
  return { ids, names };
}

type RecallEntry = {
  readonly at: number;
  readonly seq: number;
  readonly value: Record<string, unknown>;
};

/** Earlier experiences related by person or place (newest first, at most three). */
function relatedSeqsFor(
  memory: WorkingMemory,
  people: readonly string[],
  places: readonly string[],
  names: readonly string[],
): number[] {
  const out: number[] = [];
  for (const episode of [...memory.episodes].reverse()) {
    if (out.length >= 3) break;
    const text = `${episode.text}\n${episode.acts.join('\n')}`;
    const samePerson = episode.people.some((id) => people.includes(id));
    const samePlace = (episode.places ?? []).some((place) => places.includes(place));
    const named =
      names.some((name) => name !== '' && text.includes(name)) ||
      (episode.names !== undefined &&
        Object.values(episode.names).some((name) => names.includes(name)));
    if (samePerson || samePlace || named) out.push(episode.seq);
  }
  return out;
}

export function createResidentMemorySession(input: {
  readonly directory: string;
  readonly context: Readonly<Record<string, unknown>>;
  readonly memory: WorkingMemory;
  readonly turnId: string;
}): ResidentMemorySession {
  // Freeze both the context-derived rosters and the memory at wake start: nothing written during
  // this wake changes what this wake sees.
  const context = input.context;
  const snapshot = input.memory;
  const roster = townRoster(context);
  const places = placesInContext(context);
  const nowAt = atOf(context);
  const nowLabel = atLabelOf(context);
  let nextJotSeq = snapshot.nextJotSeq;
  const remembered = new Map<string, string>();
  const intentionsOn = context.intentionsVersion === RESIDENT_INTENTIONS_VERSION;
  const temperamentOn = temperamentOf(context) !== undefined;
  const intentions: Intention[] = [...(snapshot.intentions ?? [])];
  let nextIntentionSeq = snapshot.nextIntentionSeq ?? 1;
  const temperamentChanges: TemperamentChange[] = [...(snapshot.temperamentChanges ?? [])];

  const remember = async (
    args: Readonly<Record<string, unknown>>,
    connection: TownConnection,
    invoke: ResidentAgentInvoke,
  ): Promise<ResidentAgentToolOutcome> => {
    const intentionFields = [
      'intention',
      'intentionId',
      'horizon',
      'status',
      'cuePeople',
      'cuePlace',
      'cueOpportunity',
      'cueTime',
      'cues',
    ];
    const hasIntentionField = intentionFields.some(
      (key) => Object.hasOwn(args, key) && args[key] !== undefined,
    );
    const temperamentInput =
      args.temperament !== undefined
        ? args.temperament
        : args.temperamentDimension !== undefined || args.temperamentWording !== undefined
          ? { dimension: args.temperamentDimension, wording: args.temperamentWording }
          : undefined;
    const hasTemperamentField = temperamentInput !== undefined;
    if (intentionsOn && hasIntentionField) {
      if (temperamentOn && hasTemperamentField)
        return {
          capability: 'memory.remember',
          ok: false,
          content: JSON.stringify({
            ok: false,
            error:
              'remember: send either one intention change or one temperament revision per call',
          }),
        };
      const key = `intention:${JSON.stringify([
        args.intentionId ?? args.id ?? '',
        args.text ?? args.intention ?? '',
        args.horizon ?? '',
        args.status ?? '',
        args.cuePeople ?? '',
        args.cuePlace ?? '',
        args.cueOpportunity ?? '',
        args.cueTime ?? '',
      ])}`;
      const prior = remembered.get(key);
      if (prior !== undefined) return { capability: 'memory.remember', ok: true, content: prior };
      const result = applyIntentionCall({
        args,
        existing: intentions,
        nextSeq: nextIntentionSeq,
        at: nowAt,
        ...(nowLabel === undefined ? {} : { atLabel: nowLabel }),
        turnId: input.turnId,
      });
      if (!result.ok) {
        const content = JSON.stringify({ ok: false, error: result.error });
        return { capability: 'memory.remember', ok: false, content };
      }
      if (result.changed && result.event !== undefined) {
        appendMemoryEvent(input.directory, result.event);
        const index = intentions.findIndex((entry) => entry.id === result.intention.id);
        if (index === -1) {
          intentions.push(result.intention);
          nextIntentionSeq = Math.max(nextIntentionSeq, result.intention.seq + 1);
        } else intentions[index] = result.intention;
      }
      const cueTime = result.intention.cues?.time;
      if (
        result.changed &&
        cueTime !== undefined &&
        looksLikeTownTime(cueTime) &&
        result.intention.status === 'active'
      ) {
        try {
          await invoke(
            {
              name: 'schedule.remind',
              arguments: {
                atTime: cueTime,
                text: `${INTENTION_HORIZON_LABELS[result.intention.horizon]}：${result.intention.text}（${cueTime}）`,
              },
              requestId: randomUUID(),
            },
            connection,
          );
        } catch {
          // the intention stays; a reminder can be set again later
        }
      }
      const content = JSON.stringify({
        ok: true,
        message: '记下了',
        ref: result.intention.id,
      });
      remembered.set(key, content);
      return { capability: 'memory.remember', ok: true, content };
    }
    if (temperamentOn && hasTemperamentField) {
      const key = `temperament:${JSON.stringify(temperamentInput)}`;
      const prior = remembered.get(key);
      if (prior !== undefined) return { capability: 'memory.remember', ok: true, content: prior };
      const parsed = parseIntentionTemperament(temperamentInput);
      if ('error' in parsed) {
        return {
          capability: 'memory.remember',
          ok: false,
          content: JSON.stringify({ ok: false, error: parsed.error }),
        };
      }
      const change: TemperamentChange = {
        type: 'temperament',
        turnId: input.turnId,
        at: nowAt,
        ...(nowLabel === undefined ? {} : { atLabel: nowLabel }),
        dimension: parsed.dimension,
        wording: parsed.wording,
      };
      appendMemoryEvent(input.directory, change);
      temperamentChanges.push(change);
      const content = JSON.stringify({ ok: true, message: '记下了' });
      remembered.set(key, content);
      return { capability: 'memory.remember', ok: true, content };
    }
    const raw = typeof args.text === 'string' ? args.text : '';
    const text = clampJotText(raw);
    if (text === '') {
      return {
        capability: 'memory.remember',
        ok: false,
        content: JSON.stringify({ ok: false, error: 'remember: text is required' }),
      };
    }
    const aboutRaw = str(args.about);
    const whenRaw = str(args.when);
    const key = text;
    const prior = remembered.get(key);
    if (prior !== undefined) return { capability: 'memory.remember', ok: true, content: prior };

    const resolved =
      aboutRaw === undefined
        ? { resolved: undefined, personIds: [], placeIds: [] }
        : resolveAbout(aboutRaw, roster, places);
    const provenance = provenanceOfOwnMemory(text);
    const nature = detectNature(text);
    const aboutNames =
      resolved.resolved === undefined
        ? []
        : [
            ...(resolved.resolved.name === undefined ? [] : [resolved.resolved.name]),
            ...resolved.personIds.map((id) => roster.get(id) ?? ''),
          ].filter((name) => name !== '');
    const namedPlaces = resolved.placeIds
      .map((id) => places.find((place) => place.id === id)?.name ?? id)
      .filter((name) => name !== '');
    const relatedSeqs = relatedSeqsFor(snapshot, resolved.personIds, resolved.placeIds, [
      ...aboutNames,
      ...namedPlaces,
    ]);
    const jot: Jot = {
      type: 'jot',
      seq: nextJotSeq++,
      turnId: input.turnId,
      at: nowAt,
      ...(nowLabel === undefined ? {} : { atLabel: nowLabel }),
      text,
      ...(resolved.resolved === undefined ? {} : { about: resolved.resolved }),
      ...(whenRaw === undefined ? {} : { when: whenRaw }),
      ...(resolved.personIds.length === 0 ? {} : { people: resolved.personIds }),
      ...(resolved.placeIds.length === 0 ? {} : { places: resolved.placeIds }),
      weight: jotWeight({ when: whenRaw, weight: undefined }),
      provenance,
      ...(nature === undefined ? {} : { nature }),
      ...(relatedSeqs.length === 0 ? {} : { relatedSeqs }),
    };
    appendMemoryEvent(input.directory, jot);

    if (whenRaw !== undefined && looksLikeTownTime(whenRaw)) {
      // The reminder is best-effort: a refused or failed reminder never undoes the jot. The
      // reply is only that it was noted, as the design says; the reminder is not echoed.
      try {
        await invoke(
          {
            name: 'schedule.remind',
            arguments: { atTime: whenRaw, text },
            requestId: randomUUID(),
          },
          connection,
        );
      } catch {
        // keep the jot; the reminder can be set again later
      }
    }

    const content = JSON.stringify({ ok: true, message: '记下了' });
    remembered.set(key, content);
    return { capability: 'memory.remember', ok: true, content };
  };

  const recall = (args: Readonly<Record<string, unknown>>): ResidentAgentToolOutcome => {
    const query = str(args.query);
    const personRaw = str(args.person);
    const placeRaw = str(args.place);
    const aboutRaw = str(args.about);
    if (
      query === undefined &&
      personRaw === undefined &&
      placeRaw === undefined &&
      aboutRaw === undefined
    )
      return {
        capability: 'memory.recall',
        ok: false,
        content: JSON.stringify({
          ok: false,
          error: 'recall: give query, person, place or about',
        }),
      };
    const words = query === undefined ? [] : queryTerms(query);
    const person = personRaw === undefined ? undefined : personTerms(personRaw, roster);
    const place = placeRaw === undefined ? undefined : placeTerms(placeRaw, places);
    const matchesPerson = (ids: readonly string[] | undefined, haystack: string): boolean => {
      if (person === undefined) return true;
      if (ids !== undefined && person.ids.some((id) => ids.includes(id))) return true;
      return matchTerms(haystack, person.names);
    };
    const matchesPlace = (ids: readonly string[] | undefined, haystack: string): boolean => {
      if (place === undefined) return true;
      if (ids !== undefined && place.ids.some((id) => ids.includes(id))) return true;
      return matchTerms(haystack, place.names);
    };
    const entries: RecallEntry[] = [];
    for (const episode of snapshot.episodes) {
      const names = Object.values(episode.names ?? {}).join(' ');
      const haystack = [
        episode.text,
        ...episode.acts,
        ...episode.people,
        names,
        ...(episode.places ?? []),
        ...(episode.nature === undefined ? [] : [episode.nature]),
      ].join('\n');
      if (
        !matchTerms(haystack, [...words, ...(aboutRaw === undefined ? [] : queryTerms(aboutRaw))])
      )
        continue;
      if (!matchesPerson(episode.people, haystack)) continue;
      if (!matchesPlace(undefined, haystack)) continue;
      entries.push({
        at: episode.at,
        seq: episode.seq,
        value: {
          kind: 'episode',
          ref: `E${episode.seq}`,
          ...(episode.atLabel === undefined ? {} : { at: episode.atLabel }),
          text: episode.text,
          ...(episode.acts.length === 0 ? {} : { acts: episode.acts }),
          ...(episode.people.length === 0 ? {} : { people: episode.people }),
          ...(episode.provenance === undefined ? {} : { provenance: episode.provenance }),
          ...(episode.places === undefined || episode.places.length === 0
            ? {}
            : { places: episode.places }),
          ...(episode.nature === undefined ? {} : { nature: episode.nature }),
          ...(episode.relatedSeqs === undefined || episode.relatedSeqs.length === 0
            ? {}
            : { relatedSeqs: episode.relatedSeqs }),
        },
      });
    }
    for (const jot of snapshot.jots) {
      const aboutText =
        jot.about === undefined
          ? ''
          : `${jot.about.kind} ${jot.about.id ?? ''} ${jot.about.name ?? ''}`;
      const haystack = [
        jot.text,
        jot.when ?? '',
        aboutText,
        jot.nature ?? '',
        ...(jot.people ?? []),
        ...(jot.places ?? []),
      ].join('\n');
      if (
        !matchTerms(haystack, [...words, ...(aboutRaw === undefined ? [] : queryTerms(aboutRaw))])
      )
        continue;
      if (!matchesPerson(jot.people, haystack)) continue;
      if (!matchesPlace(jot.places, haystack)) continue;
      entries.push({
        at: jot.at,
        seq: jot.seq,
        value: {
          kind: 'jot',
          ref: `J${jot.seq}`,
          ...(jot.atLabel === undefined ? {} : { at: jot.atLabel }),
          text: jot.text,
          ...(jot.when === undefined ? {} : { when: jot.when }),
          ...(jot.about === undefined ? {} : { about: jot.about }),
          ...(jot.provenance === undefined ? {} : { provenance: jot.provenance }),
          ...(jot.nature === undefined ? {} : { nature: jot.nature }),
          ...(jot.relatedSeqs === undefined ? {} : { relatedSeqs: jot.relatedSeqs }),
        },
      });
    }
    for (const intention of snapshot.intentions ?? []) {
      const cueTokens = [
        ...(intention.cues?.people ?? []),
        ...(intention.cues?.place === undefined ? [] : [intention.cues.place]),
        ...(intention.cues?.opportunity === undefined ? [] : [intention.cues.opportunity]),
        ...(intention.cues?.time === undefined ? [] : [intention.cues.time]),
      ];
      const expandedTokens = cueTokens.flatMap((token) => {
        const name = roster.get(token);
        if (name !== undefined && name !== token) return [token, name];
        const found = [...roster].filter(([, value]) => value === token).map(([id]) => id);
        return [token, ...found];
      });
      const haystack = [
        intention.id,
        intention.text,
        intention.horizon,
        intention.status,
        INTENTION_HORIZON_LABELS[intention.horizon],
        ...expandedTokens,
      ].join('\n');
      const cuePeopleIds = (intention.cues?.people ?? []).flatMap((token) => {
        if (roster.has(token)) return [token];
        const found = [...roster].filter(([, value]) => value === token).map(([id]) => id);
        return found;
      });
      if (
        !matchTerms(haystack, [...words, ...(aboutRaw === undefined ? [] : queryTerms(aboutRaw))])
      )
        continue;
      if (!matchesPerson(cuePeopleIds, haystack)) continue;
      if (!matchesPlace(undefined, haystack)) continue;
      entries.push({
        at: intention.updatedAt,
        seq: intention.seq,
        value: {
          kind: 'intention',
          ref: intention.id,
          horizon: intention.horizon,
          status: intention.status,
          text: intention.text,
          ...(intention.cues === undefined ? {} : { cues: intention.cues }),
        },
      });
    }
    for (const change of snapshot.temperamentChanges ?? []) {
      const text = `${change.dimension}：${change.wording}`;
      if (!matchTerms(text, [...words, ...(aboutRaw === undefined ? [] : queryTerms(aboutRaw))]))
        continue;
      if (!matchesPerson(undefined, text)) continue;
      if (!matchesPlace(undefined, text)) continue;
      entries.push({
        at: change.at,
        seq: 0,
        value: { kind: 'memory', section: '气质', text },
      });
    }
    const consolidation = snapshot.consolidation;
    if (consolidation !== undefined && consolidation.accepted) {
      const pushBlock = (section: string, line: string) => {
        const text = line.replace(/^[-*]\s*/u, '').trim();
        if (text === '') return;
        if (!matchTerms(text, [...words, ...(aboutRaw === undefined ? [] : queryTerms(aboutRaw))]))
          return;
        if (!matchesPerson(undefined, text)) return;
        if (!matchesPlace(undefined, text)) return;
        entries.push({
          at: consolidation.at,
          seq: snapshot.nextSeq,
          value: { kind: 'memory', section, text },
        });
      };
      pushBlock('我', consolidation.blocks.self);
      for (const person of consolidation.blocks.people)
        pushBlock(`人｜${person.name}`, person.text);
      for (const line of consolidation.blocks.doors) pushBlock('门道', line);
      for (const line of consolidation.blocks.worries) pushBlock('心事', line);
    }
    const checkpoint = snapshot.checkpoint;
    if (checkpoint !== undefined) {
      let section: string | undefined;
      for (const rawLine of checkpoint.text.split('\n')) {
        const line = rawLine.trim();
        if (line.startsWith('## ')) {
          section = line.slice(3).trim();
          continue;
        }
        if (line === '' || section === undefined) continue;
        if (!matchTerms(line, [...words, ...(aboutRaw === undefined ? [] : queryTerms(aboutRaw))]))
          continue;
        if (!matchesPerson(undefined, line)) continue;
        if (!matchesPlace(undefined, line)) continue;
        entries.push({
          at: checkpoint.at,
          seq: snapshot.nextSeq,
          value: {
            kind: 'memory',
            ...(section === undefined ? {} : { section }),
            text: line.replace(/^[-*]\s*/u, ''),
          },
        });
      }
    }
    // Latest first; ties by source order (episode/jot ref).
    entries.sort((a, b) => b.at - a.at || b.seq - a.seq);
    const items = entries.slice(0, 5).map((entry) => entry.value);
    return {
      capability: 'memory.recall',
      ok: true,
      content: JSON.stringify({
        ok: true,
        items,
        total: entries.length,
        returned: items.length,
        ...(entries.length > items.length ? { more: entries.length - items.length } : {}),
      }),
    };
  };

  return {
    policy: RESIDENT_MEMORY_V2_VERSION,
    turnId: input.turnId,
    snapshot,
    remember,
    recall,
  };
}
