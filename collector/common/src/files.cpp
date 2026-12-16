#include <procpolis/common/files.hpp>

#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>

#include <expected>
#include <system_error>
#include <utility>
#include <vector>

namespace procpolis::common {

namespace {

/// Opens a file for writing. Creates its directory, only for the owner, if it is missing.
Result<UniqueFd> open_private(const std::filesystem::path& path, int flags) {
    const std::filesystem::path dir = path.parent_path();
    if (!dir.empty() && ::mkdir(dir.c_str(), 0700) != 0 && errno != EEXIST) {
        return fail_errno();
    }
    UniqueFd fd{::open(path.c_str(), O_WRONLY | O_CREAT | O_CLOEXEC | flags, 0600)};
    if (!fd) {
        return fail_errno();
    }
    return fd;
}

} // namespace

Result<void> write_private_file(const std::filesystem::path& path, std::string_view content) {
    const auto fd = open_private(path, O_TRUNC | O_NOFOLLOW);
    if (!fd) {
        return std::unexpected{fd.error()};
    }
    // The file may already have existed with wider permissions; narrow them before writing.
    if (::fchmod(fd->get(), 0600) != 0) {
        return fail_errno();
    }
    const std::vector<std::uint8_t> bytes(content.begin(), content.end());
    return write_all(fd->get(), bytes);
}

Result<UniqueFd> create_private_file(const std::filesystem::path& path) {
    return open_private(path, O_EXCL);
}

Result<void> write_all(int fd, std::span<const std::uint8_t> bytes) {
    while (!bytes.empty()) {
        const ssize_t n = ::write(fd, bytes.data(), bytes.size());
        if (n < 0) {
            if (errno == EINTR) {
                continue;
            }
            return fail_errno();
        }
        bytes = bytes.subspan(static_cast<std::size_t>(n));
    }
    return {};
}

Result<MappedFile> MappedFile::open(const std::filesystem::path& path) {
    const UniqueFd fd{::open(path.c_str(), O_RDONLY | O_CLOEXEC)};
    struct stat status{};
    if (!fd || ::fstat(fd.get(), &status) != 0) {
        return fail_errno();
    }
    if (!S_ISREG(status.st_mode)) {
        return std::unexpected{std::make_error_code(std::errc::invalid_argument)};
    }
    if (status.st_size == 0) {
        return MappedFile{{}};
    }
    const auto size = static_cast<std::size_t>(status.st_size);
    // The mapping keeps the file open by itself, so the descriptor may be closed afterwards.
    void* address = ::mmap(nullptr, size, PROT_READ, MAP_PRIVATE, fd.get(), 0);
    if (address == MAP_FAILED) { // NOLINT(*-cstyle-cast, *-int-to-ptr): the macro is a cast
        return fail_errno();
    }
    return MappedFile{{static_cast<const std::uint8_t*>(address), size}};
}

MappedFile::~MappedFile() {
    if (!bytes_.empty()) {
        ::munmap(const_cast<std::uint8_t*>(bytes_.data()), bytes_.size()); // NOLINT(*-const-cast)
    }
}

MappedFile::MappedFile(MappedFile&& other) noexcept : bytes_{std::exchange(other.bytes_, {})} {}

MappedFile& MappedFile::operator=(MappedFile&& other) noexcept {
    std::swap(bytes_, other.bytes_); // `other` unmaps what this one had
    return *this;
}

} // namespace procpolis::common
