#!/bin/bash
# Runs a command in a small Linux desktop of its own: a screen, a session bus, a window manager if there is one, and GNOME's keyring, open.
# It's what the UI specs need on a machine without a desktop (CI), and it keeps them out of your own keyring on one that has it.
#   scripts/in-linux-desktop.sh npx playwright test ui-      (from apps/desktop, after npm run build)
set -euo pipefail
own=$(mktemp -d "${TMPDIR:-/tmp}/aria-desktop.XXXXXX")
trap 'rm -rf -- "$own"' EXIT
mkdir -m 700 "$own/run" "$own/data"
export XDG_RUNTIME_DIR="$own/run" XDG_CURRENT_DESKTOP=GNOME XDG_SESSION_TYPE=x11
unset WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS
ARIA_KEYRING="$own/data" xvfb-run -a -s "-screen 0 1600x1000x24" dbus-run-session -- bash -c '
  command -v openbox > /dev/null && { openbox > /dev/null 2>&1 & }
  printf aria | XDG_DATA_HOME="$ARIA_KEYRING" gnome-keyring-daemon --unlock --components=secrets > /dev/null 2>&1
  "$@"' desktop "$@"
