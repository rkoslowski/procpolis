#include <procpolis/sources/hotplug.hpp>

#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <chrono>
#include <format>
#include <string>
#include <string_view>
#include <vector>

using namespace procpolis;

namespace {

using Lines = std::vector<std::string>;

proto::Facts usb(const Lines& devices) {
    sources::FactList facts;
    for (const auto& device : devices) {
        facts.text(device, "model", "Model of " + device);
        facts.text(device, "kind", "keyboard");
    }
    return {.name = "usb devices", .read_ns = 0, .entries = std::move(facts).take()};
}

Lines lines(sources::HotplugLog& log, double now) {
    Lines result;
    for (const auto& fact : log.facts(now).take()) {
        result.push_back(fact.item + '|' + fact.key + '|' +
                         (fact.text.empty() ? std::format("{}", fact.number) : fact.text));
    }
    return result;
}

} // namespace

TEST_CASE("Devices that come and go are noticed, and forgotten after a while") {
    sources::HotplugLog log{std::chrono::seconds{60}};
    log.observe(usb({"1-1"}), 100);
    CHECK(lines(log, 100).empty()); // what is there at the start is no news
    log.observe(usb({"1-1", "1-2"}), 110);
    CHECK(lines(log, 110) == Lines{"usb devices/1-2|appeared at|110"});
    log.observe(usb({"1-1", "1-2"}), 115);
    CHECK(lines(log, 115) == Lines{"usb devices/1-2|appeared at|110"});

    // Its name is remembered, because nobody can ask it any more.
    log.observe(usb({"1-1"}), 120);
    CHECK(lines(log, 120) == Lines{"usb devices/1-2|vanished at|120",
                                   "usb devices/1-2|name|Model of 1-2",
                                   "usb devices/1-2|kind|keyboard"});
    // Back again: only the last thing that happened counts.
    log.observe(usb({"1-1", "1-2"}), 130);
    CHECK(lines(log, 190) == Lines{"usb devices/1-2|appeared at|130"});
    CHECK(lines(log, 191).empty());
}

TEST_CASE("Another group with the same device names is another device") {
    sources::HotplugLog log{std::chrono::seconds{60}};
    log.observe(usb({"1-1"}), 100);
    auto others = usb({});
    others.name = "block devices";
    log.observe(others, 100);
    CHECK(lines(log, 100).empty());
}

TEST_CASE("A flood of devices keeps only the latest") {
    sources::HotplugLog log{std::chrono::seconds{1000}};
    log.observe(usb({}), 0);
    Lines devices;
    for (int i = 1; i <= 150; ++i) {
        devices.push_back(std::format("1-{}", i));
        log.observe(usb(devices), i);
    }
    const auto left = lines(log, 150);
    CHECK(left.size() == 100);
    CHECK(std::ranges::contains(left, "usb devices/1-150|appeared at|150"));
    CHECK_FALSE(std::ranges::contains(left, "usb devices/1-50|appeared at|50"));
}
