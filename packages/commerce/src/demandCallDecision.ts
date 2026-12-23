/**
 * Pure decisions of `demand-calls-v1` (S4): publishing a call, submitting an offer, accepting,
 * declining, withdrawing or cancelling. This module decides only whether a record may change and
 * what the next records are; world handlers/appliers move facts, and accepting an offer pairs the
 * demand decision with an ordinary `agreements-v1` agreement in the application layer.
 */
import { roundCents } from '@aivilization/economy';
