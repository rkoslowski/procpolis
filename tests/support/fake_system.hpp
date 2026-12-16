#pragma once

#include "temp_dir.hpp"

#include <procpolis/sources/system_root.hpp>

#include <filesystem>
#include <fstream>
#include <string>
#include <string_view>

namespace procpolis::test {

/// A made-up computer: those files of /proc, /sys and /ostree that a test needs.
class FakeSystem {
public:
    void write(const std::string& path, std::string_view content) const {
        const auto file = dir_ / path;
        std::filesystem::create_directories(file.parent_path());
        std::ofstream{file, std::ios::binary} << content;
    }
    void link(const std::string& path, const std::string& target) const {
        const auto file = dir_ / path;
        std::filesystem::create_directories(file.parent_path());
        std::filesystem::create_symlink(target, file);
    }
    [[nodiscard]] std::filesystem::path path(const std::string& path) const { return dir_ / path; }
    [[nodiscard]] sources::SystemRoot root() const { return sources::SystemRoot{dir_.path()}; }

private:
    TempDir dir_;
};

} // namespace procpolis::test
