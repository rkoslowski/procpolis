#pragma once

#include <stdexcept>
#include <utility>

namespace procpolis::test {

/// What is in an optional or an expected. Fails the test if there is nothing.
template <typename Maybe>
auto must(Maybe maybe) {
    if (!maybe) {
        throw std::logic_error{"there is nothing"};
    }
    return *std::move(maybe);
}

} // namespace procpolis::test
