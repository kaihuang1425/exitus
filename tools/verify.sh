#!/usr/bin/env bash
# The full check: typecheck, every test suite, and the production build, each judged by its exit code.
# Usage: bash tools/verify.sh <fresh output folder>
# Run it with your shell tool's background option, into a folder no other run is using. It writes
# <out>/tsc.txt, <out>/vitest.txt, <out>/build.txt and <out>/summary.txt, which ends in OVERALL: PASS or OVERALL: FAIL.
set -u
OUT="${1:?usage: bash tools/verify.sh <fresh output folder>}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [ -e "$OUT/summary.txt" ]; then echo "refusing: $OUT already has a summary; use a fresh folder" >&2; exit 2; fi
mkdir -p "$OUT"
cd "$ROOT" || exit 2
ok=1
step() {
  local name="$1"; shift
  "$@" > "$OUT/$name.txt" 2>&1
  local code=$?
  echo "$name exit $code" >> "$OUT/summary.txt"
  [ "$code" -eq 0 ] || ok=0
}
step tsc npx tsc -p tsconfig.json --noEmit
step vitest npx vitest run
step build npm run build --silent
grep -E "Test Files|Tests " "$OUT/vitest.txt" | tail -2 >> "$OUT/summary.txt"
if [ "$ok" -eq 1 ]; then echo "OVERALL: PASS" >> "$OUT/summary.txt"; else echo "OVERALL: FAIL" >> "$OUT/summary.txt"; fi
cat "$OUT/summary.txt"
