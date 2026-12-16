#pragma once

#include <procpolis/sources/facts.hpp>

// The readers about users and groups.

namespace procpolis::sources {

void read_users(const SystemRoot& root, FactList& facts);
void read_groups(const SystemRoot& root, FactList& facts);

} // namespace procpolis::sources
