#!/usr/bin/env bash
# The virtual machine that public recordings come from (ADR 0009): nothing in it belongs to anybody. Runs on the host, needs QEMU
# and /dev/kvm, no sudo.
#
#   prepare IMAGE   from the qcow2 image of Fedora Cloud: install programs and put the scene in place. Needs the internet
#   record          play the scene and record it, without any network but our own ssh. Writes build/demo-vm/demo.ppr, redacted
#   ssh [COMMAND]   look into the machine while it runs
set -euo pipefail
cd "$(dirname "$0")/../.."
here=tools/demo
vm=$PWD/build/demo-vm
port=${PROCPOLIS_DEMO_PORT:-2207}
mkdir -p "$vm"

in_vm() {
    ssh -i "$vm/key" -p "$port" -o IdentitiesOnly=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
        -o LogLevel=ERROR -o ConnectTimeout=3 -o ServerAliveInterval=10 flaneur@127.0.0.1 "$@"
}

# start DISK NETWORK-OPTIONS [MORE...]. The processor has a made-up name, because a recording says what it is called.
start() {
    [[ ! -e $vm/pid ]] || ! kill -0 "$(cat "$vm/pid")" 2> /dev/null || { echo "The machine runs already" >&2; exit 1; }
    qemu-system-x86_64 -name procpolis-demo -machine q35,accel=kvm -cpu "EPYC-Rome,model-id=Virtual processor" -smp 4 -m 4G \
        -drive "file=$1,if=virtio,format=qcow2"  "${@:3}" \
        -netdev "user,id=net,hostfwd=tcp:127.0.0.1:$port-:22$2" -device virtio-net-pci,netdev=net \
        -device virtio-rng-pci -display none -serial "file:$vm/console.log" -pidfile "$vm/pid" -daemonize
    trap 'kill "$(cat "$vm/pid")" 2> /dev/null || true' EXIT # if something fails before stop
    for _ in $(seq 90); do
        ! in_vm true 2> /dev/null || return 0
        sleep 1
    done
    echo "No ssh after 90 seconds, see $vm/console.log" >&2
    exit 1
}

stop() {
    local pid
    pid=$(cat "$vm/pid")
    in_vm sudo systemctl poweroff || true
    for _ in $(seq 60); do
        kill -0 "$pid" 2> /dev/null || return 0
        sleep 0.5
    done
    kill "$pid"
}

prepare() {
    local image
    image=$(realpath "$1")
    rm -rf "$vm/seed" "$vm/key" "$vm/key.pub"
    mkdir "$vm/seed"
    ssh-keygen -q -t ed25519 -N '' -C demo -f "$vm/key"
    printf 'instance-id: procpolis-demo\nlocal-hostname: spree\n' > "$vm/seed/meta-data"
    sed "s|@KEY@|$(cat "$vm/key.pub")|" "$here/user-data.yaml" > "$vm/seed/user-data"
    xorriso -as mkisofs -quiet -V cidata -J -r -o "$vm/seed.iso" "$vm/seed"
    # Under another name until it is complete.
    qemu-img create -q -f qcow2 -b "$image" -F qcow2 "$vm/new.qcow2" 20G
    start "$vm/new.qcow2" "" -drive "file=$vm/seed.iso,if=virtio,format=raw,readonly=on"
    in_vm cloud-init status --wait > /dev/null || true
    in_vm 'cat > install.sh && sudo bash install.sh && rm install.sh' < "$here/install.sh"
    stop
    mv "$vm/new.qcow2" "$vm/prepared.qcow2"
}

record() {
    [[ -e $vm/prepared.qcow2 ]] || { echo "First: $0 prepare IMAGE" >&2; exit 1; }
    # Each recording begins with the same disk.
    qemu-img create -q -f qcow2 -b "$vm/prepared.qcow2" -F qcow2 "$vm/record.qcow2"
    start "$vm/record.qcow2" ",restrict=on"
    in_vm 'rm -rf /tmp/files && mkdir /tmp/files'
    tar -C build/release -cf - collector/sensor/procpolis-sensor collector/server/procpolis-server tools/procpolis-inspect |
        in_vm 'tar -C /tmp/files --transform "s|.*/||" -xf -'
    tar -cf - deploy/systemd/procpolis-sensor.service deploy/sysusers.d/procpolis-sensor.conf "$here/scene.sh" |
        in_vm 'tar -C /tmp/files --transform "s|.*/||" -xf -'
    # As a service, so that no connection of ours is in the picture.
    in_vm 'sudo install -D -m 0755 -t /usr/local/libexec/demo /tmp/files/* && rm -r /tmp/files &&
        sudo systemd-run --quiet --unit demo-scene /usr/local/libexec/demo/scene.sh'
    sleep "100"
    in_vm 'while [[ $(systemctl is-active demo-scene) == activ* ]]; do sleep 1; done; sudo journalctl --unit demo-scene --output cat --no-pager'
    rm -f "$vm"/demo*.ppr
    in_vm 'sudo cat /var/lib/demo/city.ppr' > "$vm/demo-raw.ppr"
    in_vm 'cat /var/lib/demo/keep.txt' > "$vm/keep.txt"
    stop
    # The second safeguard: the leak check also looks for the names of this computer and its user.
    local keep=()
    while IFS= read -r name; do keep+=(--keep "$name"); done < "$vm/keep.txt"
    build/release/tools/procpolis-redact "${keep[@]}" --deny spree --deny flaneur "$vm/demo-raw.ppr" "$vm/demo.ppr"
    gzip -9 --keep --force "$vm/demo.ppr"
    ls -l "$vm"/demo*
}

case ${1:-} in
    prepare) prepare "${2:?the image of Fedora Cloud}" ;;
    record) record ;;
    ssh) in_vm "${@:2}" ;;
    *)
        sed -n '2,8p' "$0"
        exit 2
        ;;
esac
