# Runs once in the demo VM, as root: programs from Fedora, a project to build, and a few services.
set -euo pipefail

# Now and then, the list of Fedora's mirrors doesn't answer.
dnf_again() {
    for _ in 1 2 3 4 5; do
        ! dnf -y --quiet "$@" || return 0
        sleep 5
    done
    return 1
}

dnf_again install gcc make zlib-ng-compat-devel git-core nginx podman firewalld htop tmux ripgrep dnf5-plugins cpio
cd "$(mktemp -d)"
# Not from the updates: their mirrors for source packages often don't answer.
dnf_again download --source --disablerepo='updates*' --enablerepo=fedora-source git
rpm2cpio git-*.src.rpm | cpio --quiet -idm './git-*.tar.xz'
install -d -o flaneur -g flaneur /home/flaneur/{Documents,Pictures,Projects}
tar -C /home/flaneur/Projects -xf git-*.tar.xz
mv /home/flaneur/Projects/git-* /home/flaneur/Projects/git
for day in monday tuesday wednesday thursday friday; do
    seq 400 | sed "s/^/$day, line /" > "/home/flaneur/Documents/$day.md"
done
chown -R flaneur: /home/flaneur

# The program that will crash.
install -d /usr/local/libexec/demo
cat > crash.c <<'C'
#include <unistd.h>
int main(void) { sleep(3); volatile int *nowhere = 0; return *nowhere; }
C
gcc -o /usr/local/libexec/demo/night-train crash.c
printf '[Unit]\nDescription=A service that crashes\n[Service]\nExecStart=/usr/local/libexec/demo/night-train\n' \
    > /etc/systemd/system/night-train.service

# A container, from Fedora's packages instead of an image.
dnf_again --use-host-config --installroot=/srv/bakery install busybox

# A web server, which only this machine can reach: 80 is not open in the firewall.
seq 20000 > /usr/share/nginx/html/numbers.txt
systemctl enable --quiet nginx firewalld
systemctl disable --quiet dnf5-automatic.timer dnf-makecache.timer 2> /dev/null || true
dnf --quiet clean all
touch /etc/cloud/cloud-init.disabled # its work is done
rm -rf "$PWD"
