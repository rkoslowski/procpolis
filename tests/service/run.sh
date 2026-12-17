#!/usr/bin/env bash
# Runs the sensor as the service that `just sensor-up` installs, under systemd in a rootless container.
# There it gets its real user, rights and protections, without sudo. Other tests can't see whether
# they fit together: the sensor may work, and the unit be valid, and yet the one forbids what the other
# needs.
set -euo pipefail
cd "$(dirname "$0")/../.."
image=${PROCPOLIS_IMAGE:-localhost/procpolis-dev:latest}

# Copies: the container's users can't enter our home directory.
files=$(mktemp -d)
chmod 755 "$files"
cp build/release/collector/{sensor/procpolis-sensor,server/procpolis-server} \
    build/release/tools/procpolis-inspect deploy/systemd/procpolis-sensor.service \
    deploy/sysusers.d/procpolis-sensor.conf tests/service/inside.sh "$files"

# SYS_ADMIN is for systemd: it makes the mounts that the unit asks for. All of these are rights over
# the container only.
container=$(podman run --detach --rm --systemd=always --security-opt label=disable \
    --cap-add SYS_PTRACE,DAC_READ_SEARCH,SYS_CHROOT,SYS_ADMIN,MKNOD \
    --volume "$files:/files:ro" "$image" /sbin/init)
trap 'podman stop --time 2 "$container" > /dev/null; rm -r "$files"' EXIT

for _ in $(seq 100); do
    state=$(podman exec "$container" systemctl is-system-running 2> /dev/null || true)
    [[ $state == running || $state == degraded ]] && break
    sleep 0.2
done
podman exec "$container" bash /files/inside.sh
