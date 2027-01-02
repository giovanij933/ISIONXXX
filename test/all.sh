#!/usr/bin/env bash
# Every suite of the release check, four at a time, the longest first (see README.md):
#   SITE=<a folder per app> bash all.sh <APP>      <APP> and the TODAY shell; ISIONXXX: all seven
# GitHub's machines have four processors, and each suite has its own server, port and browser. One after another they took
# 24 minutes, so close to an app's 25-minute limit that a run on main that first waited for the other apps' merges was
# cut off. Each suite prints what it said in one piece when it ends, and one failing doesn't stop the others.
set -uo pipefail
APP=$1 T=$(cd "$(dirname "$0")" && pwd) LOGS=$(mktemp -d)
suite() {
  local n=$1 rc=0 apps=()
  [ "$APP" = ISIONXXX ] || apps=("$APP" ISIONXXX)
  case $n in
    # the app and the shell, which reads every app's data: empty, with sample data, offline and with corrupted saved data
    ship) node "$T/ship.js" "${apps[@]}" ;;
    # the iPhone lane: the same two in WebKit, Safari's engine, on an iPhone-sized screen
    webkit) node "$T/webkit.test.js" "${apps[@]}" ;;
    # how every page and sheet reads on a year of data, from a small phone to a computer
    look) node "$T/look.test.js" "${apps[@]}" ;;
    # TODAY's sleep and everything else checked on a clock the test sets, in four parts
    checkin-*) PART=${n#*-}/4 node "$T/checkin.test.js" ;;
    # sync between devices, through a gist faked in the test, in two halves
    sync-*) PART=${n#*-}/2 node "$T/sync.test.js" ;;
    # db (db.js, the database layer every app loads first)
    # personal (the homepage in ISIONXXX/personal, which links into every app) · stored (saved data is never markup: a
    # marker in every saved value, every app and TODAY opened, ARCHITECTURE.md 2u) · learn (every figure LEARN's lessons
    # quote from the apps' data, worked out again from their sample years; and what LEARN keeps of what you do)
    *) node "$T/$n.test.js" ;;
  esac > "$LOGS/$n" 2>&1 || rc=$?
  { flock 9
    printf '\n== %s: %s in %d s\n' "$n" "$([ $rc = 0 ] && echo passed || echo "FAILED, exit $rc")" $SECONDS
    cat "$LOGS/$n"; echo "$n $rc" >> "$LOGS/ended"; } 9> "$LOGS/lock"
}
export -f suite; export APP T LOGS
all="ship sync-1 sync-2 checkin-3 webkit look checkin-2 stored checkin-1 db checkin-4 personal learn"
printf '%s\n' $all | xargs -P "${AT_ONCE:-4}" -I{} bash -c 'suite {}'
ended=$(grep -c ' 0$' "$LOGS/ended") failed=$(for n in $all; do grep -q "^$n 0$" "$LOGS/ended" || echo "$n"; done)
echo; echo "== $ended of $(wc -w <<< "$all") suites passed in $SECONDS s${failed:+. Failed: $(echo $failed)}"
[ -z "$failed" ]
