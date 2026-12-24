# The part of run.sh that runs in the container or the virtual machine, as its root. The argument says
# whether the kernel there lets the sensor load eBPF programs.
set -euo pipefail

fail() {
    echo "FAILED: $*" >&2
    journalctl --unit procpolis-sensor --output cat --no-pager | tail -20 >&2
    exit 1
}

# What only root may see, and what systemd hides from a service: /tmp.
mkdir /tmp/secret
chmod 700 /tmp/secret
touch /tmp/secret/hidden-file
install -d -o 1000 /tmp/out

install -D -m 0755 /files/procpolis-sensor /usr/local/libexec/procpolis/procpolis-sensor
install -D -m 0644 /files/procpolis-sensor.service /run/systemd/system/procpolis-sensor.service
mkdir /run/systemd/system/procpolis-sensor.service.d
printf '[Service]\nEnvironment="PROCPOLIS_USER=1000" "PROCPOLIS_FILES=--root /etc --root /tmp --syscalls --accesses"\n' \
    > /run/systemd/system/procpolis-sensor.service.d/settings.conf
systemd-sysusers /files/procpolis-sensor.conf
systemctl daemon-reload
systemctl start procpolis-sensor
sleep 1 # it ends at once if something is wrong
systemctl is-active --quiet procpolis-sensor || fail "the service doesn't run"

pid=$(systemctl show procpolis-sensor --property MainPID --value)
[[ $(stat -c %U "/proc/$pid") == procpolis-sensor ]] || fail "it runs as another user"
# CAP_SYS_PTRACE and CAP_DAC_READ_SEARCH, and no longer those it only needed at the start.
for set in CapEff CapPrm CapAmb; do
    grep -qx "$set:"$'\t0000000000080004' "/proc/$pid/status" || fail "it has other rights"
done
# The audit log can't be read in either: the container has a network of its own, and vng boots
# systemd with audit=off. tests/bpf/audit_test.cpp reads it in a VM of its own.
case $1 in
    with-ebpf) expected=("the kernel reports every program that starts" "the kernel counts every system call"
        "SELinux denials can't be seen") ;;
    without-ebpf) expected=("programs that end at once can't be seen" "system calls can't be counted"
        "SELinux denials can't be seen") ;;
esac
for line in "${expected[@]}"; do
    journalctl --unit procpolis-sensor --output cat --no-pager | grep -qF "$line" || fail "it doesn't say: $line"
done

# Something for the journal (ADR 0031): a warning, and in the VM a crash. Not in the container: the
# kernel hands a core dump to the handler of the host, whose journal it would land in.
logger --tag procpolis-check --priority user.warning "a warning for the test"
if [[ $1 == with-ebpf && -S /run/systemd/coredump ]]; then
    bash -c 'kill -SEGV $$' || true
    sleep 1 # systemd-coredump writes to the journal after the program is gone
fi

# A device that comes and goes: a file as a disk. Not in the container, where udev doesn't run.
if [[ $1 == with-ebpf ]]; then
    truncate --size 8M /tmp/disk
    (sleep 4 && losetup /dev/loop7 /tmp/disk && sleep 2 && losetup --detach /dev/loop7) &
fi

# Meanwhile, programs start that are much too short to be found by looking.
(sleep 2 && for _ in $(seq 20); do /usr/bin/false || true; done) &
# One of them gets a signal, and one reads a file.
(sleep 3 && cat /etc/passwd > /dev/null && { sleep 60 & kill $!; }) &
# 8 seconds: in the VM, the first round of systemd's units (a call for each unit) takes some seconds.
XDG_RUNTIME_DIR=/tmp/out setpriv --reuid 1000 --regid 1000 --clear-groups timeout --signal INT 8 /files/procpolis-server --port 0 \
    --sensor /run/procpolis/sensor.sock --record /tmp/out/city.ppr > /dev/null || true
/files/procpolis-inspect --canonical /tmp/out/city.ppr > /tmp/out/city.txt || fail "no recording"

city() { grep -E "$1" /tmp/out/city.txt; }
city '^[0-9]+ .* "hidden-file"( |$)' > /dev/null || fail "a file that only root may see is missing"
city '^process .* pid=1 .* exe="/usr/lib/systemd/systemd"' > /dev/null ||
    fail "the program of PID 1 is missing"
# The network of the system, not an empty one of its own (ADR 0024). Only the container has a cable.
city '^fact "interfaces" "lo" "kind" "loopback"' > /dev/null || fail "it can't ask the kernel about the network"
if [[ $1 == without-ebpf ]]; then
    city '^fact "interfaces" "[^"]+" "state" ' | grep -qv '^fact "interfaces" "lo" ' ||
        fail "it sees no network but its own"
fi
# Sockets, and who holds them: systemd listens on Unix sockets, and the sensor may look into it (ADR 0025).
city '^socket .* kind=2 state=10 ' > /dev/null || fail "no listening Unix socket was seen"
city '^channels [0-9]+ sockets=[0-9]' > /dev/null || fail "nobody seems to hold a socket"
# systemd's units over the system bus (ADR 0030), where one runs: the sensor sees its own unit.
if [[ -S /run/dbus/system_bus_socket ]]; then
    city '^fact "units" "procpolis-sensor.service" "state" "active"' > /dev/null || {
        city '^fact "units" "[^"]+" "state" ' | head -20 >&2 || true
        journalctl -u procpolis-sensor --no-pager | tail -20 >&2 || true
        fail "it can't ask systemd about its units"
    }
    city '^fact "bus names" "org.freedesktop.systemd1" "process" 1\.0+ ' > /dev/null ||
        fail "it can't ask the bus who owns systemd's name"
fi
# The journal, with the right to read files that only root and its group may read.
city '^fact "journal" "[^"]+" "last message" "a warning for the test"' > /dev/null || {
    journalctl -u procpolis-sensor --no-pager | tail -5 >&2 || true
    fail "it can't read the journal"
}
if [[ $1 == with-ebpf && -S /run/systemd/coredump ]]; then
    city '^fact "crashes" "/usr/bin/bash" "signal" "SIGSEGV"' > /dev/null || fail "it didn't see the crash"
fi
# udev's announcement made it look at once: it looks every 10 seconds, and the disk was there for 2.
if [[ $1 == with-ebpf ]]; then
    city '^fact "hotplug" "block devices/loop7" "vanished at" ' > /dev/null || {
        city '^fact "(hotplug|block devices)"' >&2 || true
        fail "it didn't notice a disk that came and went"
    }
fi
# adjtimex() only asks, and the unit allows it (ProtectClock=no): the sensor knows the clock's state.
city '^fact "clock" "system clock" "synchronized" ' > /dev/null || fail "it can't ask about the clock"
started=$(/files/procpolis-inspect /tmp/out/city.ppr | sed -nE 's/^processes +([0-9]+) programs started.*/\1/p')
case $1 in
    with-ebpf)
        ((${started:-0} >= 20)) || fail "only ${started:-no} programs were seen to start"
        city '^fact "system calls" "data" "read" ' > /dev/null || fail "no system calls were counted"
        for kind in signals accesses; do
            /files/procpolis-inspect /tmp/out/city.ppr | grep -qE "^$kind +[1-9]" || fail "no $kind were seen"
        done
        city '^fact "audit" "" "watched" 0' > /dev/null || fail "it doesn't say that it can't read the audit log"
        # The sensor holds its own programs (BPF_PROG_TYPE_TRACING, 26), and sees that in its fdinfo.
        city '^held [0-9]+ inputs=[0-9,]* bpf=([0-9]+:[0-9]+,)*[0-9]+:26' > /dev/null ||
            fail "nobody seems to hold an eBPF program"
        ;;
    without-ebpf) [[ -z $started ]] || fail "programs were seen to start, and nobody can have seen that" ;;
esac
systemctl is-active --quiet procpolis-sensor || fail "it didn't outlive the server"
echo "The sensor works as a service, $1: $(city '^process ' | wc -l) processes, $(city '^[0-9]+ ' | wc -l) files," \
    "$(city '^fact "units" "[^"]+" "state" ' | wc -l) units."

# The server as a service of a user's own systemd (ADR 0042), with the sensor of the system. Only in the
# container, which has the same kernel: in the VM, most of the disk is read-only, and nobody can log in.
[[ $1 == without-ebpf ]] || exit 0
useradd --uid 1000 --create-home visitor
# The image has no pam_systemd, which would say this.
mkdir -p /run/systemd/system/user@.service.d
printf '[Service]\nEnvironment=XDG_RUNTIME_DIR=/run/user/%%i\n' > /run/systemd/system/user@.service.d/test.conf
systemctl daemon-reload
systemctl start user@1000.service
run_dir=/run/user/1000
as_visitor() { XDG_RUNTIME_DIR=$run_dir setpriv --reuid 1000 --regid 1000 --clear-groups --reset-env env XDG_RUNTIME_DIR=$run_dir "$@"; }
fail_server() {
    echo "FAILED: $*" >&2
    journalctl _SYSTEMD_USER_UNIT=procpolis-server.service --output cat --no-pager | tail -20 >&2
    exit 1
}
as_visitor mkdir -p $run_dir/procpolis-app/web $run_dir/systemd/user
as_visitor cp /files/procpolis-server $run_dir/procpolis-app/
as_visitor cp /files/procpolis-server.service $run_dir/systemd/user/
echo '<!doctype html><title>the page</title>' > /tmp/out/index.html
as_visitor cp /tmp/out/index.html $run_dir/procpolis-app/web/
as_visitor systemctl --user daemon-reload
as_visitor systemctl --user start procpolis-server
sleep 1.5
as_visitor systemctl --user is-active --quiet procpolis-server || fail_server "the server doesn't run as a service"
pid=$(as_visitor systemctl --user show procpolis-server --property MainPID --value)
grep -qx $'Seccomp:\t2' "/proc/$pid/status" || fail_server "no filter for system calls"
grep -qx $'CapEff:\t0000000000000000' "/proc/$pid/status" || fail_server "the server has rights"
[[ $(stat -c '%a %u' $run_dir/procpolis/token) == "600 1000" ]] || fail_server "others can read the token"
curl --silent --max-time 5 http://127.0.0.1:7407/ | grep -q 'the page' || fail_server "it doesn't serve the page"
# 101: the WebSocket is open, after the checks of Host and Origin.
curl --silent --max-time 2 --output /dev/null --write-out '%{http_code}' --http1.1 http://127.0.0.1:7407/ws \
    --header 'Connection: Upgrade' --header 'Upgrade: websocket' --header 'Origin: http://127.0.0.1:7407' \
    --header 'Sec-WebSocket-Version: 13' --header 'Sec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==' > /tmp/out/code || true
[[ $(< /tmp/out/code) == 101 ]] || fail_server "no WebSocket: $(< /tmp/out/code)"
journalctl --output cat --no-pager | grep -qF "$(< $run_dir/procpolis/token)" && fail_server "the token is in the journal"
as_visitor systemctl --user stop procpolis-server
[[ ! -e $run_dir/procpolis/token ]] || fail_server "the token is still there after the end"
[[ $(as_visitor systemctl --user show procpolis-server --property Result --value) == success ]] || fail_server "it didn't end tidily"
echo "The server works as a service of a user."
