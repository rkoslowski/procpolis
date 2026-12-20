#include <procpolis/sources/facts.hpp>

#include "fake_system.hpp"

#include <catch2/catch_test_macros.hpp>

#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <filesystem>
#include <format>
#include <fstream>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

using namespace procpolis;
using namespace std::string_view_literals;

namespace {

class FakeSystem : public test::FakeSystem {
public:
    /// The facts of one group as "item|key|value" lines, which are easy to compare.
    [[nodiscard]] std::vector<std::string> read(std::string_view group) const {
        std::vector<std::string> lines;
        for (const auto readers :
             {sources::vital_facts(), sources::group_facts(), sources::slow_facts()}) {
            for (const auto& reader : readers) {
                if (reader.group != group) {
                    continue;
                }
                for (const auto& fact : sources::read_facts(root(), reader).entries) {
                    lines.push_back(
                        fact.item + '|' + fact.key + '|' +
                        (fact.text.empty() ? std::format("{}", fact.number) : fact.text));
                }
            }
        }
        return lines;
    }
};

using Lines = std::vector<std::string>;

} // namespace

TEST_CASE("SystemRoot never leaves its directory") {
    const FakeSystem system;
    system.write("etc/inside", " yes \n");
    system.link("absolute", "/etc/inside");
    system.link("upwards", "../../../../../../../../etc/inside");
    system.link("chain", "absolute");
    const auto root = system.root();
    CHECK(root.read_word("absolute") == "yes");
    CHECK(root.read_word("upwards") == "yes");
    CHECK(root.read_word("../../etc/inside") == "yes");
    CHECK(root.final_name("chain") == "inside");
    CHECK(root.final_name("missing").empty());
    CHECK(root.read_word("missing").empty());
    CHECK_FALSE(root.read("etc").has_value()); // a directory
    CHECK(root.list("missing").empty());

    system.write("numbers/hwmon10", "");
    system.write("numbers/hwmon9", "");
    CHECK(root.list("numbers") == Lines{"hwmon9", "hwmon10"});
}

TEST_CASE("No reader needs any file to exist") {
    const FakeSystem system;
    for (const auto readers : {sources::vital_facts(), sources::slow_facts()}) {
        for (const auto& reader : readers) {
            CAPTURE(reader.group);
            const auto facts = sources::read_facts(system.root(), reader);
            CHECK(facts.name == reader.group);
            // The clock comes from the kernel (adjtimex), not from a file.
            CHECK((facts.entries.empty() || reader.group == "security" || reader.group == "clock"));
        }
    }
}

TEST_CASE("Sensors get a name, a unit and a limit") {
    const FakeSystem system;
    const std::string hwmon = "sys/class/hwmon/";
    system.write(hwmon + "hwmon0/name", "nvme\n");
    system.write(hwmon + "hwmon0/temp1_input", "41850\n");
    system.write(hwmon + "hwmon0/temp1_label", "Composite\n");
    system.write(hwmon + "hwmon0/temp1_crit", "86850\n");
    system.write(hwmon + "hwmon0/temp1_max", "1\n");
    system.write(hwmon + "hwmon0/temp2_input", "no number\n");
    system.write(hwmon + "hwmon2/name", "spd5118\n");
    system.write(hwmon + "hwmon2/temp1_input", "-5000\n");
    system.write(hwmon + "hwmon10/name", "spd5118\n");
    system.write(hwmon + "hwmon10/fan1_input", "1984\n");
    CHECK(system.read("sensors") ==
          Lines{"nvme Composite|temperature|41.85", "nvme Composite|critical|86.85",
                "spd5118 temp1|temperature|-5", "spd5118 #2 fan1|speed|1984"});
}

TEST_CASE("Input devices are named, and udev says what they are") {
    const FakeSystem system;
    system.write("sys/class/input/event3/device/name", "A keyboard\n");
    system.write("sys/class/input/event3/dev", "13:67\n");
    system.write("run/udev/data/c13:67", "E:ID_INPUT=1\nE:ID_INPUT_KEY=1\nE:ID_INPUT_KEYBOARD=1\n");
    system.write("sys/class/input/event4/device/name", "A mouse\n");
    system.write("sys/class/input/event4/dev", "13:68\n");
    system.write("run/udev/data/c13:68", "E:ID_INPUT_MOUSE=1\n");
    system.write("sys/class/input/event5/device/name", "No udev\n");
    system.write("sys/class/input/event5/dev", "13:69\n");
    system.write("sys/class/input/mouse0/dev", "13:32\n");
    CHECK(system.read("input devices") == Lines{"event3|name|A keyboard", "event3|kind|keyboard",
                                                "event4|name|A mouse", "event4|kind|mouse",
                                                "event5|name|No udev"});
    CHECK(sources::parse_input_kind("E:ID_INPUT_KEY=1\nE:ID_INPUT_KEYBOARD=0\n") == "buttons");
    CHECK(sources::parse_input_kind("").empty());
}

TEST_CASE("sudo's files are followed where they include others") {
    const FakeSystem system;
    system.write("etc/sudoers",
                 "root ALL=(ALL) ALL\n%wheel ALL=(ALL) ALL\n@includedir /etc/sudoers.d\n"
                 "@include local\n@include /etc/sudoers\n");
    system.write("etc/sudoers.d/admins", "alice ALL=(ALL) NOPASSWD: ALL\n");
    system.write("etc/sudoers.d/old.rpmsave", "mallory ALL=(ALL) ALL\n"); // skipped, as by sudo
    system.write("etc/sudoers.d/backup~", "mallory ALL=(ALL) ALL\n");
    system.write("etc/local", "bob ALL=/usr/bin/systemctl\n");
    CHECK(system.read("sudo") == Lines{"%wheel|may|do everything as root", "%wheel|password|asked",
                                       "alice|may|do everything as root",
                                       "alice|password|not asked", "bob|may|run some commands",
                                       "bob|commands|/usr/bin/systemctl",
                                       "root|may|do everything as root", "root|password|asked"});
}

TEST_CASE("The battery is described without what identifies it") {
    const FakeSystem system;
    system.write(
        "sys/class/power_supply/BAT0/uevent",
        "POWER_SUPPLY_NAME=BAT0\nPOWER_SUPPLY_TYPE=Battery\nPOWER_SUPPLY_STATUS=Not charging\n"
        "POWER_SUPPLY_CAPACITY=79\nPOWER_SUPPLY_ENERGY_NOW=42750000\n"
        "POWER_SUPPLY_SERIAL_NUMBER= 1234\nPOWER_SUPPLY_MANUFACTURER=X\n");
    CHECK(system.read("power") == Lines{"BAT0|type|Battery", "BAT0|status|Not charging",
                                        "BAT0|charge|79", "BAT0|energy|42.75"});
}

TEST_CASE("Protection is reported as it is, without a judgment") {
    const FakeSystem system;
    const auto has = [&](const std::string& line) {
        return std::ranges::contains(system.read("security"), line);
    };
    CHECK(has("SELinux|value|off"));
    CHECK(has("Secure Boot|value|not possible: started without UEFI"));
    const std::string variable =
        "sys/firmware/efi/efivars/SecureBoot-8be4df61-93ca-11d2-aa0d-00e098032b8c";
    system.write(variable, {"\6\0\0\0\1", 5});
    CHECK(has("Secure Boot|value|on"));
    system.write(variable, {"\6\0\0\0\0", 5});
    CHECK(has("Secure Boot|value|off"));
    system.write(variable, "\6");
    CHECK(has("Secure Boot|value|unknown"));
    system.write("sys/fs/selinux/enforce", "0");
    CHECK(has("SELinux|value|permissive"));
    system.write("sys/kernel/security/lockdown", "none [integrity] confidentiality\n");
    CHECK(has("lockdown|value|integrity"));
    system.write("proc/sys/kernel/yama/ptrace_scope", "1\n");
    CHECK(has("kernel.yama.ptrace_scope|value|1"));

    const std::string integrity = "sys/kernel/security/integrity/";
    CHECK_FALSE(has("IMA|value|measures nothing")); // no securityfs: no tower
    system.write(integrity + "ima/runtime_measurements_count", "1\n");
    system.write(integrity + "evm/evm", "0");
    CHECK(has("IMA|value|measures nothing"));
    CHECK(has("EVM|value|off"));
    system.write(integrity + "ima/runtime_measurements_count", "1834\n");
    system.write(integrity + "evm/evm", "6");
    CHECK(has("IMA|value|measures files"));
    CHECK(has("IMA|measured|1834"));
    CHECK(has("EVM|value|on"));

    system.write("sys/kernel/security/lsm", "capability,,yama,bpf");
    CHECK(system.read("security modules") ==
          Lines{"capability|position|1", "yama|position|3", "bpf|position|4"});
}

TEST_CASE("Kernel crashes: reports in pstore, and those systemd-pstore kept") {
    const FakeSystem system;
    CHECK(system.read("kernel crashes").empty());
    // Two parts of one oops, still in the firmware's memory.
    system.write("sys/fs/pstore/dmesg-efi-171000000001001", "Oops#1 Part1\n<4>[ 1.0] BUG\n");
    system.write("sys/fs/pstore/dmesg-efi-171000000001002", "Oops#1 Part2\n<4>[ 0.9] before\n");
    system.write("sys/fs/pstore/console-ramoops-0", "Panic#9 Part1\n"); // not a dmesg record
    // A panic that systemd-pstore moved at an earlier start.
    const std::string kept = "var/lib/systemd/pstore/1690000000/dmesg-efi-169000000001001";
    system.write(kept, "Panic#1 Part1\n");
    std::filesystem::last_write_time(
        system.path(kept), std::chrono::clock_cast<std::chrono::file_clock>(
                               std::chrono::sys_seconds{std::chrono::seconds{1'600'000'000}}));
    const auto lines = system.read("kernel crashes");
    CHECK(std::ranges::contains(lines, "|crashes|2"));
    CHECK(std::ranges::contains(lines, "|last reason|oops")); // the newer one
}

TEST_CASE("Images: which one runs, which one is next, which one is kept") {
    const FakeSystem system;
    const std::string deploy = "sysroot/ostree/deploy/default/deploy/";
    const auto add_image = [&](const std::string& checksum, const std::string& version) {
        system.write(deploy + checksum + ".0/usr/lib/os-release",
                     "NAME=\"City OS\"\nOSTREE_VERSION='" + version + "'\n");
        system.write(deploy + checksum + ".0/usr/lib/modules/6." + version + "/config", "");
        system.write(deploy + checksum + ".0.origin",
                     "[origin]\ncontainer-image-reference=docker://example/" + version + "\n");
        // A time that a reader can check: 2023-11-14 22:13:20 UTC.
        std::filesystem::last_write_time(
            system.path(deploy + checksum + ".0"),
            std::chrono::clock_cast<std::chrono::file_clock>(
                std::chrono::sys_seconds{std::chrono::seconds{1'700'000'000}}));
    };
    const auto add_entry = [&](const std::string& checksum, const std::string& menu) {
        system.link("sysroot/ostree/boot.1/default/" + checksum + "/0",
                    "../../../deploy/default/deploy/" + checksum + ".0");
        system.write("boot/loader/entries/" + menu + ".conf",
                     "title " + menu + "\nversion " + menu + "\nlinux /vmlinuz\noptions quiet " +
                         "ostree=/ostree/boot.1/default/" + checksum + "/0 rw\n");
    };
    system.link("ostree", "sysroot/ostree");
    add_image("aaaaaaaaaaaaaaaa", "1");
    add_image("bbbbbbbbbbbbbbbb", "2");
    add_entry("aaaaaaaaaaaaaaaa", "10");
    add_entry("bbbbbbbbbbbbbbbb", "9");
    const auto boot = [&](const std::string& checksum) {
        system.write("proc/cmdline", "rw ostree=/ostree/boot.1/default/" + checksum + "/0\n");
    };
    const auto states = [&] {
        Lines lines = system.read("images");
        std::erase_if(lines, [](const std::string& line) { return !line.contains("|state|"); });
        return lines;
    };

    boot("aaaaaaaaaaaaaaaa");
    CHECK(system.read("images") ==
          Lines{"aaaaaaaaaa.0|state|running", "aaaaaaaaaa.0|system|City OS",
                "aaaaaaaaaa.0|version|1", "aaaaaaaaaa.0|kernel|6.1",
                "aaaaaaaaaa.0|image|docker://example/1", "aaaaaaaaaa.0|arrived|1.7e+09",
                "bbbbbbbbbb.0|state|kept", "bbbbbbbbbb.0|system|City OS", "bbbbbbbbbb.0|version|2",
                "bbbbbbbbbb.0|kernel|6.2", "bbbbbbbbbb.0|image|docker://example/2",
                "bbbbbbbbbb.0|arrived|1.7e+09"});
    // Layered and removed packages, as rpm-ostree writes them.
    system.write(deploy + "aaaaaaaaaaaaaaaa.0.origin",
                 "[origin]\ncontainer-image-reference=x\n\n[packages]\nrequested=vim;htop;;\n\n"
                 "[overrides]\nremove=firefox;\n");
    const auto packages = system.read("images");
    CHECK(std::ranges::contains(packages, "aaaaaaaaaa.0|added packages|vim, htop"));
    CHECK(std::ranges::contains(packages, "aaaaaaaaaa.0|removed packages|firefox"));
    // After a rollback, the menu starts another image than the one that runs.
    boot("bbbbbbbbbbbbbbbb");
    CHECK(states() == Lines{"aaaaaaaaaa.0|state|starts next", "bbbbbbbbbb.0|state|running"});
    // After an update, a new image waits for the shutdown and has no entry yet.
    add_image("cccccccccccccccc", "3");
    system.write("run/ostree/staged-deployment", "x");
    CHECK(states() == Lines{"aaaaaaaaaa.0|state|kept", "bbbbbbbbbb.0|state|running",
                            "cccccccccc.0|state|starts next"});
}

TEST_CASE("follow_facts reads at once, again later, and stops without waiting") {
    const FakeSystem system;
    const auto root = system.root();
    std::atomic<int> batches = 0;
    const auto run = [&](std::chrono::milliseconds interval) {
        return std::jthread{[&, interval](const std::stop_token& stop) {
            sources::follow_facts(
                root, sources::vital_facts().first(1), interval,
                [&](const model::Batch& batch) {
                    batches += static_cast<int>(batch.facts.size());
                    batches.notify_all();
                },
                stop);
        }};
    };
    {
        const auto thread = run(std::chrono::milliseconds{1});
        for (int seen = batches; seen < 3; seen = batches) {
            batches.wait(seen);
        }
    }
    batches = 0;
    const auto start = std::chrono::steady_clock::now();
    {
        const auto thread = run(std::chrono::hours{1});
        batches.wait(0);
    } // asks it to stop and waits for it
    CHECK(batches == 1);
    CHECK(std::chrono::steady_clock::now() - start < std::chrono::seconds{10});
}

TEST_CASE("read_users knows those of the image and those that systemd makes up") {
    const FakeSystem system;
    system.write("etc/passwd", "root:x:0:0:Super User:/root:/bin/bash\n"
                               "# a comment\n"
                               "+::::::\n"
                               "broken\n"
                               "broken2:x:abc:1::/:\n"
                               "anna:x:1000:1000:Her Real Name:/home/anna:/bin/zsh\n");
    system.write("usr/lib/passwd", "root:x:99:99::/elsewhere:/bin/false\n"
                                   "daemon:x:2:2:daemon:/sbin:/usr/sbin/nologin\n");
    system.write("run/systemd/dynamic-uid/61234", "made-up\n");
    system.write("run/systemd/dynamic-uid/direct:made-up", "");
    CHECK(system.read("users") == Lines{"root|id|0", "root|group|0", "root|home|/root",
                                        "root|shell|/bin/bash", "anna|id|1000", "anna|group|1000",
                                        "anna|home|/home/anna", "anna|shell|/bin/zsh",
                                        "daemon|id|2", "daemon|group|2", "daemon|home|/sbin",
                                        "daemon|shell|/usr/sbin/nologin", "made-up|id|61234",
                                        "made-up|shell|none: exists only while its service runs"});
}

TEST_CASE("read_groups says who belongs to them") {
    const FakeSystem system;
    system.write("etc/group", "wheel:x:10:anna,ben\nanna:x:1000:\nbroken:x\n");
    system.write("usr/lib/group", "kvm:x:36:qemu\nwheel:x:10:\n");
    CHECK(system.read("groups") == Lines{"wheel|id|10", "wheel|members|anna,ben", "anna|id|1000",
                                         "kvm|id|36", "kvm|members|qemu"});
}

TEST_CASE("read_control_groups walks the tree and says what each group uses") {
    const FakeSystem system;
    const std::string tree = "sys/fs/cgroup/";
    system.write(tree + "cpu.stat",
                 "usage_usec 9000000\nuser_usec 1\n"); // the root has little more
    system.write(tree + "system.slice/cpu.stat", "usage_usec 2500000\n");
    system.write(tree + "system.slice/cpu.max", "max 100000\n");
    system.write(tree + "system.slice/memory.current", "4096\n");
    system.write(tree + "system.slice/memory.max", "max\n");
    const auto service = tree + "system.slice/a\\x2db.service/";
    system.write(service + "cpu.max", "50000 100000\n");
    system.write(service + "memory.max", "8192\n");
    system.write(service + "pids.current", "3\n");
    system.write(service + "pids.max", "10\n");
    system.write(service + "cgroup.events", "populated 1\nfrozen 1\n");
    system.write(tree + "cpuset.cpus.effective", "0-3\n");
    system.write(tree + "system.slice/cpuset.cpus.effective", "0-3\n"); // all: nothing to say
    system.write(service + "cpuset.cpus.effective", "1\n");
    // A disk, and an encrypted one on top of it. Nothing may count twice.
    system.write("sys/dev/block/259:0/device/model", "x");
    system.write("sys/dev/block/253:0/size", "1");
    system.write(service + "io.stat", "259:0 rbytes=100 wbytes=20 rios=1 wios=1 dbytes=0 dios=0\n"
                                      "253:0 rbytes=100 wbytes=20 rios=1 wios=1 dbytes=0 dios=0\n");
    system.write(service + "memory.pressure", "some avg10=1.50 avg60=0.00 avg300=0.00 total=1\n"
                                              "full avg10=9.00 avg60=0.00 avg300=0.00 total=1\n");
    CHECK(system.read("control groups") ==
          Lines{"/|processor time|9", "/system.slice|processor time|2.5",
                "/system.slice|memory|4096", "/system.slice/a\\x2db.service|processor limit|0.5",
                "/system.slice/a\\x2db.service|memory limit|8192",
                "/system.slice/a\\x2db.service|read|100",
                "/system.slice/a\\x2db.service|written|20",
                "/system.slice/a\\x2db.service|threads|3",
                "/system.slice/a\\x2db.service|thread limit|10",
                "/system.slice/a\\x2db.service|frozen|yes",
                "/system.slice/a\\x2db.service|may use processors|1",
                "/system.slice/a\\x2db.service|waiting for memory|1.5"});
}

TEST_CASE("read_control_groups ends, however many groups somebody makes") {
    const FakeSystem system;
    for (int i = 0; i < 2100; ++i) {
        system.write(std::format("sys/fs/cgroup/{}/pids.current", i), "1\n");
    }
    CHECK(system.read("control groups").size() == 1999); // and the root, which has no number here
}

TEST_CASE("parse_lock reads lines of /proc/locks and rejects others") {
    const auto lock = sources::parse_lock("3: -> POSIX  ADVISORY  WRITE 4711 00:24:104560 0 EOF");
    REQUIRE(lock.has_value());
    if (lock) {
        CHECK(lock->kind == "POSIX");
        CHECK(lock->waits);
        CHECK(lock->writes);
        CHECK(lock->pid == 4711);
        CHECK(lock->device == "00:24");
        CHECK(lock->inode == 104560);
    }
    const auto nobodys = sources::parse_lock("1: OFDLCK ADVISORY  READ -1 00:06:1036 0 EOF");
    CHECK((nobodys && !nobodys->pid && !nobodys->writes && !nobodys->waits));
    for (const std::string_view line :
         {"", "1:", "1: POSIX ADVISORY WRITE x 00:24:1 0 EOF", "1: POSIX ADVISORY WRITE 1 00:24",
          "1: POSIX ADVISORY WRITE 1 00:24:x 0", "1: POSIX ADVISORY UNLCK 1 00:24:1 0 EOF",
          "1: ->"}) {
        CHECK_FALSE(sources::parse_lock(line).has_value());
    }
}

TEST_CASE("read_file_locks finds the file behind a lock among those that its owner has open") {
    const FakeSystem system;
    system.write("data/a b.db", "x");
    const auto file = system.path("data/a b.db");
    struct stat info{};
    REQUIRE(::stat(file.c_str(), &info) == 0);
    system.link("proc/7/fd/3", file.string());
    system.link("proc/7/fd/4", "socket:[1]"); // leads nowhere
    const auto line = [&](std::string_view start, std::uint64_t inode) {
        return std::format("{} 00:24:{} 0 EOF\n", start, inode);
    };
    system.write("proc/locks", line("1: POSIX ADVISORY WRITE 7", info.st_ino) +
                                   line("2: POSIX ADVISORY WRITE 7", info.st_ino) + // another part
                                   line("2: -> POSIX ADVISORY WRITE 8", 5) +
                                   line("3: FLOCK ADVISORY READ 77", 5) +
                                   line("4: OFDLCK ADVISORY READ -1", 6));
    const auto path = file.string();
    CHECK(system.read("file locks") ==
          Lines{path + "|kind|POSIX", path + "|locked for writing by|7",
                "inode 5 on 00:24|kind|FLOCK", "inode 5 on 00:24|locked for reading by|77",
                "inode 5 on 00:24|waiting|8", "inode 6 on 00:24|kind|OFDLCK"});
}

TEST_CASE("cron and at say how many jobs they have, and never what a job runs") {
    const FakeSystem system;
    CHECK(system.read("scheduled jobs").empty()); // neither cron nor at: nothing to say
    system.write("etc/crontab", "SHELL=/bin/sh\n0 4 * * * root /usr/bin/secret --token=x\n");
    system.write("etc/cron.d/backup", "# nightly\n30 2 * * * root /usr/bin/backup\n");
    system.write("etc/cron.daily/logrotate", "#!/bin/sh\n");
    system.write("var/spool/cron/anna", "* * * * * private\n");
    system.write("var/spool/at/a0001", "job\n");
    system.write("var/spool/at/.SEQ", "1\n");
    CHECK(system.read("scheduled jobs") ==
          Lines{"/etc/crontab|jobs|1", "/etc/cron.d/backup|jobs|1", "/etc/cron.daily|jobs|1",
                "/var/spool/cron|users with a crontab|anna", "/var/spool/at|jobs|1"});
}

TEST_CASE("Containers are found through conmon, and only their owner's files are read") {
    const FakeSystem system;
    const auto me = std::to_string(::getuid());
    const auto conmon = [&](const std::string& pid, std::string_view id, std::string_view uid,
                            std::string_view bundle) {
        system.write("proc/" + pid + "/comm", "conmon\n");
        system.write("proc/" + pid + "/status",
                     std::format("Name:\tconmon\nUid:\t{0}\t{0}\t{0}\t{0}\n", uid));
        system.write("proc/" + pid + "/cmdline",
                     std::format("conmon\0-c\0{}\0-n\0web\0-b\0{}\0--exit-command-arg\0--root\0"
                                 "--exit-command-arg\0/store\0"sv,
                                 id, bundle));
    };
    system.write("store/abc/config.json",
                 R"({"annotations": {"io.podman.annotations.privileged": "TRUE"},
                     "mounts": [{"type": "bind", "source": "/srv", "destination": "/srv"}],
                     "linux": {"namespaces": [{"type": "pid"},
                                              {"type": "network", "path": "/run/netns/n1"}]}})");
    system.write("store/overlay-containers/containers.json", "[]");
    // Started with --rm: listed apart.
    system.write("store/overlay-containers/volatile-containers.json",
                 R"([{"id": "abc", "layer": "own", "metadata": "{\"image-name\":\"demo:1\"}"}])");
    system.write("store/overlay-layers/layers.json",
                 R"([{"id": "base", "diff-size": 2048}, {"id": "own", "parent": "base"}])");
    conmon("10", "abc", me, "/store/abc");
    system.write("proc/10/cgroup",
                 "0::/user.slice/user@" + me + ".service/app.slice/web.service/supervisor\n");
    // Where Quadlet's generator writes for this user; for root (as in CI), the system's folder.
    system.write((me == "0" ? std::string{"run/systemd"} : "run/user/" + me + "/systemd") +
                     "/generator/web.service",
                 "[Unit]\nSourcePath=/home/demo/.config/containers/systemd/web.container\n");
    conmon("11", "abc", me, "/store/abc");     // podman exec: the same container once more
    conmon("12", "def", "4242", "/store/abc"); // claims files that aren't its own
    system.link("store/link/config.json", "../abc/config.json");
    conmon("13", "ghi", me, "/store/link"); // a symlink in the last place
    system.write("proc/14/comm", "bash\n");
    system.write("proc/15/comm", "pasta.avx2\n");
    system.write("proc/15/cmdline", "pasta\0-t\08080:80\0--netns\0/run/netns/n1\0"sv);
    CHECK(system.read("containers") ==
          Lines{"abc|name|web",
                "abc|user|" + me,
                "abc|image|demo:1",
                "abc|image layers|1",
                "abc|image size|2048",
                "abc|writes go to|/store/overlay/own/diff",
                "abc|kind|container",
                "abc|unit|web.service",
                "abc|declared in|/home/demo/.config/containers/systemd/web.container",
                "abc|privileged|yes",
                "abc|own namespaces|network, pid",
                "abc|network|pasta",
                "abc|ports from the host|tcp 8080:80",
                "abc|rights|0",
                "abc|seccomp|no",
                "abc|SELinux|none",
                "abc|host folders|/srv → /srv\n",
                "def|name|web",
                "def|user|4242",
                "def|kind|container",
                "ghi|name|web",
                "ghi|user|" + me,
                "ghi|kind|container"});
}

TEST_CASE("Flatpak apps are found in their scope, through their own view of the files") {
    const FakeSystem system;
    const auto me = std::to_string(::getuid());
    const auto process = [&](const std::string& pid, std::string_view scope, std::string_view uid) {
        system.write("proc/" + pid + "/cgroup",
                     std::format("0::/user.slice/app.slice/{}/x\n", scope));
        system.write("proc/" + pid + "/status", std::format("Uid:\t{0}\t{0}\t{0}\t{0}\n", uid));
    };
    const std::string notes =
        "[Application]\nname=org.example.Notes\n[Context]\nfilesystems=home;\n";
    process("10", "app-flatpak-org.example.Notes-1.scope", me); // bwrap: the host's files
    process("11", "app-flatpak-org.example.Notes-1.scope", me);
    system.write("proc/11/root/.flatpak-info", notes);
    process("12", "app-flatpak-org.example.Notes-2.scope", me); // a second window
    system.write("proc/12/root/.flatpak-info", notes);
    process("13", "app-flatpak-org.example.Other-3.scope", "4242"); // not its owner's file
    system.write("proc/13/root/.flatpak-info", "[Application]\nname=org.example.Other\n");
    process("14", "app-gnome-editor-4.scope", me);
    system.write("proc/14/root/.flatpak-info", "[Application]\nname=org.example.Fake\n");
    CHECK(system.read("flatpak apps") ==
          Lines{"org.example.Notes|user|" + me, "org.example.Notes|files|home"});
}
