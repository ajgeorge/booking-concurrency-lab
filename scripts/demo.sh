#!/usr/bin/env bash
# One-command demo: boot the stack, stampede the naive strategy (watch it
# overbook), stampede the pessimistic strategy (watch it not), print both.
set -euo pipefail
cd "$(dirname "$0")/.."

VUS="${VUS:-500}"
CAPACITY="${CAPACITY:-10}"
# Compose derives the network name from the directory name.
NETWORK="booking-concurrency-lab_default"

echo "==> booting the stack"
docker compose up -d --build --wait

run_stampede() {
  local strategy="$1"
  echo ""
  echo "==> stampede: ${VUS} VUs vs one slot (capacity ${CAPACITY}), strategy=${strategy}"
  if command -v k6 >/dev/null 2>&1; then
    BASE_URL=http://localhost:3000 STRATEGY="$strategy" VUS="$VUS" CAPACITY="$CAPACITY" \
      k6 run load/stampede.js || return $?
  else
    docker run --rm --network "$NETWORK" \
      -e BASE_URL=http://app:3000 -e STRATEGY="$strategy" -e VUS="$VUS" -e CAPACITY="$CAPACITY" \
      -v "$PWD/load:/scripts:ro" grafana/k6 run /scripts/stampede.js || return $?
  fi
}

if run_stampede naive; then
  echo "!! naive passed its thresholds — that would be surprising; check the run"
else
  echo ""
  echo "^^ naive FAILED its correctness thresholds (overbooked / drifted). That's the point."
fi

run_stampede pessimistic
echo ""
echo "==> pessimistic passed: exactly ${CAPACITY} bookings, everyone else got a clean 409."
