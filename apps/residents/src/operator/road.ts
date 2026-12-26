import { OpenSocietyRuntime } from '@aivilization/worker';
import type { LaidRoad } from '@aivilization/world';
import { print, type OperatorCommand } from './command';

const ZONES = ['home', 'shop', 'work'] as const;

/** Lays a road through a stopped town; what comes to stand along it is the town's own affair. */
export const roadCommand: OperatorCommand = {
  name: 'road',
  help: [
    '  road    --root DIR --points "x,y x,y ..." [--zone home|shop|work] [--width 10] [--name NAME]',
    "          (a stopped town, or one of several: a road of any course from one of its streets, in the map's metres;",
    '          houses come to stand along it by themselves. Refused, with the reason, over water or on built ground)',
  ],
  run({ values, root }) {
    const points = (values.points ?? '')
      .trim()
      .split(/\s+/u)
      .map((pair) => pair.split(',').map(Number))
      .map(([x = NaN, y = NaN]) => ({ x, y }));
    const zone = ZONES.find((one) => one === (values.zone ?? 'home'));
    if (zone === undefined) throw new Error(`road needs --zone ${ZONES.join('|')}`);
    const runtime = new OpenSocietyRuntime(root);
    try {
      const road: LaidRoad = {
        roadId: `laid-${runtime.state.revision}`,
        name: values.name ?? '新开路',
        kind: 'street',
        widthM: Number(values.width ?? 10),
        zone,
        points,
      };
      const laid = runtime.layRoad(road);
      print(laid);
      if ('refused' in laid) process.exitCode = 1;
    } finally {
      runtime.close();
    }
  },
};
