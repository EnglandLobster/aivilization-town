import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { OperatorValues } from './options';

/**
 * The listener's TLS/host options, shared by `serve` (and only `serve`; `cli.ts` refuses these
 * flags for other commands). Certificates are read once, before a town is opened.
 */
export function listenerOptions(values: OperatorValues) {
  return {
    ...(values.host ? { host: values.host } : {}),
    ...(values['advertise-host'] ? { advertiseHost: values['advertise-host'] } : {}),
    ...(values['tls-key'] && values['tls-cert']
      ? {
          tls: {
            key: readFileSync(resolve(values['tls-key'])),
            cert: readFileSync(resolve(values['tls-cert'])),
          },
        }
      : {}),
  };
}
