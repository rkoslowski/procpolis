#pragma once

#include <procpolis/sources/fact_parsers.hpp>
#include <procpolis/sources/system_root.hpp>

namespace procpolis::sources {

/// Who has locked which files: the item is the path, and the values are lists of PIDs.
void read_file_locks(const SystemRoot& root, FactList& facts);

} // namespace procpolis::sources
