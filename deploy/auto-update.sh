#!/usr/bin/env bash
# Greatodeal website: updates itself.
# Cron runs this every 5 minutes. When new code was pushed to the branch the
# server is on, it pulls it, builds what changed and restarts it. If a build
# fails, it goes back to the version that worked and skips the broken one.
# Log: /var/log/greatodeal-auto-update.log
#
# Switch on once (as the user that runs pm2):
#   (crontab -l 2>/dev/null | grep -v greatodeal/deploy/auto-update.sh; echo "*/5 * * * * bash /var/www/greatodeal/deploy/auto-update.sh") | crontab -

set -u
APP=/var/www/greatodeal
LOG=/var/log/greatodeal-auto-update.log
SKIP=/var/tmp/greatodeal-auto-update.skip

# cron starts with almost no PATH: find node, npm and pm2
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:$PATH"
if [ -s "$HOME/.nvm/nvm.sh" ]; then . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1; fi

cd "$APP" || exit 0
exec 9>/var/tmp/greatodeal-auto-update.lock
flock -n 9 || exit 0   # one update at a time

BRANCH=$(git rev-parse --abbrev-ref HEAD)
git fetch -q origin "$BRANCH" 2>>"$LOG" || exit 0
OLD=$(git rev-parse HEAD)
NEW=$(git rev-parse "origin/$BRANCH")
[ "$OLD" = "$NEW" ] && exit 0
[ -f "$SKIP" ] && [ "$(cat "$SKIP")" = "$NEW" ] && exit 0   # this version failed before

say() { echo "$(date -u '+%F %T') $*" >>"$LOG"; }
say "update $BRANCH ${OLD:0:7} -> ${NEW:0:7}"

CHANGED=$(git diff --name-only "$OLD" "$NEW")
if ! git merge -q --ff-only "origin/$BRANCH" >>"$LOG" 2>&1; then
  say "stopped: the server copy has its own changes, so it cannot update by itself"
  echo "$NEW" >"$SKIP"
  exit 1
fi

backend()  { (cd "$APP/backend"  && npm install --no-audit --no-fund >>"$LOG" 2>&1 && npm run build >>"$LOG" 2>&1); }
frontend() { (cd "$APP/frontend" && npm install --no-audit --no-fund >>"$LOG" 2>&1 && npm run build >>"$LOG" 2>&1); }

back_to_old() {
  say "build failed: going back to ${OLD:0:7}"
  echo "$NEW" >"$SKIP"
  git reset -q --hard "$OLD"
  if echo "$CHANGED" | grep -q '^backend/';  then backend  && pm2 restart greatodeal-backend  >>"$LOG" 2>&1; fi
  if echo "$CHANGED" | grep -q '^frontend/'; then frontend && pm2 restart greatodeal-frontend >>"$LOG" 2>&1; fi
  exit 1
}

if echo "$CHANGED" | grep -q '^backend/'; then
  backend || back_to_old
fi
if echo "$CHANGED" | grep -q '^frontend/'; then
  frontend || back_to_old
fi
if echo "$CHANGED" | grep -q '^backend/';  then pm2 restart greatodeal-backend  >>"$LOG" 2>&1; fi
if echo "$CHANGED" | grep -q '^frontend/'; then pm2 restart greatodeal-frontend >>"$LOG" 2>&1; fi
rm -f "$SKIP"
say "done: now on ${NEW:0:7}"
