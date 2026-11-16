#!/bin/sh
# The merge gate. CI runs this same script, so a laptop and a runner agree on
# what "green" means. Requires the two CLIs the checks use: node (pinned in
# .node-version) and rumdl (pinned in .rumdl-version).
set -eu
cd "$(dirname "$0")/.."

echo "==> Markdown lint"
rumdl check .

echo "==> Checker unit tests"
node --test scripts/*.test.mjs

echo "==> Skill rules"
node scripts/check_skills.mjs --strict
