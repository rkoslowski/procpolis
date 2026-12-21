#include "kernel_facts.hpp"

#include "text.hpp"

#include <fcntl.h>
#include <sys/stat.h>

#include <algorithm>
#include <array>
#include <cstddef>
#include <format>
#include <optional>
#include <ranges>
#include <string>
#include <string_view>

namespace procpolis::sources {

namespace {

/// A setting below /proc/sys, under the name that sysctl(8) uses.
void add_sysctl(const SystemRoot& root, FactList& facts, std::string_view name) {
    std::string path{name};
    std::ranges::replace(path, '.', '/');
    const auto content = root.read("proc/sys/" + path);
    if (!content) {
        if (content.error() == std::errc::permission_denied) {
            facts.text(name, "value", "readable only by root");
        }
        return; // this kernel doesn't have it
    }
    if (const auto number = parse_real(root.read_word("proc/sys/" + path))) {
        facts.number(name, "value", *number);
    }
}

/// IMA and EVM, from securityfs. Their files belong to root (0440), but the kernel checks nothing
/// beyond the file mode, so CAP_DAC_READ_SEARCH reads them. IMA's rules (`policy`) would need
/// CAP_SYS_ADMIN, so whether it also refuses changed files (appraisal) stays unknown.
void read_integrity(const SystemRoot& root, FactList& facts) {
    const std::string base = "sys/kernel/security/integrity/";
    // One fact per file: its number, "readable only by root", or nothing if this kernel lacks it.
    const auto read_number = [&](std::string_view name, const std::string& path, auto&& describe) {
        const auto content = root.read(base + path);
        if (!content) {
            if (content.error() == std::errc::permission_denied) {
                facts.text(name, "value", "readable only by root");
            }
        } else if (const auto number = parse_real(trim(*content))) {
            describe(*number);
        }
    };
    read_number("IMA", "ima/runtime_measurements_count", [&](double count) {
        // The first entry is always the boot itself ("boot_aggregate").
        facts.text("IMA", "value", count > 1 ? "measures files" : "measures nothing");
        facts.number("IMA", "measured", count);
    });
    read_number("EVM", "evm/evm", [&](double bits) {
        facts.text("EVM", "value", bits > 0 ? "on" : "off"); // 0: no key loaded, not set up
    });
}

/// Whether the firmware checks the boot loader. The variable has four bytes of attributes, then the
/// value. Its name ends with the GUID of the UEFI specification, which is the same everywhere.
std::string_view secure_boot(const SystemRoot& root) {
    constexpr std::size_t kValueAt = 4;
    if (root.list("sys/firmware/efi").empty()) {
        return "not possible: started without UEFI";
    }
    const auto variable =
        root.read("sys/firmware/efi/efivars/SecureBoot-8be4df61-93ca-11d2-aa0d-00e098032b8c");
    if (!variable || variable->size() <= kValueAt) {
        return "unknown";
    }
    return (*variable)[kValueAt] == 1 ? "on" : "off";
}

/// What Thunderbolt and USB4 ports let a new device do: it can reach memory like a PCI device. Of
/// several controllers, the least careful one counts. Empty without any.
std::string thunderbolt(const SystemRoot& root) {
    std::string result;
    for (const auto& domain : root.list("sys/bus/thunderbolt/devices")) {
        if (!domain.starts_with("domain")) {
            continue;
        }
        const auto path = std::format("sys/bus/thunderbolt/devices/{}/", domain);
        const auto level = root.read_word(path + "security");
        const bool shielded = root.read_word(path + "iommu_dma_protection") == "1";
        auto words = level == "none" ? std::string{"any device is let in"}
                     : level == "user" || level == "secure"
                         ? std::string{"new devices need approval"}
                         : "only " + level;
        words += shielded ? ", memory is shielded" : "";
        if (result.empty() || !shielded || level == "none") {
            result = std::move(words);
        }
    }
    return result;
}

} // namespace

void read_kernel(const SystemRoot& root, FactList& facts) {
    facts.text("", "release", root.read_word("proc/sys/kernel/osrelease"));
    facts.text("", "version", root.read_word("proc/sys/kernel/version"));
    facts.text("", "architecture", root.read_word("proc/sys/kernel/arch"));
    facts.text("", "command line", root.read_word("proc/cmdline"));
    if (const auto taint = parse_real(root.read_word("proc/sys/kernel/tainted"))) {
        facts.number("", "taint", *taint);
    }
    facts.text("", "huge pages",
               chosen_word(root.read_word("sys/kernel/mm/transparent_hugepage/enabled")));
}

void read_kernel_config(const SystemRoot& root, FactList& facts) {
    const auto release = root.read_word("proc/sys/kernel/osrelease");
    // Image-based systems keep it next to the modules, others in /boot.
    for (const auto& path : {std::format("usr/lib/modules/{}/config", release),
                             std::format("boot/config-{}", release)}) {
        if (const auto text = root.read(path)) {
            parse_kernel_config(*text, facts);
            return;
        }
    }
}

void read_livepatches(const SystemRoot& root, FactList& facts) {
    for (const auto& patch : root.list("sys/kernel/livepatch")) {
        const auto enabled = root.read_word(std::format("sys/kernel/livepatch/{}/enabled", patch));
        facts.text(patch, "state", enabled == "1" ? "active" : "switched off");
    }
}

void read_security(const SystemRoot& root, FactList& facts) {
    facts.text("Secure Boot", "value", secure_boot(root));
    // A chip that measures the boot and keeps keys; Secure Boot itself doesn't need it.
    if (const auto version = root.read_word("sys/class/tpm/tpm0/tpm_version_major");
        !version.empty()) {
        facts.text("Secure Boot", "security chip (TPM)", "version " + version);
    }
    facts.text("Thunderbolt", "value", thunderbolt(root));
    facts.text("lockdown", "value", chosen_word(root.read_word("sys/kernel/security/lockdown")));
    const auto enforcing = root.read_word("sys/fs/selinux/enforce");
    facts.text("SELinux", "value",
               enforcing == "1"   ? "enforcing"
               : enforcing == "0" ? "permissive"
                                  : "off");
    facts.text("module signatures", "value",
               root.read_word("sys/module/module/parameters/sig_enforce") == "Y" ? "required"
                                                                                 : "not required");
    read_integrity(root, facts);
    for (const std::string_view name : {
             "kernel.yama.ptrace_scope",   "kernel.randomize_va_space",
             "kernel.kptr_restrict",       "kernel.dmesg_restrict",
             "kernel.perf_event_paranoid", "kernel.unprivileged_bpf_disabled",
             "net.core.bpf_jit_harden",    "kernel.kexec_load_disabled",
             "kernel.modules_disabled",    "kernel.sysrq",
             "kernel.io_uring_disabled",   "user.max_user_namespaces",
             "vm.mmap_min_addr",           "vm.unprivileged_userfaultfd",
             "fs.protected_symlinks",      "fs.protected_hardlinks",
             "fs.protected_fifos",         "fs.protected_regular",
             "fs.suid_dumpable",           "dev.tty.ldisc_autoload",
             "dev.tty.legacy_tiocsti",     "net.ipv4.tcp_syncookies",
         }) {
        add_sysctl(root, facts, name);
    }
}

void read_security_modules(const SystemRoot& root, FactList& facts) {
    const auto names = root.read_word("sys/kernel/security/lsm"); // "lockdown,capability,…"
    std::string_view rest{names};
    for (int position = 1; !rest.empty(); ++position) {
        const auto end = std::min(rest.find(','), rest.size());
        if (end > 0) {
            facts.number(rest.substr(0, end), "position", position);
        }
        rest.remove_prefix(std::min(end + 1, rest.size()));
    }
}

void read_vulnerabilities(const SystemRoot& root, FactList& facts) {
    const std::string base = "sys/devices/system/cpu/vulnerabilities";
    for (const auto& name : root.list(base)) {
        facts.text(name, "state", root.read_word(std::format("{}/{}", base, name)));
    }
}

void read_modules(const SystemRoot& root, FactList& facts) {
    parse_modules(root.read("proc/modules").value_or(""), facts);
}

namespace {

/// When a file or folder was last changed, in seconds since the Unix epoch.
std::optional<double> modified(const SystemRoot& root, const std::string& path) {
    auto opened = root.open(path, O_PATH | O_CLOEXEC);
    struct stat info{};
    if (!opened || ::fstat(opened->get(), &info) != 0) {
        return std::nullopt;
    }
    return static_cast<double>(info.st_mtim.tv_sec);
}

/// "a;b;c;" as "a, b, c": how rpm-ostree writes package lists in an origin file.
std::string package_list(std::string_view text) {
    std::string result;
    for (const auto part : std::views::split(text, ';')) {
        if (!part.empty()) {
            result += result.empty() ? "" : ", ";
            result.append(part.begin(), part.end());
        }
    }
    return result;
}

} // namespace

void read_images(const SystemRoot& root, FactList& facts) {
    // "ostree=" on the command line is a chain of symlinks that ends at the image that was started.
    // Boot entries have the same parameter.
    const auto image_of = [&](std::string_view cmdline) {
        const auto path = kernel_parameter(cmdline, "ostree");
        return path.empty() ? std::string{} : root.final_name(std::string{path});
    };
    const auto running = image_of(root.read_word("proc/cmdline"));
    std::vector<std::string> bootable;
    std::string next;
    double highest = -1;
    for (const auto& entry : root.list("boot/loader/entries")) {
        const auto text = root.read("boot/loader/entries/" + entry).value_or("");
        bootable.push_back(image_of(value_of(text, "options", ' ')));
        // The boot menu starts the entry with the highest version.
        const double version = parse_real(value_of(text, "version", ' ')).value_or(0);
        if (version > highest) {
            highest = version;
            next = bootable.back();
        }
    }
    // An image can also wait for the shutdown. Its boot entry is only written then.
    const bool is_one_waiting = root.read("run/ostree/staged-deployment").has_value();

    for (const auto& os : root.list("ostree/deploy")) {
        const auto base = std::format("ostree/deploy/{}/deploy", os);
        for (const auto& image : root.list(base)) {
            const auto path = std::format("{}/{}", base, image);
            const auto release = root.read(path + "/usr/lib/os-release");
            if (!release) {
                continue; // the .origin file next to each image
            }
            // As many digits of the checksum as a person can compare, and the number behind it.
            const auto item =
                image.substr(0, 10) + image.substr(std::min(image.rfind('.'), image.size()));
            const bool starts_next =
                is_one_waiting ? !std::ranges::contains(bootable, image) : image == next;
            facts.text(item, "state",
                       image == running ? "running"
                       : starts_next    ? "starts next"
                                        : "kept");
            facts.text(item, "system", value_of(*release, "NAME"));
            const auto version = value_of(*release, "OSTREE_VERSION");
            facts.text(item, "version", version.empty() ? value_of(*release, "VERSION") : version);
            const auto kernels = root.list(path + "/usr/lib/modules");
            facts.text(item, "kernel", kernels.empty() ? std::string{} : kernels.front());
            const auto origin = root.read(path + ".origin").value_or("");
            facts.text(item, "image", value_of(origin, "container-image-reference"));
            // Packages layered on top of the image, and packages of the image taken out.
            facts.text(item, "added packages", package_list(value_of(origin, "requested")));
            facts.text(item, "removed packages", package_list(value_of(origin, "remove")));
            // ostree makes the folder of an image when it puts the image in place: the update.
            if (const auto arrived = modified(root, path)) {
                facts.number(item, "arrived", *arrived, proto::FactUnit::UnixTime);
            }
        }
    }
}

void read_kernel_crashes(const SystemRoot& root, FactList& facts) {
    // The kernel saves its log there when it crashes, if the firmware or a reserved part of memory
    // keeps it. systemd-pstore moves the reports to /var/lib at the next start.
    double crashes = 0;
    double last = 0;
    std::string reason;
    const auto look = [&](const std::string& folder) {
        for (const auto& name : root.list(folder)) {
            const auto path = std::format("{}/{}", folder, name);
            if (!name.starts_with("dmesg-")) {
                continue;
            }
            auto found = pstore_reason(root.read(path).value_or(""));
            if (found.empty()) {
                continue;
            }
            ++crashes;
            if (const auto time = modified(root, path); time && *time >= last) {
                last = *time;
                reason = std::move(found);
            }
        }
    };
    look("sys/fs/pstore");
    const std::string kept = "var/lib/systemd/pstore";
    look(kept);
    for (const auto& folder : root.folders(kept)) {
        look(std::format("{}/{}", kept, folder));
    }
    if (crashes == 0) {
        return;
    }
    facts.number("", "crashes", crashes);
    facts.text("", "last reason", reason);
    if (last > 0) {
        facts.number("", "last at", last, proto::FactUnit::UnixTime);
    }
}

void read_boot_entries(const SystemRoot& root, FactList& facts) {
    for (const auto& entry : root.list("boot/loader/entries")) {
        constexpr std::string_view kSuffix = ".conf";
        if (!entry.ends_with(kSuffix)) {
            continue;
        }
        const auto text = root.read("boot/loader/entries/" + entry).value_or("");
        const auto item = std::string_view{entry}.substr(0, entry.size() - kSuffix.size());
        facts.text(item, "title", value_of(text, "title", ' '));
        facts.text(item, "version", value_of(text, "version", ' '));
        facts.text(item, "kernel", value_of(text, "linux", ' '));
    }
}

} // namespace procpolis::sources
