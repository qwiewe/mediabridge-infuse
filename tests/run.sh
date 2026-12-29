#!/bin/sh
set -eu
find server/modules/emby -name '*.js' -print | while IFS= read -r file; do node --check "$file"; done
node tests/health.cjs
node tests/range.cjs
node tests/integration.cjs
# Playback regression checks
node tests/guardrails.cjs
node tests/tail-test.cjs
node tests/duration-test.cjs
node tests/audio-switch-test.cjs
node tests/speed-catalog-test.cjs
node tests/speed-refresh-test.cjs
node tests/speed-race-test.cjs
node tests/speed-priority.cjs
node tests/range-extended.cjs
node tests/streaming-tests.cjs
node tests/hint-test-16.cjs
node tests/index-layout.cjs
