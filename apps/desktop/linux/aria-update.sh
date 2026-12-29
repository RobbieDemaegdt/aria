#!/bin/bash
# Installs a newer @PRODUCT@ from its GitHub release, as root: `aria-update <version> <file> <pid> [proxy]`.
#
# ARIA starts it through pkexec, after your desktop asked for an administrator's password. A package belongs to root, and ARIA doesn't: so
# ARIA can only ask for a version, and this decides whether that's installed. It takes a newer version of this app, reads from GitHub itself
# what that version's package has to look like, and checks a copy of the one ARIA downloaded, where ARIA can't change it anymore. Then it
# says READY, waits until ARIA (the process <pid>) has stopped, and has the system's own package manager install it.
#
# What it ends with tells ARIA what to say (src/main/linux/update.ts): below 20 nothing happened and ARIA goes on, from 20 on ARIA had quit.
set -uo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
unset CDPATH BASH_ENV ENV

readonly PACKAGE='@PACKAGE@'
# yes: only versions with a part such as -beta.1, which are ARIA Preview's. no: only the others.
readonly PREVIEW='@PREVIEW@'
readonly RELEASES='https://github.com/RobbieDemaegdt/aria/releases/download'
log=/var/log/aria-update.log

stop() {
  echo "$2" >&2
  exit "$1"
}

[ "$(id -u)" -eq 0 ] || stop 10 "This has to run as root."
version=${1-}
file=${2-}
pid=${3-}
proxy=${4-}

pre='(-[0-9A-Za-z]+([.-][0-9A-Za-z]+)*)'
[ "$PREVIEW" = yes ] || pre=''
[[ $version =~ ^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$pre$ ]] || stop 10 "That isn't a version of @PRODUCT@."
[[ $pid =~ ^[1-9][0-9]{0,9}$ ]] || stop 10 "That isn't a process."
[[ -z $proxy || $proxy =~ ^https?://[0-9A-Za-z.-]+(:[0-9]{1,5})?$ ]] || stop 10 "That isn't a proxy."
[[ $file == /* && -f $file ]] || stop 10 "There's no download."

# How it was installed says how it's updated. A package can't have a hyphen in its version, so a beta has a ~ there.
if installed=$(dpkg-query --showformat='${Version}' --show "$PACKAGE" 2> /dev/null) && [ -n "$installed" ]; then
  kind=deb
  arch=$(dpkg --print-architecture)
  name="${PACKAGE}_${version}_${arch}.deb"
elif installed=$(rpm --query --queryformat '%{VERSION}' "$PACKAGE" 2> /dev/null) && [ -n "$installed" ]; then
  kind=rpm
  arch=$(rpm --query --queryformat '%{ARCH}' "$PACKAGE")
  name="${PACKAGE}-${version}.${arch}.rpm"
else
  stop 10 "$PACKAGE isn't installed as a package."
fi
packaged=${version//-/\~}
newest=$(printf '%s\n%s\n' "$installed" "$packaged" | sort --version-sort | tail -n 1)
[[ $packaged != "$installed" && $newest == "$packaged" ]] || stop 11 "Version $version isn't newer than the one that's installed ($installed)."

work=$(mktemp -d /var/cache/aria-update.XXXXXXXX) || stop 15 "There's no room to install it."
trap 'rm -rf -- "$work"' EXIT

fetch=(curl --disable --fail --silent --show-error --location --max-redirs 5 --proto =https --proto-redir =https --connect-timeout 20 --max-time 60 --max-filesize 65536)
[ -z "$proxy" ] || fetch+=(--proxy "$proxy")
"${fetch[@]}" --output "$work/SHA256SUMS" "$RELEASES/v$version/SHA256SUMS" || stop 12 "GitHub's checksums for version $version couldn't be read."
sum=$(awk -v name="$name" '$2 == name || $2 == "*" name { print $1 }' "$work/SHA256SUMS")
[[ $sum =~ ^[0-9a-f]{64}$ ]] || stop 12 "Version $version has no checksum for $name."

# From here on it's a copy that only root can change.
cp -- "$file" "$work/$name" || stop 15 "There's no room to install it."
[ "$(sha256sum < "$work/$name" | cut -d ' ' -f 1)" = "$sum" ] || stop 13 "The download isn't the package GitHub has for version $version."
if [ "$kind" = deb ]; then
  inside=$(dpkg-deb --showformat='${Package} ${Version}' --show "$work/$name")
else
  inside=$(rpm --query --package --queryformat '%{NAME} %{VERSION}' "$work/$name" 2> /dev/null)
fi
[ "$inside" = "$PACKAGE $packaged" ] || stop 14 "The package is something else: $inside."

echo READY
# ARIA is on its way out, and nobody listens anymore. The log is for whoever looks into it; nothing below may stop for want of one.
umask 022
{ : >> "$log"; } 2> /dev/null || log=/dev/null
exec >> "$log" 2>&1
echo "== $(date --iso-8601=seconds) $PACKAGE $installed -> $packaged"
for _ in $(seq 600); do
  [ -d "/proc/$pid" ] || break
  sleep 0.2
done
[ -d "/proc/$pid" ] && stop 20 "@PRODUCT@ didn't stop, so nothing was installed."

export DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1
if [ "$kind" = deb ]; then
  apt-get --yes --option DPkg::Lock::Timeout=300 install "$work/$name"
elif command -v dnf > /dev/null; then
  dnf --assumeyes install "$work/$name"
elif command -v zypper > /dev/null; then
  zypper --non-interactive install --allow-unsigned-rpm "$work/$name"
else
  rpm --upgrade "$work/$name"
fi || stop 21 "The package manager stopped with $?."
echo "Installed."
