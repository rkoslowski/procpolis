#include <procpolis/sources/audit.hpp>

#include "must.hpp"

#include <catch2/catch_test_macros.hpp>

#include <string>
#include <string_view>

namespace proto = procpolis::proto;
using procpolis::sources::audit_type_name;
using procpolis::sources::parse_denial;
using procpolis::test::must;

TEST_CASE("parse_denial reads what the kernel refused") {
    const auto denial = must(parse_denial(
        "audit(1734523523.123:456): avc:  denied  { read write } for  pid=4711 comm=\"cat\" "
        "name=\"shadow\" dev=\"dm-0\" ino=1234 scontext=unconfined_u:unconfined_r:unconfined_t:s0 "
        "tcontext=system_u:object_r:shadow_t:s0 tclass=file permissive=0",
        false));
    CHECK(denial == proto::Denial{.process = 0,
                                  .pid = 4711,
                                  .command = "cat",
                                  .permissions = "read write",
                                  .target_class = "file",
                                  .source = "unconfined_u:unconfined_r:unconfined_t:s0",
                                  .target = "system_u:object_r:shadow_t:s0",
                                  .name = "shadow",
                                  .permissive = false,
                                  .from_program = false});
}

TEST_CASE("parse_denial reads what the message bus refused, for the sender inside the message") {
    const auto denial = must(parse_denial(
        "audit(1.2:3): pid=812 uid=81 auid=4294967295 ses=4294967295 "
        "subj=system_u:system_r:system_dbusd_t:s0 msg='avc:  denied  { send_msg } for "
        "msgtype=method_call interface=org.example member=Do dest=:1.5 spid=900 tpid=901 "
        "scontext=system_u:system_r:a_t:s0 tcontext=system_u:system_r:b_t:s0 tclass=dbus "
        "permissive=1 exe=\"/usr/bin/dbus-broker\" sauid=81 hostname=? addr=? terminal=?'",
        true));
    CHECK(denial.pid == 900); // not 812, the bus
    CHECK(denial.command.empty());
    CHECK(denial.target_class == "dbus");
    CHECK(denial.permissive);
    CHECK(denial.from_program);
}

TEST_CASE("parse_denial decodes names that the kernel wrote as hex, and prefers whole paths") {
    const auto denial = must(parse_denial(
        "avc:  denied  { execute } for  pid=1 comm=6D7920746F6F6C path=2F746D702F782079 name=\"x\" "
        "scontext=a:b:c_t:s0 tcontext=d:e:f_t:s0 tclass=file permissive=0",
        false));
    CHECK(denial.command == "my tool");
    CHECK(denial.name == "/tmp/x y");
    // "?" and odd lengths are no hex.
    CHECK(must(parse_denial("avc: denied { x } for comm=? name=abc scontext=a tcontext=b tclass=c",
                            false))
              .name == "abc");
}

TEST_CASE("parse_denial reads what AppArmor refused") {
    const auto file = must(parse_denial(
        "audit(1.2:203): apparmor=\"DENIED\" operation=\"open\" class=\"file\" profile=\"who\" "
        "name=\"/etc/passwd\" pid=2107 comm=\"who\" requested_mask=\"r\" denied_mask=\"r\" fsuid=0",
        false));
    CHECK(file == proto::Denial{.process = 0,
                                .pid = 2107,
                                .command = "who",
                                .permissions = "open",
                                .target_class = "file",
                                .source = "who",
                                .target = "/etc/passwd",
                                .name = "/etc/passwd",
                                .permissive = false,
                                .from_program = false});
    const auto right = must(parse_denial("apparmor=\"ALLOWED\" operation=\"capable\" class=\"cap\" "
                                         "profile=\"virt\" pid=1 comm=\"virt\" capability=38  "
                                         "capname=\"perfmon\"",
                                         false));
    CHECK(right.target == "perfmon");
    CHECK(right.permissive); // a profile that only complains
    // Older kernels don't name the class, and paths with a space are written as hex.
    const auto old = must(parse_denial(
        "apparmor=\"DENIED\" operation=\"open\" profile=\"p\" name=2F746D702F782079", false));
    CHECK(old.target == "/tmp/x y");
    CHECK(old.target_class == "file");
    CHECK_FALSE(
        parse_denial("apparmor=\"STATUS\" operation=\"profile_load\" profile=\"p\"", false));
    CHECK_FALSE(
        parse_denial("apparmor=\"AUDIT\" operation=\"userns_create\" profile=\"p\"", false));
    CHECK_FALSE(parse_denial("apparmor=\"DENIED\" operation=\"open\"", false));
    CHECK_FALSE(parse_denial("apparmor=", false));
    // Neither can hide behind a name that sounds like the other.
    CHECK(must(parse_denial("avc:  denied  { read } for comm=\"apparmor=\"x\" scontext=a:b:c "
                            "tcontext=d tclass=file",
                            false))
              .source == "a:b:c");
    CHECK(must(parse_denial("apparmor=\"DENIED\" operation=\"open\" profile=\"p\" name=\"avc:\"",
                            false))
              .target == "avc:");
}

TEST_CASE("parse_denial ignores what is no denial") {
    CHECK_FALSE(parse_denial("", false));
    CHECK_FALSE(parse_denial("avc:  granted  { setenforce } for pid=1 scontext=a tcontext=b "
                             "tclass=security",
                             false));
    CHECK_FALSE(parse_denial("type=SYSCALL arch=c000003e syscall=257 success=no", false));
    CHECK_FALSE(parse_denial("avc: denied { read } for pid=1 tcontext=b tclass=file", false));
    CHECK_FALSE(parse_denial("avc: denied } read { for scontext=a tcontext=b tclass=file", false));
    // Cut off anywhere, it never reads past the end (ASan watches), and it is no denial before the
    // class has at least one letter.
    const std::string whole = "avc: denied { read } for pid=7 comm=\"a\" scontext=s tcontext=t "
                              "tclass=file";
    for (std::size_t length = 0; length < whole.size(); ++length) {
        const bool has_class = length > whole.find("tclass=") + 7;
        CHECK(parse_denial(std::string{whole.substr(0, length)}, false).has_value() == has_class);
    }
    CHECK(parse_denial(whole, false));
}

TEST_CASE("audit_type_name names the usual records and numbers the others") {
    CHECK(audit_type_name(1400) == "AVC");
    CHECK(audit_type_name(1107) == "USER_AVC");
    CHECK(audit_type_name(1300) == "SYSCALL");
    CHECK(audit_type_name(1130) == "SERVICE_START");
    CHECK(audit_type_name(9999) == "9999");
}

TEST_CASE("Opening the audit log either works or is refused, without the right") {
    const auto watch = procpolis::sources::AuditWatch::open();
    if (!watch) {
        CHECK((watch.error() == std::errc::operation_not_permitted ||
               watch.error() == std::errc::connection_refused ||
               watch.error() == std::errc::protocol_not_supported));
    }
}
