# usage: sh run.sh <vault> [runs]
BIN=dist/NeuronBench-darwin-arm64/NeuronBench.app/Contents/MacOS/NeuronBench
for i in $(seq 1 "${2:-10}"); do
  BENCH_VAULT="$1" "$BIN" 2>/dev/null | grep '^BENCH ' | cut -c7-
  sleep 2
done
