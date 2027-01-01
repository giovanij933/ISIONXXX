#!/usr/bin/env bash
# What each repo's release-check workflow runs (see README.md):
#   bash ci.sh <APP> <checkout>
# Lays out the site, installs Chromium and WebKit and runs the release check: the app and the shell, which reads every app's
# data; the shell's own run checks all seven, since this harness and the shared files live here.
set -euo pipefail
APP=$1 SELF=$2 HERE=$(cd "$(dirname "$0")" && pwd)
export SITE=${SITE:-$PWD/site}
# on New York time, as the apps are used: the runners' own clock is UTC, where a day worked out in the wrong time zone
# still comes out right
export TZ=${TZ:-America/New_York}
bash "$HERE/site.sh" "$APP" "$SELF"
# the harness as it will be merged: this PR's own in the shell's repo, else main with any same-named branch merged in
T=$SITE/ISIONXXX/test
npm ci --prefix "$T" --no-audit --no-fund
# in Playwright's image (the workflows run in it) the browsers and their system packages are already there; anywhere else
# they're installed, with the packages from Ubuntu's servers
if [ -d /ms-playwright ]; then "$T/node_modules/.bin/playwright" install chromium webkit
else "$T/node_modules/.bin/playwright" install --with-deps chromium webkit; fi
# on main the other apps' merges may still be landing: their files are fetched again until the shared ones match (ship.js,
# up to 6 minutes), before any suite reads them. After that a file that differs is a failure at once
if [ "${BRANCH:-main}" = main ]; then node "$T/ship.js" --shared || true; fi
DRIFT_TRIES=0 bash "$T/all.sh" "$APP"
