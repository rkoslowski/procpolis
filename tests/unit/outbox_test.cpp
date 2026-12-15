#include <procpolis/server/outbox.hpp>

#include <boost/asio/co_spawn.hpp>
#include <boost/asio/detached.hpp>
#include <boost/asio/io_context.hpp>

#include <catch2/catch_test_macros.hpp>

#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>

namespace asio = boost::asio;
namespace proto = procpolis::proto;
namespace server = procpolis::server;

namespace {

proto::Bytes message(char tag, std::size_t size = 10) {
    proto::Bytes bytes;
    bytes.assign(size, static_cast<std::uint8_t>(tag));
    return bytes;
}

server::SharedBytes shared(char tag, std::size_t size = 10) {
    return std::make_shared<const proto::Bytes>(message(tag, size));
}

struct Fixture {
    asio::io_context ioc;
    int requests = 0;
    std::shared_ptr<server::Outbox> outbox = std::make_shared<server::Outbox>(
        ioc.get_executor(), 25, [this](const std::shared_ptr<server::Outbox>&) { ++requests; });
    std::string sent;

    /// Lets the writer run until it waits for more.
    void drain() {
        ioc.restart();
        ioc.poll();
    }
    void start_writer() {
        asio::co_spawn(
            ioc,
            [](Fixture& self) -> asio::awaitable<void> { // NOLINT(*-reference-coroutine-parameters)
                while (const auto bytes = co_await self.outbox->next()) {
                    self.sent += static_cast<char>(bytes->front());
                }
                self.sent += '.';
            }(*this),
            asio::detached);
        drain();
    }
};

} // namespace

TEST_CASE("Outbox asks for a keyframe first and ignores live frames until it arrives") {
    Fixture f;
    f.start_writer();
    CHECK(f.requests == 1);
    f.outbox->push_live(shared('x'));
    f.outbox->push_keyframe({message('K'), message('k')});
    f.outbox->push_live(shared('1'));
    f.drain();
    CHECK(f.sent == "Kk1");
    f.outbox->close();
    f.drain();
    CHECK(f.sent == "Kk1.");
    CHECK(f.requests == 1);
}

TEST_CASE("Outbox replaces the queue of a slow client with a fresh keyframe") {
    Fixture f;
    f.outbox->push_keyframe({message('K'), message('k')});
    f.outbox->push_live(shared('1'));
    f.outbox->push_live(shared('2'));
    f.outbox->push_live(shared('3')); // 30 bytes: over the limit of 25
    f.outbox->push_live(shared('4'));
    f.start_writer();
    CHECK(f.sent == "Kk"); // the keyframe is finished, the live frames are dropped
    CHECK(f.requests == 1);

    f.outbox->push_keyframe({message('N')});
    f.outbox->push_live(shared('5'));
    f.drain();
    CHECK(f.sent == "KkN5");
    CHECK(f.requests == 1);
}

TEST_CASE("Outbox counts only what is still queued") {
    Fixture f;
    f.outbox->push_keyframe({message('K')});
    f.start_writer();
    for (int i = 0; i < 10; ++i) {
        f.outbox->push_live(shared('l', 20));
        f.drain();
    }
    CHECK(f.sent == "Kllllllllll");
}

TEST_CASE("Outbox finishes only after everything has been sent") {
    Fixture f;
    f.outbox->push_keyframe({message('K')});
    f.outbox->push_live(shared('1'));
    f.outbox->finish();
    f.start_writer();
    CHECK(f.sent == "K1.");
    CHECK(f.requests == 0);
}

TEST_CASE("Outbox waits for a missing keyframe before it finishes") {
    Fixture f;
    f.start_writer();
    f.outbox->finish();
    f.drain();
    CHECK(f.sent.empty());
    f.outbox->push_keyframe({message('K'), message('k')});
    f.drain();
    CHECK(f.sent == "Kk.");
}
