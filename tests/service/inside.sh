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
printf '[Service]\nEnvironment="PROCPOLIS_USER=1000" "PROCPOLIS_FILES=--root /etc --root /tmp --syscalls"\n' \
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
# The VM's root is the system's root; the container's isn't, so the kernel refuses it the audit log too.
case $1 in
    with-ebpf) expected=("the kernel reports every program that starts" "the kernel counts every system call"
        "the kernel copies every audit record") ;;
    without-ebpf) expected=("programs that end at once can't be seen" "system calls can't be counted"
        "SELinux denials can't be seen") ;;
esac
for line in "${expected[@]}"; do
    journalctl --unit procpolis-sensor --output cat --no-pager | grep -qF "$line" || fail "it doesn't say: $line"
done

# Meanwhile, programs start that are much too short to be found by looking, and a program reports
# an SELinux denial the way the message bus does (USER_AVC), which the kernel accepts even without
# a policy or auditd.
(sleep 2 && for _ in $(seq 20); do /usr/bin/false || true; done && python3 -I /files/user-avc.py) &
XDG_RUNTIME_DIR=/tmp/out setpriv --reuid 1000 --regid 1000 --clear-groups timeout --signal INT 4 /files/procpolis-server --port 0 \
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
started=$(/files/procpolis-inspect /tmp/out/city.ppr | sed -nE 's/^processes +([0-9]+) programs started.*/\1/p')
case $1 in
    with-ebpf)
        ((${started:-0} >= 20)) || fail "only ${started:-no} programs were seen to start"
        /files/procpolis-inspect /tmp/out/city.ppr | grep -qE '^denials +[1-9]' || fail "no SELinux denial was seen"
        city '^fact "audit" "USER_AVC" "records" ' > /dev/null || fail "audit records were not counted"
        city '^fact "system calls" "data" "read" ' > /dev/null || fail "no system calls were counted"
        ;;
    without-ebpf) [[ -z $started ]] || fail "programs were seen to start, and nobody can have seen that" ;;
esac
systemctl is-active --quiet procpolis-sensor || fail "it didn't outlive the server"
echo "The sensor works as a service, $1: $(city '^process ' | wc -l) processes, $(city '^[0-9]+ ' | wc -l) files."
