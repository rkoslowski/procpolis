#include <procpolis/common/files.hpp>
#include <procpolis/common/unique_fd.hpp>

#include <fcntl.h>
#include <sys/stat.h>

namespace procpolis::common {

Result<void> write_private_file(const std::filesystem::path& path, std::string_view content) {
    const std::filesystem::path dir = path.parent_path();
    if (!dir.empty() && ::mkdir(dir.c_str(), 0700) != 0 && errno != EEXIST) {
        return fail_errno();
    }

    const UniqueFd fd{
        ::open(path.c_str(), O_WRONLY | O_CREAT | O_TRUNC | O_NOFOLLOW | O_CLOEXEC, 0600)};
    if (!fd) {
        return fail_errno();
    }
    // The file may already have existed with wider permissions; narrow them before writing.
    if (::fchmod(fd.get(), 0600) != 0) {
        return fail_errno();
    }

    std::string_view rest = content;
    while (!rest.empty()) {
        const ssize_t n = ::write(fd.get(), rest.data(), rest.size());
        if (n < 0) {
            if (errno == EINTR) {
                continue;
            }
            return fail_errno();
        }
        rest.remove_prefix(static_cast<std::size_t>(n));
    }
    return {};
}

} // namespace procpolis::common
