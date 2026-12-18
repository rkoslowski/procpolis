#pragma once

#include <string>
#include <string_view>

namespace procpolis::sources {

/// Keeps what libbpf has to say about a program that it can't load. Without this, it writes to
/// stderr. Call it before each load: it forgets what earlier ones said.
void collect_bpf_complaints();

/// Why `what` failed, from errno and from what libbpf said.
[[nodiscard]] std::string explain_bpf_failure(std::string_view what);

} // namespace procpolis::sources
