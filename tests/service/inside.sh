# The part of run.sh that runs in the container, as its root.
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
useradd --uid 1000 tester
install -d -o tester /tmp/out

install -D -m 0755 /files/procpolis-sensor /usr/local/libexec/procpolis/procpolis-sensor
install -D -m 0644 /files/procpolis-sensor.service /run/systemd/system/procpolis-sensor.service
mkdir /run/systemd/system/procpolis-sensor.service.d
printf '[Service]\nEnvironment="PROCPOLIS_USER=1000" "PROCPOLIS_FILES=--root /etc --root /tmp"\n' \
    > /run/systemd/system/procpolis-sensor.service.d/settings.conf
systemd-sysusers /files/procpolis-sensor.conf
systemctl daemon-reload
systemctl start procpolis-sensor
sleep 1 # it ends at once if something is wrong
systemctl is-active --quiet procpolis-sensor || fail "the service doesn't run"

pid=$(systemctl show procpolis-sensor --property MainPID --value)
[[ $(stat -c %U "/proc/$pid") == procpolis-sensor ]] || fail "it runs as another user"
# CAP_SYS_PTRACE and CAP_DAC_READ_SEARCH, and no longer CAP_SYS_CHROOT.
grep -qx $'CapEff:\t0000000000080004' "/proc/$pid/status" || fail "it has other rights"

runuser -u tester -- timeout --signal INT 4 /files/procpolis-server --port 0 \
    --sensor /run/procpolis/sensor.sock --record /tmp/out/city.ppr > /dev/null || true
/files/procpolis-inspect --canonical /tmp/out/city.ppr > /tmp/out/city.txt || fail "no recording"

city() { grep -E "$1" /tmp/out/city.txt; }
city '^[0-9]+ .* "hidden-file"$' > /dev/null || fail "a file that only root may see is missing"
city '^process .* pid=1 .* exe="/usr/lib/systemd/systemd"' > /dev/null ||
    fail "the program of PID 1 is missing"
systemctl is-active --quiet procpolis-sensor || fail "it didn't outlive the server"
echo "The sensor works as a service: $(city '^process ' | wc -l) processes, $(city '^[0-9]+ ' | wc -l) files."
