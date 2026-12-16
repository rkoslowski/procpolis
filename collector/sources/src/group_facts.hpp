#pragma once

#include <procpolis/sources/facts.hpp>

namespace procpolis::sources {

/// Control groups: the tree in which systemd keeps all processes, and what each group uses.
void read_control_groups(const SystemRoot& root, FactList& facts);

} // namespace procpolis::sources
