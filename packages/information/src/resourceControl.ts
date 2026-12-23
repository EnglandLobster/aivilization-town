import { refusal } from '@aivilization/sim-core';
import {
  decideCommunication,
  type CommunicationState,
  type CommunicationEvent,
  type ResidentGroup,
  type CommunicationCommand,
} from './communication';
import {
  controlVersion,
  decideResourceControl,
  effectiveController,
  sameController,
  resourceAdministration,
  revisedResourceControl,
  type ResourceControl,
  type ResourceControlPolicy,
  type ControlCommand,
  type ControlAuthorizationPort,
  type Controller,
} from '@aivilization/authority';
import {
  type InformationState,
  type InformationSpace,
  type InformationPolicy,
  type InformationEvent,
  validInformationId,
} from './model';
import {
  decideSharedRecords,
  type SharedRecordsState,
  type SharedRegister,
  type SharedRecordsEvent,
} from './sharedRecords';
export type InformationResourceEffects = {
  readonly informationEvents?: readonly InformationEvent[];
  readonly communicationEvents?: readonly CommunicationEvent[];
  readonly sharedRecordsEvents?: readonly SharedRecordsEvent[];
};
const no = (reason: string) => ({ accepted: false as const, reason });
const yes = (effects: InformationResourceEffects) => ({ accepted: true as const, effects });
const object = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
const exact = (v: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));
