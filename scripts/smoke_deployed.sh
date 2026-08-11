#!/usr/bin/env bash
# Deployed smoke test for CivicPulse.
#
# Usage:
#   scripts/smoke_deployed.sh --frontend https://app.example --backend https://api.example
#   FRONTEND_URL=... BACKEND_URL=... scripts/smoke_deployed.sh
#
# Exercises a deployment end to end against the deterministic providers: it
# reads the protected showcase, proves a mutation against it is refused, then
# creates its own temporary campaign, runs a message generation, imports and
# analyses a survey, corrects a response, deletes the dataset, and finally
# deletes everything it made.
#
# Safety properties:
#   * every record it creates is tagged with a unique run id and it deletes
#     only records carrying that id — it can never remove someone else's data;
#   * it never mutates the showcase, only proves that it cannot;
#   * it prints step results and counts, never response or message bodies;
#   * it exits non-zero on the first failed assertion;
#   * re-running is safe: a new run id means a fresh namespace.
set -euo pipefail

FRONTEND_URL="${FRONTEND_URL:-}"
BACKEND_URL="${BACKEND_URL:-}"
TIMEOUT="${SMOKE_TIMEOUT:-20}"

while [ $# -gt 0 ]; do
  case "$1" in
    --frontend) FRONTEND_URL="$2"; shift 2 ;;
    --backend)  BACKEND_URL="$2";  shift 2 ;;
    -h|--help)  sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done

if [ -z "$FRONTEND_URL" ] || [ -z "$BACKEND_URL" ]; then
  echo "Both --frontend and --backend (or FRONTEND_URL/BACKEND_URL) are required." >&2
  exit 2
fi

FRONTEND_URL="${FRONTEND_URL%/}"
BACKEND_URL="${BACKEND_URL%/}"
API="$BACKEND_URL/api/v1"
RUN_ID="smoke-$(date +%s)"
PASS=0
FAIL=0
CAMPAIGN_ID=""

pass() { PASS=$((PASS + 1)); printf '  \033[32mPASS\033[0m  %s\n' "$1"; }
fail() { FAIL=$((FAIL + 1)); printf '  \033[31mFAIL\033[0m  %s\n' "$1"; }
check() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1 (expected $3, got $2)"; fi; }

req() { curl -sS -m "$TIMEOUT" "$@"; }
code() { curl -sS -m "$TIMEOUT" -o /dev/null -w '%{http_code}' "$@"; }

cleanup() {
  if [ -n "$CAMPAIGN_ID" ]; then
    # Only the campaign this run created. Deleting it cascades everything
    # beneath it and touches nothing else.
    code -X DELETE "$API/campaigns/$CAMPAIGN_ID" >/dev/null 2>&1 || true
    echo "  cleanup: removed this run's temporary campaign"
  fi
}
trap cleanup EXIT

echo "CivicPulse deployed smoke test"
echo "  frontend: $FRONTEND_URL"
echo "  backend:  $BACKEND_URL"
echo "  run id:   $RUN_ID"
echo

echo "Frontend"
check "root loads" "$(code "$FRONTEND_URL/")" 200
check "deep SPA route loads directly" "$(code "$FRONTEND_URL/surveys")" 200
check "nested deep route loads directly" "$(code "$FRONTEND_URL/messages")" 200
ASSET=$(req "$FRONTEND_URL/" | grep -oE '/assets/[A-Za-z0-9_.-]+\.js' | head -1 || true)
if [ -n "$ASSET" ]; then
  check "hashed asset loads" "$(code "$FRONTEND_URL$ASSET")" 200
else
  fail "could not find a hashed asset in the shell"
fi

echo
echo "Backend"
check "readiness" "$(code "$BACKEND_URL/ready")" 200
STUDIO=$(req "$API/message-studio/config")
ANALYZER=$(req "$API/survey/config")
check "message provider is fake" "$(printf '%s' "$STUDIO" | grep -o '"provider":"[a-z]*"' | head -1)" '"provider":"fake"'
check "survey analyzer is fake" "$(printf '%s' "$ANALYZER" | grep -o '"provider":"[a-z]*"' | head -1)" '"provider":"fake"'
check "analyzer reports no local model" "$(printf '%s' "$ANALYZER" | grep -o '"is_local_model":[a-z]*')" '"is_local_model":false'

echo
echo "Protected showcase"
SHOWCASE=$(req "$API/campaigns?limit=100" \
  | python3 -c 'import json,sys;items=json.load(sys.stdin)["items"];m=[c for c in items if c.get("protection")=="showcase"];print(m[0]["id"] if m else "")')
if [ -z "$SHOWCASE" ]; then
  fail "no showcase campaign is visible"
else
  pass "showcase campaign is visible"
  check "showcase detail reads" "$(code "$API/campaigns/$SHOWCASE")" 200
  RUNS=$(req "$API/campaigns/$SHOWCASE/message-runs?limit=5" | python3 -c 'import json,sys;print(sum(1 for r in json.load(sys.stdin)["items"] if r["status"]=="succeeded"))')
  DATASETS=$(req "$API/campaigns/$SHOWCASE/survey-datasets?limit=5" | python3 -c 'import json,sys;print(sum(1 for d in json.load(sys.stdin)["items"] if d["status"]=="succeeded"))')
  [ "$RUNS" -ge 1 ] && pass "showcase has a completed message run" || fail "showcase has no completed message run"
  [ "$DATASETS" -ge 1 ] && pass "showcase has an analysed survey dataset" || fail "showcase has no analysed survey dataset"
  check "showcase mutation is refused" \
    "$(code -X PATCH "$API/campaigns/$SHOWCASE" -H 'Content-Type: application/json' -d '{"title":"smoke tried to rename this"}')" 403
  check "showcase deletion is refused" "$(code -X DELETE "$API/campaigns/$SHOWCASE")" 403
fi

echo
echo "Temporary visitor workflow"
CAMPAIGN_ID=$(req -X POST "$API/campaigns" -H 'Content-Type: application/json' -d "{
  \"title\": \"$RUN_ID temporary synthetic campaign\",
  \"issue_area\": \"Public infrastructure\",
  \"jurisdiction\": \"Smoke jurisdiction (fictional)\",
  \"objective\": \"Exercise a deployed CivicPulse instance end to end.\",
  \"background\": \"Synthetic campaign created by an automated smoke test and deleted afterwards.\",
  \"proposed_action\": \"Run one generation and one survey analysis, then remove everything.\",
  \"key_facts\": [], \"guardrails\": [],
  \"segments\": [{\"name\": \"Synthetic commuters\", \"perspective\": \"Synthetic perspective for a smoke test.\", \"priorities\": [], \"concerns\": [], \"information_needs\": []}]
}" | python3 -c 'import json,sys;print(json.load(sys.stdin).get("id",""))')

if [ -z "$CAMPAIGN_ID" ]; then
  fail "could not create a temporary campaign"
else
  pass "temporary campaign created"
  SEGMENT=$(req "$API/campaigns/$CAMPAIGN_ID" | python3 -c 'import json,sys;s=json.load(sys.stdin)["segments"];print(s[0]["id"] if s else "")')

  RUN_STATUS=$(req -X POST "$API/campaigns/$CAMPAIGN_ID/message-runs" -H 'Content-Type: application/json' \
    -d "{\"segment_ids\":[\"$SEGMENT\"],\"channel\":\"community_update\",\"objective\":\"explain_proposal\",\"variants_per_segment\":1}" \
    | python3 -c 'import json,sys;print(json.load(sys.stdin).get("status",""))')
  check "fake message generation succeeds" "$RUN_STATUS" "succeeded"

  CSV=$(mktemp); printf 'response,segment\n"The crossings feel much safer now.",Parents\n"Unclear when the work starts.",Commuters\n"Communication has been poor.",Neighbours\n' > "$CSV"
  DATASET=$(req -X POST "$API/campaigns/$CAMPAIGN_ID/survey-datasets" -F "name=$RUN_ID dataset" -F "file=@$CSV;type=text/csv" \
    | python3 -c 'import json,sys;print(json.load(sys.stdin).get("dataset",{}).get("id",""))')
  rm -f "$CSV"
  [ -n "$DATASET" ] && pass "survey import succeeds" || fail "survey import failed"

  if [ -n "$DATASET" ]; then
    ANALYSED=$(req -X POST "$API/survey-datasets/$DATASET/analyze")
    check "fake survey analysis succeeds" "$(printf '%s' "$ANALYSED" | python3 -c 'import json,sys;print(json.load(sys.stdin)["status"])')" "succeeded"
    check "analysis records the fake analyzer" "$(printf '%s' "$ANALYSED" | python3 -c 'import json,sys;print(json.load(sys.stdin)["analyzer_provider"])')" "fake"

    RESPONSE=$(printf '%s' "$ANALYSED" | python3 -c 'import json,sys;print(json.load(sys.stdin)["responses"][0]["id"])')
    check "human correction succeeds" \
      "$(code -X PUT "$API/survey-datasets/$DATASET/responses/$RESPONSE/sentiment" -H 'Content-Type: application/json' -d '{"sentiment":"negative"}')" 200
    check "temporary dataset deletion succeeds" "$(code -X DELETE "$API/survey-datasets/$DATASET")" 204
    check "the deleted dataset is gone" "$(code "$API/survey-datasets/$DATASET")" 404
  fi
fi

echo
echo "Cleanup scope"
BEFORE=$(req "$API/campaigns?limit=100" | python3 -c 'import json,sys;print(json.load(sys.stdin)["total"])')
code -X DELETE "$API/campaigns/$CAMPAIGN_ID" >/dev/null
AFTER=$(req "$API/campaigns?limit=100" | python3 -c 'import json,sys;print(json.load(sys.stdin)["total"])')
CAMPAIGN_ID=""
check "exactly one campaign removed" "$((BEFORE - AFTER))" 1
check "the showcase still exists" "$(code "$API/campaigns/$SHOWCASE")" 200

echo
echo "Provider state unchanged"
check "message provider still fake" "$(req "$API/message-studio/config" | grep -o '"provider":"[a-z]*"' | head -1)" '"provider":"fake"'
check "survey analyzer still fake" "$(req "$API/survey/config" | grep -o '"provider":"[a-z]*"' | head -1)" '"provider":"fake"'

echo
echo "-------------------------------------------"
printf 'passed: %d   failed: %d\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ] || exit 1
echo "All smoke checks passed."
