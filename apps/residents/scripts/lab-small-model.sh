#!/usr/bin/env bash
# The experiment list E0–E10 (specs/EXPERIMENT_SUBSTRATE_V1.md) once a high-throughput small model is
# reachable. No model is named here: every model arm reads its endpoint, model and key from the
# environment variables its registration names, so the same registrations run on whatever is deployed.
#
#   AIVILIZATION_SMALL_LLM_ENDPOINT=… AIVILIZATION_SMALL_LLM_MODEL=… AIVILIZATION_SMALL_LLM_API_KEY=… \
#   [AIVILIZATION_LARGE_LLM_*  (E1, E4)] [AIVILIZATION_SMALL2_LLM_* (E4)] \
#   E0_ROOTS="/path/town-a /path/town-b" JOBS=2 OUT=.local/lab \
#   bash apps/residents/scripts/lab-small-model.sh [E1 E2 …]
#
# E0 first: the small model answers requests residents really sent (model-replay-v1); continue only if
# well-formed tool calls ≥ 95% and refusals ≤ 1.2× the recorded baseline (read the E0 report).
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
cli=(node "$here/dist/cli.js")
out="${OUT:-.local/lab}"
jobs="${JOBS:-2}"
mkdir -p "$out"
: "${AIVILIZATION_SMALL_LLM_ENDPOINT:?set the small model endpoint}"
: "${AIVILIZATION_SMALL_LLM_MODEL:?set the small model name}"
: "${AIVILIZATION_SMALL_LLM_API_KEY:?set the small model key}"

if [[ -n "${E0_ROOTS:-}" ]]; then
  for root in $E0_ROOTS; do
    AIVILIZATION_LLM_API_KEY="$AIVILIZATION_SMALL_LLM_API_KEY" node "$here/scripts/verify-model-replay.mjs" \
      --root "$root" --endpoint "$AIVILIZATION_SMALL_LLM_ENDPOINT" --model "$AIVILIZATION_SMALL_LLM_MODEL" \
      --samples "${E0_SAMPLES:-200}" --seed e0 --out "$out/E0-$(basename "$root").json"
  done
fi

experiments=("$@")
[[ ${#experiments[@]} -eq 0 ]] && experiments=(E1 E5 E9 E2 E3 E6 E10 E4)
for experiment in "${experiments[@]}"; do
  "${cli[@]}" lab check --file "$here/lab/$experiment.json"
  "${cli[@]}" lab run --file "$here/lab/$experiment.json" --out "$out/$experiment" --jobs "$jobs"
done
