/**
 * The sub-projection reducer registry (W1.2): a track registers a reducer for one entity slice and
 * updates only the entities a commit touched, by id. This is the seam Track S extends to every
 * slice, so a new feature never edits the central projection switch.
 *
 * A reducer receives the current state and one event and returns the next state plus the entities
 * it touched. A registry applies a batch of events in order and copies only the touched slices
 * (copy-on-write within the commit). No I/O, no clock, no randomness.
 */

import { cowRecord } from '../projectionDraft';
