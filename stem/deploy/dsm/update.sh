#!/bin/sh
# Task Scheduler on the NAS runs this every five minutes as root. See docs/deployment.md.
# Also by hand: sh update.sh --rollback, or --retry <build>
set -eu
cd "$(dirname "$0")/../.."
# This runs as root, so nobody else may be able to change it. Says so once, until the next restart of the NAS.
if [ "$(id -u)" = 0 ] && [ -n "$(find deploy settings.env \( ! -user 0 -o -perm -0020 -o -perm -0002 \) | head -n 1)" ]; then
    [ $# -eq 0 ] && [ -e /run/stemapp-permissions ] && exit 0
    : > /run/stemapp-permissions
    echo "Updates are off: others can change the files in $(pwd). See \"The NAS\" in docs/deployment.md."
    exit 1
fi
rm -f /run/stemapp-permissions 2>/dev/null || :
set -a
. ./settings.env
set +a
export PATH="/usr/local/bin:$PATH" PYTHONDONTWRITEBYTECODE=1
umask 022
exec "${STEMAPP_PYTHON:-python3}" -m deploy.dsm.update "$@"
