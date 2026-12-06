#!/bin/sh
set -eu
resolver="${DEVFLOW_DNS_RESOLVER:-$(awk '$1 == "nameserver" { print $2; exit }' /etc/resolv.conf)}"
case "$resolver" in
  ''|*[!0-9a-fA-F:.]*) echo 'A valid DNS resolver address is required' >&2; exit 1 ;;
esac
case "$resolver" in *:*) resolver="[$resolver]" ;; esac
printf 'resolver %s valid=5s ipv6=off;\n' "$resolver" > /tmp/devflow-resolver.conf
