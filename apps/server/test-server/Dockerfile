# A server for the try (run.sh): a distribution that starts with systemd, and the programs install.sh asks for.
ARG IMAGE
FROM ${IMAGE}
RUN if command -v apt-get >/dev/null; then \
      apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
        systemd systemd-sysv dbus iproute2 procps util-linux bsdutils ca-certificates git gh bubblewrap slirp4netns iptables curl openssl >/dev/null; \
    else \
      dnf install -y -q systemd dbus-broker iproute procps-ng util-linux /usr/bin/script git gh bubblewrap slirp4netns iptables-nft curl openssl >/dev/null; \
    fi
RUN systemctl mask systemd-networkd-wait-online.service systemd-resolved.service systemd-logind.service getty.target console-getty.service
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
