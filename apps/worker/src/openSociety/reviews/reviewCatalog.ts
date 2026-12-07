import type { REVIEW_TOOLS } from './reviewTools';
import { REVIEW_TOOLS_V1 } from './reviewTools';

/**
 * The review capability catalogue. From Wave 2 (catalogue `open-capabilities-v91`) the live array
 * is the complete Track T3 set; one shared record serves the reviews, market and work apps.
 */
export const REVIEW_CAPABILITY_TOOLS: readonly (typeof REVIEW_TOOLS)[number][] = REVIEW_TOOLS_V1;
export const REVIEW_CAPABILITY_TOOLS_V1 = REVIEW_TOOLS_V1;
