#!/usr/bin/env bash
# What happens in the demo recording, about two minutes. Runs in the demo VM as root.
set -euo pipefail
files=/usr/local/libexec/demo
home=/home/flaneur
as_flaneur() { runuser -u flaneur -- "$@"; }
say() { echo "$SECONDS s: $*"; }

install -D -m 0755 $files/procpolis-sensor /usr/local/libexec/procpolis/procpolis-sensor
install -D -m 0644 $files/procpolis-sensor.service /run/systemd/system/procpolis-sensor.service
mkdir -p /run/systemd/system/procpolis-sensor.service.d
printf '[Service]\nEnvironment="PROCPOLIS_USER=%s" "PROCPOLIS_FILES=--root /usr --root /etc --root %s --syscalls --accesses"\n' \
    "$(id -u flaneur)" $home > /run/systemd/system/procpolis-sensor.service.d/settings.conf
systemd-sysusers $files/procpolis-sensor.conf
systemctl daemon-reload
systemctl start procpolis-sensor
podman run --quiet --detach --name bakery --network none --rootfs /srv/bakery:O /usr/sbin/busybox sleep 1000 > /dev/null
install -d -o flaneur /var/lib/demo /run/demo
as_flaneur env XDG_RUNTIME_DIR=/run/demo $files/procpolis-server --port 0 --sensor /run/procpolis/sensor.sock \
    --record /var/lib/demo/city.ppr > /dev/null &
server=$!
say "recording"
sleep 15

say "everyday work: notes, a search, visitors of the web server"
(for _ in $(seq 60); do curl --silent --output /dev/null http://127.0.0.1/numbers.txt; sleep 2; done) &
for n in $(seq 8); do
    as_flaneur bash -c "seq $((n * 300)) > $home/Documents/idea-$n.md"
    sleep 1
done
as_flaneur rg --count strbuf $home/Projects/git > /dev/null
as_flaneur rm $home/Documents/idea-{2,5,7}.md
sleep 6

say "a build"
as_flaneur make -C $home/Projects/git -j4 NO_CURL=1 NO_EXPAT=1 NO_GETTEXT=1 NO_TCLTK=1 NO_PERL=1 NO_PYTHON=1 NO_OPENSSL=1 NO_RUST=1 \
    > /dev/null 2>&1 || say "the build failed"
say "built"
sleep 8

say "a service crashes"
systemctl start night-train
sleep 18

say "the end"
systemctl stop procpolis-sensor # the server ends with it, and closes the recording
wait $server || true
$files/procpolis-inspect /var/lib/demo/city.ppr
# What the project calls its files is public, and nicer to read than numbers.
{ printf '%s\n' bakery night-train; find $home/Projects/git -printf '%f\n'; } | sort -u > /var/lib/demo/keep.txt
