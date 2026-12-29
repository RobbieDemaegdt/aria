#!/bin/bash
# Tries ARIA's Linux packages on a clean distribution, in a container (docs/linux-plan.md, Phase D):
#
#   test-package/run.sh <image> <deb|rpm|appimage> <old version> <new version>       (from apps/desktop, with both in dist/)
#
# `this-machine` for an image tries it here, for what a container hasn't: Ubuntu's AppArmor. That changes this machine, so only on one that's
# thrown away after it (CI).
#
# It installs the old one with the system's own package manager, starts it as a normal user, and looks at what ARIA says: the window, the
# keys, the tasks' sandbox. Then ARIA updates itself to the new one, from a GitHub made up here, through the real pkexec and its policy.
# An AppImage isn't installed: it's put in the user's home, on a system that has what the doctor asks for, and replaces itself.
# Needs Docker, and Node on this machine. DOCKER_ARGS adds to `docker run`.
set -euo pipefail
cd "$(dirname "$0")/.."
image=$1 kind=$2 old=$3 new=$4
own=$(mktemp -d "${TMPDIR:-/tmp}/aria-package.XXXXXX")
trap 'rm -rf -- "$own"' EXIT

# A certificate authority of this try alone, and GitHub's names from it.
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=ARIA package try" -keyout "$own/ca.key" -out "$own/ca.crt" 2> /dev/null
openssl req -newkey rsa:2048 -nodes -subj "/CN=github.com" -keyout "$own/github.key" -out "$own/github.csr" 2> /dev/null
printf 'subjectAltName=DNS:github.com,DNS:api.github.com,DNS:release-assets.githubusercontent.com\n' > "$own/names"
openssl x509 -req -in "$own/github.csr" -CA "$own/ca.crt" -CAkey "$own/ca.key" -CAcreateserial -days 2 -extfile "$own/names" -out "$own/github.crt" 2> /dev/null
# Its key as Chromium takes it, made here: a clean system doesn't have openssl.
openssl x509 -in "$own/github.crt" -pubkey -noout | openssl pkey -pubin -outform der | openssl dgst -sha256 -binary | base64 > "$own/github.pin"
chmod 755 "$own"
chmod 644 "$own"/*

node=$(dirname "$(dirname "$(node -p process.execPath)")")
if [ "$image" = this-machine ]; then
  [ "${CI-}" = true ] || { echo "This changes the machine it runs on: only in CI." >&2; exit 1; }
  sudo ln -sfn "$PWD/test-package" /try
  sudo ln -sfn "$PWD/dist" /packages
  sudo ln -sfn "$own" /own
  sudo ln -sfn "$node" /node
  sudo bash /try/inside.sh "$kind" "$old" "$new"
  exit
fi

# Privileged, for the sandbox of the tasks: a container otherwise keeps it from what a PC allows.
# shellcheck disable=SC2086
docker run --rm --privileged ${DOCKER_ARGS:-} \
  --volume "$PWD/test-package:/try:ro" --volume "$PWD/dist:/packages:ro" --volume "$own:/own:ro" \
  --volume "$node:/node:ro" \
  "$image" bash /try/inside.sh "$kind" "$old" "$new"
