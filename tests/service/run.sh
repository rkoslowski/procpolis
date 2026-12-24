#!/usr/bin/env bash
# Runs sensor and server as the services that `just sensor-up` and `just server-up` install, under systemd. There they get their real
# user, rights and protections, without sudo. Other tests can't see whether they fit together: the sensor
# may work, and the unit be valid, and yet the one forbids what the other needs.
#
#   vm          in a virtual machine with this machine's kernel, where everything is as on a real system
#   container   in a rootless container, where nobody can load eBPF: the sensor must do without
#   (nothing)   both
set -euo pipefail
cd "$(dirname "$0")/../.."
image=${PROCPOLIS_IMAGE:-localhost/procpolis-dev:latest}

# Copies: the service's user can't enter our home directory.
files=$(mktemp -d)
container=
trap '[[ -z $container ]] || podman stop --time 2 "$container" > /dev/null; rm -r "$files"' EXIT
chmod 755 "$files"
cp build/release/collector/{sensor/procpolis-sensor,server/procpolis-server} \
    build/release/tools/procpolis-inspect deploy/systemd/procpolis-{sensor,server}.service \
    deploy/sysusers.d/procpolis-sensor.conf tests/service/inside.sh "$files"

in_vm() {
    local kernel
    kernel=$(uname -r)
    # See tests/bpf/run.sh for the options. vng covers this file with one of its own, and then nobody
    # can add a user.
    podman run --rm --tty --security-opt label=disable --device /dev/kvm \
        --volume /usr/lib/modules:/usr/lib/modules:ro --volume "$files:/files:ro" "$image" \
        vng --systemd --force-9p --run "/usr/lib/modules/$kernel/vmlinuz" --user root --cpus 4 --memory 2G \
        -- 'umount /etc/shadow; bash /files/inside.sh with-ebpf'
}

in_container() {
    # SYS_ADMIN is for systemd: it makes the mounts that the unit asks for. All of these are rights
    # over the container only.
    container=$(podman run --detach --rm --systemd=always --security-opt label=disable \
        --cap-add SYS_PTRACE,DAC_READ_SEARCH,SYS_CHROOT,SYS_ADMIN,MKNOD,BPF,PERFMON \
        --volume "$files:/files:ro" "$image" /sbin/init)
    for _ in $(seq 100); do
        state=$(podman exec "$container" systemctl is-system-running 2> /dev/null || true)
        [[ $state == running || $state == degraded ]] && break
        sleep 0.2
    done
    podman exec "$container" bash /files/inside.sh without-ebpf
}

case ${1:-both} in
    vm) in_vm ;;
    container) in_container ;;
    both)
        in_container
        in_vm
        ;;
esac
