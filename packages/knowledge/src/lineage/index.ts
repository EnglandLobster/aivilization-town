/**
 * Artifact lineage (RFC W2b §4 D11, §9 invariant 11): every artifact names one existing parent and
 * a chain always ends at a definition recipe. An orphan or a cycle is a defect, never a fact.
 */
import type { InventionRegistryState } from '../registry';
