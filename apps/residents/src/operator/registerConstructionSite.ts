import { record } from '../server';
import { print, type OperatorCommand } from './command';
import { openOperatorRuntime } from './runtime';

/** `register-construction-site` — the explicit operator geometry migration (with `sourceId`). */
export const registerConstructionSiteCommand: OperatorCommand = {
  name: 'register-construction-site',
  help: [
    '  register-construction-site --root DIR --args JSON (explicit operator geometry migration with sourceId)',
  ],
  run({ root, values }) {
    const { runtime } = openOperatorRuntime(root);
    try {
      const site = record(JSON.parse(values.args));
      if (
        Object.keys(site).sort().join(',') !==
          'accessTravelMs,id,parentLocationId,sourceId,usableFloorArea' ||
        typeof site.id !== 'string' ||
        typeof site.parentLocationId !== 'string' ||
        typeof site.sourceId !== 'string' ||
        typeof site.usableFloorArea !== 'number' ||
        typeof site.accessTravelMs !== 'number'
      )
        throw Error('invalid-construction-site-extension');
      print(
        runtime.registerConstructionSite({
          id: site.id,
          parentLocationId: site.parentLocationId,
          sourceId: site.sourceId,
          usableFloorArea: site.usableFloorArea,
          accessTravelMs: site.accessTravelMs,
        }),
      );
    } finally {
      runtime.close();
    }
  },
};
