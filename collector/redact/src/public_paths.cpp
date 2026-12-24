#include <procpolis/redact/public_paths.hpp>

#include <algorithm>
#include <array>
#include <string>
#include <string_view>

namespace procpolis::redact {

namespace {

// "*" stands for one private name. "**" at the end makes everything below public.
constexpr auto kPublic = std::to_array<std::string_view>({
    // From the packages of the distribution. The folders for what somebody added are exceptions,
    // because they are named one by one.
    "/usr/**",
    "/usr/etc",
    "/usr/local/bin",
    "/usr/local/etc",
    "/usr/local/games",
    "/usr/local/include",
    "/usr/local/lib",
    "/usr/local/lib64",
    "/usr/local/libexec",
    "/usr/local/sbin",
    "/usr/local/share",
    "/usr/local/src",
    "/usr/src/kernels",
    "/bin",
    "/sbin",
    "/lib",
    "/lib64",
    "/boot/efi",
    "/boot/grub2",
    "/boot/loader",
    "/dev/dri",
    "/dev/fuse",
    "/dev/input",
    "/dev/kvm",
    "/dev/mapper",
    "/dev/null",
    "/dev/pts",
    "/dev/shm",
    "/dev/snd",
    "/dev/tty",
    "/dev/zram0",
    "/etc/NetworkManager",
    "/etc/cron.d",
    "/etc/crontab",
    "/etc/dbus-1",
    "/etc/fstab",
    "/etc/group",
    "/etc/hosts",
    "/etc/passwd",
    "/etc/ssh",
    "/etc/sudoers.d",
    "/etc/systemd/system",
    "/etc/systemd/user",
    "/home/*/.bash_history",
    "/home/*/.bashrc",
    "/home/*/.cache",
    "/home/*/.config",
    "/home/*/.local/bin",
    "/home/*/.local/share/containers/storage",
    "/home/*/.local/share/flatpak",
    "/home/*/.local/state",
    "/home/*/.ssh",
    "/home/*/.var/app",
    "/home/*/Desktop",
    "/home/*/Documents",
    "/home/*/Downloads",
    "/home/*/Music",
    "/home/*/Pictures",
    "/home/*/Public",
    "/home/*/Templates",
    "/home/*/Videos",
    "/media",
    "/mnt",
    "/opt",
    "/ostree/deploy",
    "/proc",
    "/root",
    "/run/dbus/system_bus_socket",
    "/run/lock",
    "/run/log/journal",
    "/run/media",
    "/run/systemd/journal/dev-log",
    "/run/systemd/journal/socket",
    "/run/systemd/journal/stdout",
    "/run/systemd/notify",
    "/run/systemd/private",
    "/run/systemd/resolve",
    "/run/systemd/sessions",
    "/run/systemd/system",
    "/run/systemd/units",
    "/run/systemd/userdb",
    "/run/udev/data",
    "/run/user/0",
    "/run/user/1000/bus",
    "/run/user/1000/pipewire-0",
    "/run/user/1000/pulse/native",
    "/run/user/1000/systemd",
    "/run/user/1000/wayland-0",
    "/srv",
    "/sys/fs/cgroup",
    "/sysroot/ostree",
    "/tmp/.ICE-unix",
    "/tmp/.X11-unix",
    "/var/cache",
    "/var/home/*/.cache",
    "/var/home/*/.config",
    "/var/home/*/.local/share",
    "/var/home/*/Documents",
    "/var/home/*/Downloads",
    "/var/lib/containers/storage",
    "/var/lib/flatpak",
    "/var/lib/systemd",
    "/var/log/audit",
    "/var/log/journal",
    "/var/spool/at",
    "/var/spool/cron",
    "/var/tmp",
    "/var/usrlocal",
});

const PublicFolder& everything() {
    static const PublicFolder folder{.known = {}, .any = nullptr, .all = true};
    return folder;
}

PublicFolder build() {
    PublicFolder root;
    for (std::string_view path : kPublic) {
        PublicFolder* at = &root;
        while (!path.empty()) {
            path.remove_prefix(1); // the slash
            const auto name = path.substr(0, path.find('/'));
            path.remove_prefix(name.size());
            if (name == "**") {
                at->all = true;
            } else if (name == "*") {
                if (!at->any) {
                    at->any = std::make_unique<PublicFolder>();
                }
                at = at->any.get();
            } else {
                at = &at->known[std::string{name}];
            }
        }
    }
    return root;
}

} // namespace

const PublicFolder& public_paths() {
    static const PublicFolder root = build();
    return root;
}

Step step(const PublicFolder* from, std::string_view name) {
    if (from == nullptr) {
        return {};
    }
    if (const auto known = from->known.find(name); known != from->known.end()) {
        return {.folder = &known->second, .is_public = true};
    }
    if (from->all) {
        return {.folder = &everything(), .is_public = true};
    }
    return {.folder = from->any.get(), .is_public = false};
}

} // namespace procpolis::redact
