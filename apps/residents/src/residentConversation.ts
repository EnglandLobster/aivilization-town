import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ChatMessage } from '@aivilization/llm';

/**
 * The store of a native resident's continuing conversation (`agent/<id>/conversation.json`): load,
 * save, the in-flight mark, and whether a wake continues the saved conversation or opens a new
 * one. Pure decisions apart from `load` and `save`.
 */
export const RESIDENT_CONVERSATION_VERSION = 'resident-conversation-v1';

export type TownReferenceText = {
  readonly version: string;
  readonly digest: string;
  readonly text: string;
};

/** A resident's conversation as kept between wakes: `agent/<id>/conversation.json`. */
export type ResidentConversation = {
  readonly version: typeof RESIDENT_CONVERSATION_VERSION;
  /** `conversation-<turn that opened it>`; empty when no conversation is open. */
  readonly id: string;
  readonly driverVersion: string;
  readonly promptSha256: string;
  readonly model: string;
  readonly townReference: 'on' | 'off';
  /** Exactly the messages the next request starts with. */
  readonly messages: readonly ChatMessage[];
  /** The bounded context the resident was last given, for an exact diff. */
  readonly lastContext: Readonly<Record<string, unknown>>;
  readonly lastReference: TownReferenceText | null;
  readonly wakes: number;
  /** Size of the conversation at the end of the last wake, in prompt tokens (or estimated). */
  readonly sizeTokens: number;
  /** The next wake opens a new conversation. */
  readonly compactNext: boolean;
  /** A wake is running (written before it starts): found at the next wake, it was cut off. */
  readonly inFlight?: { readonly turnId: string };
  /** The last wake was cut off; the next wake message says so. */
  readonly interrupted?: ConversationCutOff;
};
export type ConversationCutOff = {
  readonly turnId: string;
  readonly end: string;
  readonly townCommands: number | null;
  readonly error?: string;
};
/** What a conversation must match to be continued: the driver, prompt, model and reference setting. */
export type ConversationKey = {
  readonly driverVersion: string;
  readonly promptSha256: string;
  readonly model: string;
  readonly townReference: 'on' | 'off';
};
export type ConversationOpenReason =
  | 'first'
  | 'compaction'
  | 'prompt-changed'
  | 'model-changed'
  | 'reference-setting-changed';

export function residentConversationPath(directory: string) {
  return join(directory, 'conversation.json');
}
export function loadResidentConversation(directory: string): ResidentConversation | undefined {
  const file = residentConversationPath(directory);
  if (!existsSync(file)) return undefined;
  const value = JSON.parse(readFileSync(file, 'utf8')) as ResidentConversation;
  if (value.version !== RESIDENT_CONVERSATION_VERSION) return undefined;
  return value;
}
/** Written whole to a temporary file and renamed, so a reader never sees half a conversation. */
export function saveResidentConversation(directory: string, conversation: ResidentConversation) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = residentConversationPath(directory);
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(conversation), { mode: 0o600 });
  renameSync(temporary, file);
}
export function emptyResidentConversation(key: ConversationKey): ResidentConversation {
  return {
    version: RESIDENT_CONVERSATION_VERSION,
    id: '',
    ...key,
    messages: [],
    lastContext: {},
    lastReference: null,
    wakes: 0,
    sizeTokens: 0,
    compactNext: false,
  };
}

/** Why a wake opens a new conversation instead of continuing the saved one; undefined: continue. */
export function conversationOpenReason(
  saved: ResidentConversation | undefined,
  key: ConversationKey,
): ConversationOpenReason | undefined {
  if (saved === undefined || saved.messages.length === 0) return 'first';
  if (saved.compactNext) return 'compaction';
  if (saved.driverVersion !== key.driverVersion || saved.promptSha256 !== key.promptSha256)
    return 'prompt-changed';
  if (saved.model !== key.model) return 'model-changed';
  if (saved.townReference !== key.townReference) return 'reference-setting-changed';
  return undefined;
}

/**
 * The cut-off the next wake reports. A wake still marked running was stopped with its runner; that
 * is newer than any cut-off the file records.
 */
export function pendingCutOff(
  saved: ResidentConversation | undefined,
): ConversationCutOff | undefined {
  return saved?.inFlight === undefined
    ? saved?.interrupted
    : { turnId: saved.inFlight.turnId, end: 'runner-stopped', townCommands: null };
}
/** The note the next wake carries about a cut-off wake. */
export function cutOffNote(cutOff: ConversationCutOff): string {
  return `your previous wake (${cutOff.turnId}) was cut off (${cutOff.end}${cutOff.error === undefined ? '' : `: ${cutOff.error}`}) after ${cutOff.townCommands ?? 'an unknown number of'} tool calls that reached the town. What it said and saw is not in this conversation; only the town's records show what took effect.`;
}

/**
 * The mark written before a wake runs, so a runner stopped mid-wake is noticed at the next wake.
 * A first wake has no file yet; an empty conversation holds the mark.
 */
export function inFlightConversation(
  saved: ResidentConversation | undefined,
  key: ConversationKey,
  turnId: string,
  cutOff: ConversationCutOff | undefined,
): ResidentConversation {
  return {
    ...(saved ?? emptyResidentConversation(key)),
    inFlight: { turnId },
    ...(cutOff === undefined ? {} : { interrupted: cutOff }),
  };
}

/**
 * After a cut-off wake: its partial messages are dropped and the conversation stays as the last
 * completed wake left it; the next wake message says what happened.
 */
export function conversationAfterCutOff(
  saved: ResidentConversation | undefined,
  key: ConversationKey,
  cutOff: ConversationCutOff,
): ResidentConversation {
  const kept = { ...(saved ?? emptyResidentConversation(key)) };
  delete kept.inFlight;
  return { ...kept, interrupted: cutOff };
}
