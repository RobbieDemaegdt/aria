#!/bin/bash
# Installs ARIA as a service on this server, or a newer one over it, from the folder this is in. Run it as root:
#
#   sudo ./install.sh                  as a user of its own, "aria"
#   sudo ./install.sh --user <you>     as you: then its tasks can do what you can, when you approve something outside the sandbox
#   sudo ./install.sh --uninstall      takes it away. Your data stays, unless you add --data
#   sudo ./install.sh --check          only says what's missing
#
# It says what's missing first, and changes nothing until it can finish.
set -euo pipefail
umask 022
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
# Before anything else: a path like ./install.sh is from where you are now.
here=$(dirname "$(readlink -f "$0")")
cd /

say() { printf '%s\n' "$*"; }
stop() { printf '%s\n' "$*" >&2; exit 1; }

version=$(cat "$here/VERSION" 2>/dev/null) || stop "This isn't a whole ARIA: unpack the download, and run install.sh in it."
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] || stop "This isn't a whole ARIA: its version can't be read."
# A pre-release is ARIA Preview, next to ARIA, with a service, folders and a port of its own.
if [[ $version == *-* ]]; then name=aria-preview product="ARIA Preview" port=47801; else name=aria product=ARIA port=47800; fi

user=
do=install
data=no
while (($#)); do
  case $1 in
    --user) user=${2:-}; [[ -n $user ]] || stop "Which user? --user <name>"; shift ;;
    --uninstall) do=uninstall ;;
    --data) data=yes ;;
    --check) do=check ;;
    -h | --help) sed -n '2,9s/^# \{0,1\}//p' "$here/install.sh"; exit 0 ;;
    *) stop "install.sh doesn't know $1. Try --help." ;;
  esac
  shift
done

[[ $(id -u) == 0 ]] || stop "Installing a service needs root: sudo $here/install.sh"
[[ -d /run/systemd/system ]] || stop "This system doesn't run systemd, which starts ARIA. (Inside a container there often is none.)"

unit=/etc/systemd/system/$name.service
profile=/etc/apparmor.d/$name-service
link=/usr/local/bin/$name

# ── taking it away ────────────────────────────────────────────────────────────────────────────────────────────────
if [[ $do == uninstall ]]; then
  owner=$(stat -c %U "/var/lib/$name" 2>/dev/null || true)
  systemctl disable --now "$name-update.path" "$name.service" 2>/dev/null || true
  rm -f -- "$unit" "/etc/systemd/system/$name-update.service" "/etc/systemd/system/$name-update.path"
  systemctl daemon-reload
  systemctl reset-failed "$name.service" 2>/dev/null || true
  [[ -L $link && $(readlink "$link") == "/opt/$name/"* ]] && rm -f -- "$link"
  if [[ -e $profile ]]; then
    apparmor_parser --remove "$profile" 2>/dev/null || true
    rm -f -- "$profile"
  fi
  if [[ $data == yes ]]; then
    rm -rf -- "/var/lib/$name" "/etc/$name"
    # Only the user this made.
    [[ $owner == "$name" ]] && userdel "$name" 2>/dev/null || true
    say "$product is gone, with its data."
  else
    say "$product is gone. Its data and your projects are still in /var/lib/$name, and its settings in /etc/$name."
  fi
  # This file is in there too: it's read already, up to here and to the end.
  rm -rf -- "/opt/$name"
  exit 0
fi

# ── what has to be there ──────────────────────────────────────────────────────────────────────────────────────────
case $(uname -m) in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; *) stop "ARIA is made for x86_64 and aarch64, and this is $(uname -m)." ;; esac
[[ -d $here/app/node_modules/@microsoft/copilot-sdk-linux-$arch ]] || stop "This download is for another kind of machine. This one needs linux-$arch."
"$here/bin/node" --version >/dev/null 2>&1 || stop "The Node this brings doesn't start here. ARIA needs a system with glibc 2.28 or newer, such as Debian 12, Ubuntu 22.04 or Fedora."

for part in aria.service aria-update.sh aria-update.service aria-update.path; do
  [[ -f $here/$part ]] || stop "This isn't a whole ARIA: $part isn't in it. Unpack the download again."
done

missing=()
need() { command -v "$1" >/dev/null || missing+=("$2"); }
need git git
need gh gh
need bwrap bubblewrap
need slirp4netns slirp4netns
need iptables iptables
need ip iproute2
need curl curl
# With systemd's own name service, as on Ubuntu, a task in the sandbox finds no name server. This has programs ask that service another way.
if grep -q '^nameserver 127\.0\.0\.53' /etc/resolv.conf 2>/dev/null && command -v dpkg >/dev/null && ! dpkg -s libnss-resolve >/dev/null 2>&1; then
  missing+=(libnss-resolve)
fi
if ((${#missing[@]})); then
  if command -v apt-get >/dev/null; then how="sudo apt-get install ${missing[*]}"
  elif command -v dnf >/dev/null; then
    dnf_missing=("${missing[@]/#iptables/iptables-nft}")
    how="sudo dnf install ${dnf_missing[*]/#iproute2/iproute}"
  else how="Install them with your system's package manager."; fi
  stop "Missing, and needed: ${missing[*]}
  $how
Then run this again. Nothing was changed."
fi
[[ $do != check ]] || exit 0

# Installed before, it stays whose it was.
before=$(sed -n 's/^User=//p' "$unit" 2>/dev/null || true)
[[ -z $user || -z $before || $user == "$before" ]] || stop "$product runs as $before here. To have it run as $user, take it away first: sudo $name uninstall"
user=${user:-${before:-$name}}
if [[ $user != "$name" ]]; then
  id "$user" >/dev/null 2>&1 || stop "There's no user $user here."
  [[ $(id -u "$user") != 0 ]] || stop "ARIA doesn't run as root."
fi
if [[ -e $link || -L $link ]]; then
  [[ -L $link && $(readlink "$link") == "/opt/$name/"* ]] || stop "$link is there already, and isn't ARIA's. Nothing was changed."
fi

# ── the program ───────────────────────────────────────────────────────────────────────────────────────────────────
say "Installing $product $version, to run as $user."
if ! id "$user" >/dev/null 2>&1; then
  useradd --system --user-group --home-dir "/var/lib/$name" --no-create-home --shell /usr/sbin/nologin --comment "$product" "$user"
fi
group=$(id -gn "$user")
home=$(getent passwd "$user" | cut -d: -f6)

# Root's, so ARIA can't change its own program.
install -d -m 0755 "/opt/$name"
target=/opt/$name/$version
if [[ $here != "$target" ]]; then
  rm -rf -- "$target.new"
  cp -R --no-preserve=ownership -- "$here" "$target.new"
  chown -R root:root "$target.new"
  chmod -R u+rwX,go+rX,go-w "$target.new"
fi

install -d -m 0755 "/etc/$name"
install -d -m 0700 -o "$user" -g "$group" "/var/lib/$name"
# What's in there is ARIA's, so ARIA's user makes it: root would follow a link somebody left in its place.
runuser -u "$user" -- mkdir -p -m 0700 -- "/var/lib/$name/data" "/var/lib/$name/projects" "/var/lib/$name/wt"

# ── its key ───────────────────────────────────────────────────────────────────────────────────────────────────────
# Encrypted for this machine by systemd (with its TPM when it has one), or on an older systemd in a file only root can read.
sealed=/etc/$name/aria-key.cred
file=/etc/$name/secret.key
opens() { systemd-creds decrypt --name=aria-key "$sealed" - 2>/dev/null | base64 -d 2>/dev/null | wc -c; }
if [[ -e $sealed && $(opens) != 32 ]]; then
  mv -- "$sealed" "$sealed.$(date +%s).unreadable"
  say "ARIA's key can't be opened on this machine anymore, so it gets a new one. You'll have to give your keys and tokens again, and add your devices."
fi
if [[ ! -e $sealed && ! -e $file ]]; then
  key=$(head -c 32 /dev/urandom | base64 -w0)
  for how in "--with-key=auto --tpm2-pcrs=" "--with-key=host" ""; do
    command -v systemd-creds >/dev/null || break
    # shellcheck disable=SC2086
    if (umask 077; printf '%s' "$key" | systemd-creds encrypt --name=aria-key $how - "$sealed" 2>/dev/null) && [[ $(opens) == 32 ]]; then break; fi
    rm -f -- "$sealed"
  done
  [[ -e $sealed ]] || (umask 077; printf '%s\n' "$key" >"$file")
  unset key
fi
if [[ -e $sealed ]]; then load="LoadCredentialEncrypted=aria-key:$sealed"; else load="LoadCredential=aria-key:$file"; fi

# ── what a service doesn't have by itself ─────────────────────────────────────────────────────────────────────────
if [[ ! -e /etc/$name/aria.env ]]; then
  if [[ $user == "$name" ]]; then
    path=$home/.local/bin:/usr/local/bin:/usr/bin:/bin
    for more in /usr/local/go/bin /usr/share/dotnet /usr/local/share/dotnet /snap/bin; do [[ -d $more ]] && path=$path:$more; done
  else
    # As in your own terminal.
    path=$(runuser -l "$user" -c 'printf "%s" "$PATH"' 2>/dev/null </dev/null | tail -n1) || true
    [[ $path == /* && $path != *$'\n'* ]] || path=$home/.local/bin:/usr/local/bin:/usr/bin:/bin
  fi
  cat >"/etc/$name/aria.env" <<ENV
# What $product and its tasks find their programs by. A service doesn't read your shell's files: add the folders your projects need,
# such as that of another Node. Then: sudo $name restart
PATH="$path"

# A proxy, if this server needs one.
#HTTPS_PROXY="http://proxy.example:3128"
ENV
  # systemd reads it as root. A proxy can have a password in its address.
  chmod 0600 "/etc/$name/aria.env"
fi

# Ubuntu 24.04 lets only programs it knows make a sandbox. This one is ARIA's, and it holds for what ARIA starts.
if [[ $(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || echo 0) == 1 ]] && command -v apparmor_parser >/dev/null; then
  cat >"$profile" <<PROFILE
abi <abi/4.0>,
include <tunables/global>
profile $name-service "/opt/$name/*/bin/node" flags=(unconfined) { userns, }
PROFILE
  apparmor_parser --replace "$profile" || stop "This system didn't take the line that lets ARIA's tasks have a sandbox ($profile)."
fi

# ── the service ───────────────────────────────────────────────────────────────────────────────────────────────────
hardening="NoNewPrivileges=yes
ProtectSystem=full
PrivateTmp=yes
ProtectControlGroups=yes
ProtectKernelModules=yes
RestrictRealtime=yes
LockPersonality=yes
SystemCallArchitectures=native"
# Its own user has no business in anybody's home.
[[ $user == "$name" ]] && hardening="$hardening
ProtectHome=yes"
fill() {
  local text
  text=$(<"$here/$1")
  text=${text//@NAME@/$name}
  text=${text//@PRODUCT@/$product}
  text=${text//@USER@/$user}
  text=${text//@GROUP@/$group}
  text=${text//@KEY@/$load}
  text=${text//@HARDENING@/$hardening}
  printf '%s\n' "$text"
}
service=$(fill aria.service) updater=$(fill aria-update.sh) update=$(fill aria-update.service) asked=$(fill aria-update.path)

systemctl stop "$name.service" 2>/dev/null || true
if [[ $here != "$target" ]]; then
  rm -rf -- "$target"
  mv -T -- "$target.new" "$target"
fi
# Its Node may do on Ubuntu what other programs may not (above), so it isn't for everyone here.
chown "root:$group" "$target/bin/node"
chmod 0750 "$target/bin/node"
previous=$(readlink "/opt/$name/current" 2>/dev/null || true)
ln -sfn -- "$version" "/opt/$name/current.new"
mv -T -- "/opt/$name/current.new" "/opt/$name/current"
# The one before stays, to go back to.
if [[ -n $previous && $previous != "$version" ]]; then
  for old in "/opt/$name"/*/; do
    old=$(basename "$old")
    [[ $old == "$version" || $old == current || $old == bin || $old == "$previous" ]] || rm -rf -- "/opt/${name:?}/$old"
  done
fi
# What puts a newer version here when ARIA asks for one (aria-update.sh). Outside the versions: while it's putting this one in, the one from
# before sees that through, and takes this one's place itself once this version runs.
printf '%s\n' "$updater" >"$target/bin/aria-update"
chmod 0755 "$target/bin/aria-update"
if [[ ! -e /opt/$name/underway ]]; then
  install -d -m 0755 "/opt/$name/bin"
  cp -- "$target/bin/aria-update" "/opt/$name/bin/aria-update.new"
  mv -- "/opt/$name/bin/aria-update.new" "/opt/$name/bin/aria-update"
fi
printf '%s\n' "$service" >"$unit"
printf '%s\n' "$update" >"/etc/systemd/system/$name-update.service"
printf '%s\n' "$asked" >"/etc/systemd/system/$name-update.path"
chmod 0644 "$unit" "/etc/systemd/system/$name-update.service" "/etc/systemd/system/$name-update.path"
ln -sfn -- "/opt/$name/current/bin/aria" "$link"
# Fedora's SELinux goes by labels, which a copy doesn't have.
if command -v restorecon >/dev/null; then restorecon -RF "/opt/$name" "/etc/$name" "$unit" "/etc/systemd/system/$name-update."* "$link" 2>/dev/null || true; fi
systemctl daemon-reload
systemctl enable "$name.service" "$name-update.path" 2>/dev/null
systemctl start "$name-update.path"

say "Starting it…"
if ! systemctl restart "$name.service"; then
  journalctl --unit "$name" --lines 20 --no-pager --no-hostname >&2 || true
  stop "$product is installed, but didn't start. What it said is above."
fi
say
"$link" status || true
[[ -z $previous ]] || exit 0
say "
Next, on this server:
  sudo $name sign-in        GitHub and Copilot
  sudo $name devices on     where your phone and laptop reach it (port $port)
  sudo $name devices add    adds one
ARIA's app opens it too, on a laptop or on this machine: Add an ARIA…, with the link that \"devices add\" gives."
