import { asAgentId, createEventEnvelope } from '@aivilization/sim-core';
import type { WorldProjection } from './projection';
import {
  EXCLUSIVE_AGENT_ACTIVITY_TIME_POLICY_VERSION,
  type WorldEvent,
  type AgentActivityTimeCommittedPayload,
} from './events';
