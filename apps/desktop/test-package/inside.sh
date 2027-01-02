#!/bin/bash
# In the container, as root (run.sh): what a PC has before ARIA comes, then ARIA's package, then the try as a normal user.
set -euo pipefail
kind=$1 old=$2 new=$3
export PATH=$PATH:/node/bin
quietly() { "$@" > /tmp/quiet.log 2>&1 || { tail -30 /tmp/quiet.log; return 1; }; }

echo "== user namespaces limited by AppArmor: $(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2> /dev/null || echo 'not known here')"
echo "== installing ARIA Preview $old ($(. /etc/os-release && echo "$PRETTY_NAME"))"
if [ "$kind" = deb ]; then
  export DEBIAN_FRONTEND=noninteractive
  quietly apt-get update
  # A desktop has these. The package itself comes after, so what it's missing shows.
  quietly apt-get install -y xvfb xauth dbus gnome-keyring polkitd pkexec || quietly apt-get install -y xvfb xauth dbus gnome-keyring policykit-1
  quietly apt-get install -y "/packages/aria-preview-desktop_${old}_$(dpkg --print-architecture).deb"
elif [ "$kind" = appimage ]; then
  export DEBIAN_FRONTEND=noninteractive
  quietly apt-get update
  quietly apt-get install -y xvfb xauth dbus gnome-keyring ca-certificates fuse3 git bubblewrap slirp4netns iptables iproute2 \
    libgtk-3-0t64 libnss3 libasound2t64 libgbm1 libcups2t64 libnotify4 libsecret-1-0
else
  quietly dnf install -y xorg-x11-server-Xvfb xorg-x11-xauth dbus-daemon gnome-keyring polkit procps-ng
  quietly dnf install -y "/packages/aria-preview-desktop-${old}.$(uname -m).rpm"
fi

useradd --create-home sam
if [ "$kind" = appimage ]; then
  install -o sam -g sam -m 755 "/packages/ARIA-Preview-${old}-$(uname -m | sed s/aarch64/arm64/).AppImage" "/home/sam/ARIA Preview.AppImage"
  unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY
  printf '127.0.0.1 github.com api.github.com release-assets.githubusercontent.com\n' >> /etc/hosts
  chmod 666 /dev/net/tun /dev/fuse
  exec node /try/try.mjs "$kind" "$old" "$new"
fi

program="/opt/ARIA Preview/aria-preview-desktop"
echo "== what's installed"
ldd "$program" "$(find '/opt/ARIA Preview' -name copilot-runtime -type f)" | grep "not found" && { echo "A library is missing."; exit 1; }
open=$(find '/opt/ARIA Preview' /usr/share/polkit-1/actions/dev.aria.* /usr/share/applications/dev.aria.* -perm /022 ! -type l)
[ -z "$open" ] || { echo "Others can change:"; echo "$open"; exit 1; }
for needed in git bwrap slirp4netns iptables ip curl pkexec aria-preview-desktop; do PATH=$PATH:/usr/sbin:/sbin command -v $needed > /dev/null || { echo "$needed is missing."; exit 1; }; done

# The system's bus and its password questions. Nobody can type a password here: at first there's nobody to ask, then a rule says yes.
# (A whole machine has both already.)
if [ ! -S /run/dbus/system_bus_socket ]; then
  mkdir -p /run/dbus
  dbus-daemon --system --fork
  $(find /usr/lib/polkit-1 /usr/libexec -name polkitd -type f | head -n 1) --no-debug > /tmp/polkitd.log 2>&1 &
fi

# GitHub, made up: for ARIA's own checks, and for the program that installs as root.
printf '127.0.0.1 github.com api.github.com release-assets.githubusercontent.com\n' >> /etc/hosts
if [ "$kind" = deb ]; then
  cp /own/ca.crt /usr/local/share/ca-certificates/aria-try.crt
  quietly update-ca-certificates
else
  cp /own/ca.crt /etc/pki/ca-trust/source/anchors/aria-try.crt
  update-ca-trust
fi
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY
# A PC lets everyone open this. In a container it's root's.
chmod 666 /dev/net/tun
exec node /try/try.mjs "$kind" "$old" "$new"
