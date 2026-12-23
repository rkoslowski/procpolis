add_library(procpolis_sources
    src/accesses.cpp
    src/bpf_errors.cpp
    src/audit.cpp
    src/capabilities.cpp
    src/fact_parsers.cpp
    src/device_facts.cpp
    src/facts.cpp
    src/fs_ops.cpp
    src/fs_source.cpp
    src/group_facts.cpp
    src/hotplug.cpp
    src/inotify.cpp
    src/installed.cpp
    src/kernel_facts.cpp
    src/life_book.cpp
    src/lives.cpp
    src/lock_facts.cpp
    src/mounts.cpp
    src/netlink.cpp
    src/network.cpp
    src/signals.cpp
    src/sockets.cpp
    src/sudoers.cpp
    src/process_parsers.cpp
    src/programs.cpp
    src/containers.cpp
    src/container_facts.cpp
    src/flatpak.cpp
    src/processes.cpp
    src/syscalls.cpp
    src/system_root.cpp
    src/time_facts.cpp
    src/journal.cpp
    src/units.cpp
    src/user_facts.cpp
    src/xattrs.cpp)
add_library(procpolis::sources ALIAS procpolis_sources)

target_include_directories(procpolis_sources PUBLIC include)
target_link_libraries(procpolis_sources
    PUBLIC procpolis::options procpolis::model procpolis::common Boost::headers Threads::Threads
    PRIVATE procpolis::bpf systemd)
target_compile_definitions(procpolis_sources PUBLIC BOOST_ASIO_NO_DEPRECATED)
