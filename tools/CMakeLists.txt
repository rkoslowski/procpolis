# M0 spike: proves the privileged dev path (systemd-run + capabilities + SELinux) on the host.
# Not part of `all`; `just spike-priv` builds and runs it.
add_executable(procpolis-spike-priv EXCLUDE_FROM_ALL dev/spike_privileged.cpp)
target_link_libraries(procpolis-spike-priv PRIVATE procpolis::options procpolis::host_program)

# Replays recordings and checks them (ADR 0014).
add_executable(procpolis-inspect inspect/main.cpp)
target_link_libraries(procpolis-inspect PRIVATE
    procpolis::record procpolis::common procpolis::host_program)

# Makes a recording fit for sharing (ADR 0041).
add_executable(procpolis-redact redact/main.cpp)
target_link_libraries(procpolis-redact PRIVATE
    procpolis::redact procpolis::record procpolis::common procpolis::host_program)
