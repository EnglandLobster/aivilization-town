// W5 `verify:civ` (RFC W5 §6 S13, §11): init the civ-v5 preset at 3 × N, run epochs, check CV1–CV5
// at every checkpoint, recover from a mid-epoch crash exactly once, replay one town alone.
// Block Ⅰ delivered the coordinator (`runCivEpoch`, recovery, `civ status` / `civ verify`) and pins
// the whole chain in `apps/worker/src/civilization/federation.test.ts` (scripted fixture). `civ init`
// and `civ run` need block Ⅱ's member definitions and a runtime-backed town handle, which W5.F
// wires; until then this script states so and fails, so it can never pass by accident.
process.stderr.write(
  'verify:civ: civ init/run not wired yet (W5.F: block Ⅱ member towns + runtime handle)\n',
);
process.exitCode = 1;
