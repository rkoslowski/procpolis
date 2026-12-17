#!/usr/bin/env bash
# Runs the tests that need a kernel in which they may load eBPF programs, in a virtual machine with the
# kernel of this machine. It starts in seconds, because it has no disk and no system of its own: it sees
# the files of the toolchain image. Root in there has no power out here, so no sudo is needed.
#
# `--here` runs them without a virtual machine, where that is one already (CI).
set -euo pipefail
cd "$(dirname "$0")/../.."
tests=build/${PRESET:-dev}/tests/procpolis_bpf_tests
if [[ ${1:-} == --here ]]; then
    exec "$tests"
fi
image=${PROCPOLIS_IMAGE:-localhost/procpolis-dev:latest}
kernel=$(uname -r)

# Once as it is, and once with what Secure Boot turns on: then the kernel doesn't trust root either.
for lockdown in none integrity; do
    echo "== kernel $kernel, lockdown=$lockdown"
    # The 9p file system instead of virtiofs, whose server doesn't run in a container. The terminal
    # is for vng, which wants one.
    podman run --rm --tty --security-opt label=disable --device /dev/kvm \
        --volume /usr/lib/modules:/usr/lib/modules:ro --volume "$PWD:$PWD:ro" --workdir "$PWD" "$image" \
        vng --force-9p --run "/usr/lib/modules/$kernel/vmlinuz" --user root --cpus 4 --memory 2G \
        --append "lockdown=$lockdown" -- "$tests --durations yes"
done
