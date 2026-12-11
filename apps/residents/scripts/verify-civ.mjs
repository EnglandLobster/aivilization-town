// W5 `verify:civ` (RFC W5 §6 S13, §11). Block Ⅰ delivers this script: the coordinator: init the civ-v5 preset at 3 × N, run epochs, check CV1–CV5 at every checkpoint, recover from a mid-epoch crash exactly once, replay one town alone.
// Wave 0 shell: it states that nothing is wired yet and fails, so it can never pass by accident.
process.stderr.write('verify:civ: not wired (W5 Wave 0 shell; block Ⅰ delivers it)\n');
process.exitCode = 1;
