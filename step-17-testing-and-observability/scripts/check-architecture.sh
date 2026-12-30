#!/usr/bin/env bash
# Architecture boundary checker for step-17-testing-and-observability.
# Limitation: regex-based static search cannot catch dynamic import("pg"),
# string concatenation that obfuscates identifiers, or runtime reflection.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

for dir in src widgets scripts tests; do
  if [ ! -d "$dir" ]; then
    echo "FAIL [structure]: missing required directory '$dir'"
    exit 1
  fi
done

FAILURES=0

check_forbidden() {
  local rule="$1"
  local pattern="$2"
  shift 2
  local matches
  matches="$(grep -rnE "$pattern" "$@" 2>/dev/null || true)"
  if [ -n "$matches" ]; then
    echo "FAIL [$rule]:"
    echo "$matches"
    FAILURES=$((FAILURES + 1))
  fi
}

# Rule 1: Only src/db.ts may import pg or call set_config('app.tenant_id', ...)
for f in src/*.ts; do
  [ "$f" = "src/db.ts" ] && continue
  check_forbidden "Rule 1 (no direct pg import outside src/db.ts)" "from ['\"]pg['\"]" "$f"
  check_forbidden "Rule 1 (no direct set_config outside src/db.ts)" "set_config\('app\.tenant_id'" "$f"
done

# Rule 3: No orgId or userId fields in tool input schemas
input_id_matches="$(awk '/InputSchema = z\.object/,/^\}\);/' src/schemas.ts | grep -nE '^[[:space:]]*(orgId|userId)[[:space:]]*:' || true)"
if [ -n "$input_id_matches" ]; then
  echo "FAIL [Rule 3 (no orgId/userId in tool InputSchemas in src/schemas.ts)]:"
  echo "$input_id_matches"
  FAILURES=$((FAILURES + 1))
fi

# Rule 4: Widgets never import server src/ or use dangerouslySetInnerHTML
check_forbidden "Rule 4 (no server imports in widgets/)" "from ['\"]\.\./\.\./src/" widgets/
check_forbidden "Rule 4 (no dangerouslySetInnerHTML in widgets/)" "dangerouslySetInnerHTML" widgets/

# Rule 5: Runtime src/ never references NEON_OWNER_URL
check_forbidden "Rule 5 (no NEON_OWNER_URL in src/)" "NEON_OWNER_URL" src/

if [ "$FAILURES" -gt 0 ]; then
  echo "Architecture check FAILED with $FAILURES rule violation(s)."
  exit 1
fi

echo "PASS: All architecture boundary checks passed."
