#!/bin/sh
set -eu
find server/modules/emby -name '*.js' -print | while IFS= read -r file; do node --check "$file"; done
node tests/health.cjs
node tests/range.cjs
node tests/integration.cjs
