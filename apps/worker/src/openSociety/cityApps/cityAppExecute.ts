import { ToolRefusal } from '../arguments';
import type { OpenSocietyState } from '../types';
import type { ToolExecution } from '../informationTools';
import { executeCityAppQuery } from './cityAppQuery';
import { executeCityAppReview, type CityAppReviewPorts } from './cityAppReview';

/**
 * Dispatch one `city.query` or `city.review` call. `city.act` never reaches here: the runtime
 * rewrites it to the exact existing capability before dispatch (alias equivalence, RFC D4).
 *
 * Evidence level: `脚本`.
 */
export function executeCityAppTool(input: {
  readonly state: OpenSocietyState;
  readonly actorId: string;
  readonly requestId: string;
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly reviewPorts?: CityAppReviewPorts;
}): ToolExecution {
  if (input.name === 'city.query')
    return executeCityAppQuery({ state: input.state, actorId: input.actorId, args: input.args });
  if (input.name === 'city.review')
    return executeCityAppReview({
      state: input.state,
      actorId: input.actorId,
      requestId: input.requestId,
      args: input.args,
      ...(input.reviewPorts === undefined ? {} : { ports: input.reviewPorts }),
    });
  throw new ToolRefusal('unknown-capability');
}
