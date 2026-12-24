#include <procpolis/server/http_policy.hpp>

#include <catch2/catch_test_macros.hpp>

#include <string>
#include <vector>

using namespace procpolis::server;

TEST_CASE("host_allowed accepts only loopback names with our port") {
    CHECK(host_allowed("127.0.0.1:7407", 7407));
    CHECK(host_allowed("localhost:7407", 7407));

    CHECK_FALSE(host_allowed("127.0.0.1:7408", 7407));
    CHECK_FALSE(host_allowed("127.0.0.1", 7407));
    CHECK_FALSE(host_allowed("", 7407));
    CHECK_FALSE(host_allowed(":7407", 7407));
    CHECK_FALSE(host_allowed("127.0.0.1:", 7407));
    // DNS rebinding: a hostile domain that resolves to 127.0.0.1.
    CHECK_FALSE(host_allowed("evil.example:7407", 7407));
    CHECK_FALSE(host_allowed("127.0.0.1.evil.example:7407", 7407));
    CHECK_FALSE(host_allowed("localhost.evil.example:7407", 7407));
    // Odd port spellings.
    CHECK_FALSE(host_allowed("127.0.0.1:+7407", 7407));
    CHECK_FALSE(host_allowed("127.0.0.1:7407 ", 7407));
    CHECK_FALSE(host_allowed("127.0.0.1:07407x", 7407));
    CHECK_FALSE(host_allowed("127.0.0.1:73343", 7807)); // overflows uint16
    // Other loopback spellings are not ours: we bind 127.0.0.1 only.
    CHECK_FALSE(host_allowed("[::1]:7407", 7407));
    CHECK_FALSE(host_allowed("127.1:7407", 7407));
}

TEST_CASE("origin_allowed accepts our own origin and explicit extras") {
    const std::vector<std::string> none;
    const std::vector<std::string> vite{"http://127.0.0.1:5173"};

    CHECK(origin_allowed("http://127.0.0.1:7407", 7407, none));
    CHECK(origin_allowed("http://localhost:7407", 7407, none));
    CHECK(origin_allowed("http://127.0.0.1:5173", 7407, vite));

    CHECK_FALSE(origin_allowed("", 7407, none)); // no Origin header at all
    CHECK_FALSE(origin_allowed("null", 7407, none));
    CHECK_FALSE(origin_allowed("https://127.0.0.1:7407", 7407, none));
    CHECK_FALSE(origin_allowed("http://evil.example", 7407, none));
    CHECK_FALSE(origin_allowed("http://127.0.0.1:5173", 7407, none));
    CHECK_FALSE(origin_allowed("http://127.0.0.1:7407/", 7407, none));
}

TEST_CASE("is_loopback_origin guards --allow-origin") {
    CHECK(is_loopback_origin("http://127.0.0.1:5173"));
    CHECK(is_loopback_origin("http://localhost:5173"));

    CHECK_FALSE(is_loopback_origin("http://127.0.0.1"));
    CHECK_FALSE(is_loopback_origin("http://127.0.0.1:0"));
    CHECK_FALSE(is_loopback_origin("https://localhost:5173"));
    CHECK_FALSE(is_loopback_origin("http://example.com:5173"));
    CHECK_FALSE(is_loopback_origin("*"));
}

TEST_CASE("content_security_policy pins the WebSocket to our port") {
    const auto csp = content_security_policy(7407);
    CHECK(csp.contains("default-src 'self'"));
    CHECK(csp.contains("ws://127.0.0.1:7407"));
    CHECK(csp.contains("object-src 'none'"));
    CHECK(csp.contains("frame-ancestors 'none'"));
    CHECK(csp.contains("require-trusted-types-for 'script'"));
    // Exactly one policy, which can be created once: no wildcard, no duplicates, no default.
    CHECK(csp.ends_with("; trusted-types procpolis-worker"));
}

TEST_CASE("content_type_for") {
    CHECK(content_type_for("/index.html") == "text/html; charset=utf-8");
    CHECK(content_type_for("/assets/index-abc.js") == "text/javascript; charset=utf-8");
    CHECK(content_type_for("/assets/index-abc.css") == "text/css; charset=utf-8");
    CHECK(content_type_for("/assets/font-abc.otf") == "font/otf");
    CHECK(content_type_for("/unknown.bin") == "application/octet-stream");
    CHECK(content_type_for("/no-extension") == "application/octet-stream");
}
