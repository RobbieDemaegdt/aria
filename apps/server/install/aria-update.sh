#!/bin/bash
# Puts a newer @PRODUCT@ in the place of this one, as root, and the old one back when the new one doesn't come up (docs/linux-plan.md,
# "Installing and updating").
#
# systemd starts it when ARIA leaves a note in its own folder (@NAME@-update.path). ARIA isn't root and can only ask for a version. This
# decides: it takes a newer version of @PRODUCT@, reads from GitHub itself what that version's download has to look like, and checks a copy of
# what ARIA downloaded, where ARIA can't change it anymore. Then that version's own installer does the work.
#
# What it couldn't do, it leaves in a note back: the version, a number (src/update.ts has the words), and what a program said about it.
# What it's doing is in the journal: sudo @NAME@ logs
set -uo pipefail
umask 022
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
unset CDPATH BASH_ENV ENV LD_PRELOAD LD_LIBRARY_PATH
cd /

readonly name='@NAME@' product='@PRODUCT@'
readonly RELEASES='https://github.com/RobbieDemaegdt/aria/releases/download'
readonly home=/opt/$name data=/var/lib/$name/data unit=/etc/systemd/system/$name.service
# Only root's. While it's there, an update is under way: what it says is "<old version> <new version>".
readonly underway=$home/underway
# How long a new version has to start, and then to stay.
readonly START=${ARIA_UPDATE_START:-180} STAY=${ARIA_UPDATE_STAY:-15}

placed=no
# When the new one was started: what it said is from then on.
since=$(date +%s)

main() {
  [[ $(id -u) == 0 ]] || { echo "This has to run as root." >&2; exit 1; }
  user=$(sed -n 's/^User=//p' "$unit" 2>/dev/null)
  [[ -n $user && $user != root ]] || { echo "$product isn't installed as a service here." >&2; exit 1; }
  group=$(id --group --name "$user")
  installed=$(readlink "$home/current") || { echo "There's no $home/current." >&2; exit 1; }
  # The machine stopped in the middle of one: that comes first.
  if [[ -e $underway ]]; then
    read -r old new <"$underway"
    placed=yes
    echo "An update from $old to $new was interrupted."
    [[ $installed == "$new" ]] || { forget_copy; refuse 23 ""; }
    judge
    return
  fi
  ask
}

# ── ARIA's folder is ARIA's: what's in it is only touched as ARIA's user, for whom a link leads nowhere new ───────
as() { setpriv --reuid "$user" --regid "$group" --init-groups -- "$@"; }

# The note back. An ARIA that runs reads it, and one that starts too.
note() {
  # shellcheck disable=SC2016
  printf '%s %s\n%s\n' "$new" "$1" "$2" | head -c 2000 | as sh -c 'umask 077; cat >"$1.new" && mv -- "$1.new" "$1"' sh "$data/update/result"
}

forget_copy() { as rm -rf -- "$data/before-update"; }

# The new one never ran: the old one goes on.
refuse() {
  echo "Not updated to $new ($1). $2"
  # Not one that was there before, to go back to.
  [[ $placed == yes && $installed != "$new" ]] && rm -rf -- "${home:?}/$new"
  note "$1" "$2"
  rm -f -- "$underway"
  systemctl is-active --quiet "$name.service" || systemctl start "$name.service"
  exit 0
}

# ── what ARIA asks for ────────────────────────────────────────────────────────────────────────────────────────────
ask() {
  new=$(as head -c 100 "$data/update/request" 2>/dev/null) || exit 0
  # First of all: systemd looks again as soon as this is over.
  as rm -f -- "$data/update/request" "$data/update/result"
  local part='(0|[1-9][0-9]{0,5})' pre='' newest
  # A version with a part such as -beta.1 is ARIA Preview's, which is another service.
  [[ $name == *-preview ]] && pre='-[0-9A-Za-z]+([.-][0-9A-Za-z]+)*'
  if ! [[ $new =~ ^$part\.$part\.$part$pre$ ]]; then
    new=?
    refuse 10 ""
  fi
  # A ~ sorts before nothing at all, as a pre-release does before its release.
  newest=$(printf '%s\n%s\n' "${installed//-/\~}" "${new//-/\~}" | sort --version-sort | tail -n 1)
  [[ $new != "$installed" && $newest == "${new//-/\~}" ]] || refuse 11 ""

  local arch file sum work
  case $(uname -m) in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; *) refuse 10 "" ;; esac
  file=ARIA-Server-$new-linux-$arch.tar.gz
  echo "$product $installed asks for $new."
  work=$(mktemp -d "$home/.update.XXXXXXXX") || refuse 15 ""
  # shellcheck disable=SC2064
  trap "rm -rf -- '$work'" EXIT
  curl --disable --fail --silent --show-error --location --max-redirs 5 --proto =https --proto-redir =https --connect-timeout 20 --max-time 60 --max-filesize 65536 \
    --output "$work/SHA256SUMS" "$RELEASES/v$new/SHA256SUMS" || refuse 12 ""
  sum=$(awk -v name="$file" '$2 == name || $2 == "*" name { print $1 }' "$work/SHA256SUMS")
  [[ $sum =~ ^[0-9a-f]{64}$ ]] || refuse 12 ""

  # From here on it's a copy that only root can change.
  { as test -f "$data/update/$file" && as test -r "$data/update/$file"; } || refuse 13 ""
  as cat -- "$data/update/$file" >"$work/$file" || refuse 15 ""
  [[ $(sha256sum <"$work/$file" | cut -d ' ' -f 1) == "$sum" ]] || refuse 13 ""
  tar --extract --gzip --file "$work/$file" --directory "$work" --no-same-owner --no-same-permissions || refuse 15 ""
  rm -f -- "$work/$file"
  local inside=$work/${file%.tar.gz}
  [[ $(cat "$inside/VERSION" 2>/dev/null) == "$new" && -x $inside/install.sh ]] || refuse 14 ""
  # A newer version can need a program the old one didn't.
  local missing
  missing=$("$inside/install.sh" --check 2>&1) || refuse 16 "$missing"

  rm -rf -- "${home:?}/$new"
  mv -T -- "$inside" "$home/$new" || refuse 15 ""
  placed=yes
  replace
}

# ── the new one in its place ──────────────────────────────────────────────────────────────────────────────────────
replace() {
  old=$installed
  echo "Stopping $old."
  systemctl stop "$name.service" || true
  # An older ARIA refuses a newer one's database, so going back needs this one.
  # shellcheck disable=SC2016
  as sh -c 'umask 077; cd "$1" && rm -rf before-update && mkdir before-update && for file in aria.db aria.db-wal aria.db-shm; do [ ! -e "$file" ] || cp -- "$file" before-update/ || exit 1; done' sh "$data" \
    || { forget_copy; refuse 15 ""; }
  printf '%s %s\n' "$old" "$new" >"$underway"
  sync
  echo "Installing $new."
  since=$(date +%s)
  # Its last step waits until it's up. Longer than this, it isn't.
  timeout "$START" "$home/$new/install.sh" </dev/null
  echo "Its installer ended with $?."
  installed=$(readlink "$home/current")
  [[ $installed == "$new" ]] || { forget_copy; refuse 21 ""; }
  judge
}

pid() { systemctl show "$name.service" --property=MainPID --value; }
again() { systemctl show "$name.service" --property=NRestarts --value; }

# Whether the new one is up, and still the same one a while later.
judge() {
  local first=0
  for _ in $(seq "$START"); do
    systemctl is-active --quiet "$name.service" && first=$(pid)
    [[ $first != 0 ]] && break
    # systemd gave up, or it failed often enough to know.
    systemctl is-failed --quiet "$name.service" && break
    [[ $(again) -ge 3 ]] && break
    sleep 1
  done
  if [[ $first != 0 ]]; then
    sleep "$STAY"
    if systemctl is-active --quiet "$name.service" && [[ $(pid) == "$first" ]]; then
      # From now on that version's own updater. It has been running, so this file can go: what's open stays whole.
      cp -- "$home/$new/bin/aria-update" "$home/bin/aria-update.new" && mv -- "$home/bin/aria-update.new" "$home/bin/aria-update"
      rm -f -- "$underway"
      forget_copy
      echo "$product $new runs."
      return
    fi
  fi
  back
}

# ── the old one back ──────────────────────────────────────────────────────────────────────────────────────────────
back() {
  local said
  # Its own words, or else the first that looks like a reason.
  said=$(journalctl --unit "$name.service" --since "@$since" --output cat --no-pager 2>/dev/null)
  said=$(grep --max-count 1 "^ARIA couldn't start" <<<"$said" || grep --max-count 1 --extended-regexp '(^|[a-zA-Z])Error: ' <<<"$said")
  said=${said:0:300}
  echo "$new doesn't stay up. Going back to $old."
  systemctl stop "$name.service" || true
  systemctl reset-failed "$name.service" 2>/dev/null || true
  # shellcheck disable=SC2016
  if ! as sh -c 'cd "$1" && [ -e before-update/aria.db ] && rm -f aria.db aria.db-wal aria.db-shm && mv -- before-update/* . && rmdir before-update' sh "$data"; then
    echo "The copy of the database isn't there: $data stays as it is."
  fi
  # Before the old one starts, which reads it then.
  note 22 "$said"
  # The same installer that put it there, for whatever else the new one changed.
  "$home/$old/install.sh" </dev/null
  echo "Its installer ended with $?."
  installed=$(readlink "$home/current")
  [[ $installed == "$new" ]] || rm -rf -- "${home:?}/$new"
  rm -f -- "$underway"
}

# Read as a whole before anything is done: the folder this is in can go.
main
exit
