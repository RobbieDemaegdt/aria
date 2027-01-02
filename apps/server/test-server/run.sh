#!/bin/bash
# Tries ARIA as a service on a server with systemd (docs/linux-plan.md, Phase F), from apps/server with a build in dist/:
#
#   test-server/run.sh <image> <version> [<next> <last>]
#
# It installs ARIA with install.sh, lets a phone in from the terminal, restarts the whole machine, and looks whether the phone finds ARIA
# again with nobody signed in. With two more versions, built with --tar, it updates ARIA to them, and has it go back from one. In a container that boots with systemd, which needs Docker. `this-machine` for an image tries it here, for
# what a container hasn't: Ubuntu's AppArmor. That changes this machine, so only on one that's thrown away after it (CI).
# DOCKER_BUILD_ARGS adds to `docker build`.
set -euo pipefail
cd "$(dirname "$0")/.."
image=$1 version=$2 next=${3-} last=${4-}
build=$PWD/dist/ARIA-Server-$version-linux-$(node -p process.arch)
[ -d "$build" ] || { echo "There's no $build: npm run build -- --version $version" >&2; exit 1; }

if [ "$image" = this-machine ]; then
  [ "${CI-}" = true ] || { echo "This changes the machine it runs on: only in CI." >&2; exit 1; }
  # Copies, since others on this machine use them too, and may not come in here.
  sudo cp -R "$PWD/test-server" /try
  sudo cp -R "$build" /download
  for part in install restart leave; do sudo /download/bin/node /try/try.mjs "$part" "$version"; done
  exit
fi

tag=aria-server-try:$(printf '%s' "$image" | tr -c 'a-zA-Z0-9\n' -)
# shellcheck disable=SC2086
docker build --quiet ${DOCKER_BUILD_ARGS:-} --build-arg "IMAGE=$image" --tag "$tag" test-server > /dev/null
name=aria-server-try-$$
trap 'docker rm --force "$name" > /dev/null 2>&1 || true' EXIT
# Privileged, for the sandbox of the tasks: a container otherwise keeps it from what a server allows.
docker run --detach --privileged --cgroupns private --hostname my-server --name "$name" --tmpfs /run --tmpfs /tmp \
  --volume "$PWD/test-server:/try:ro" --volume "$build:/download:ro" --volume "$PWD/dist:/builds:ro" "$tag" \
  /bin/sh -c 'mount --make-rshared / && chmod 0666 /dev/net/tun && exec /sbin/init' > /dev/null
# (What a machine has and a container hasn't: mounts that reach every service, as its key does, and a network device its users may open.)
up() {
  for _ in $(seq 60); do
    # Degraded is fine: a container lacks a thing or two a machine has. It's said with an error, so not what this returns.
    case $(docker exec "$name" systemctl is-system-running 2> /dev/null) in running | degraded) return 0 ;; esac
    sleep 0.5
  done
  echo "It doesn't boot." >&2
  exit 1
}
up
docker exec "$name" /download/bin/node /try/try.mjs install "$version"
echo "== the machine starts again"
docker restart --time 60 "$name" > /dev/null
up
docker exec "$name" /download/bin/node /try/try.mjs restart "$version"
[ -z "$last" ] || docker exec "$name" /download/bin/node /try/try.mjs update "$version" "$next" "$last"
docker exec "$name" /download/bin/node /try/try.mjs leave "$version"
