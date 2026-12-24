include(Catch)

add_library(procpolis_test_support INTERFACE)
target_include_directories(procpolis_test_support INTERFACE support)
# Catch2's TEST_CASE macros expand to __COUNTER__, which Clang 22 reports under -Wpedantic as a
# C2y extension. The warning is about Catch2's macro, not our code, so it is off for tests only.
target_compile_options(procpolis_test_support INTERFACE
    $<$<CXX_COMPILER_ID:Clang>:-Wno-c2y-extensions>)

add_executable(procpolis_unit_tests
    unit/accesses_test.cpp
    unit/audit_test.cpp
    unit/capabilities_test.cpp
    unit/confinement_test.cpp
    unit/fact_parsers_test.cpp
    unit/facts_test.cpp
    unit/files_test.cpp
    unit/fs_source_test.cpp
    unit/golden_test.cpp
    unit/hotplug_test.cpp
    unit/http_policy_test.cpp
    unit/inotify_test.cpp
    unit/ipc_messages_test.cpp
    unit/journal_test.cpp
    unit/life_book_test.cpp
    unit/lives_test.cpp
    unit/messages_test.cpp
    unit/mounts_test.cpp
    unit/network_test.cpp
    unit/signals_test.cpp
    unit/sockets_test.cpp
    unit/sudoers_test.cpp
    unit/options_test.cpp
    unit/outbox_test.cpp
    unit/parse_test.cpp
    unit/processes_test.cpp
    unit/programs_test.cpp
    unit/containers_test.cpp
    unit/flatpak_test.cpp
    unit/installed_test.cpp
    unit/recorder_test.cpp
    unit/redact_test.cpp
    unit/replay_test.cpp
    unit/static_files_test.cpp
    unit/syscalls_test.cpp
    unit/token_test.cpp
    unit/unique_fd_test.cpp
    unit/units_test.cpp
    unit/view_test.cpp
    unit/world_test.cpp
    unit/xattrs_test.cpp)
target_link_libraries(procpolis_unit_tests PRIVATE
    procpolis::server_lib procpolis::sensor_lib procpolis::record procpolis::redact procpolis::bpf
    procpolis_test_support Catch2::Catch2WithMain systemd)
target_compile_definitions(procpolis_unit_tests PRIVATE
    PROCPOLIS_FIXTURES="${CMAKE_CURRENT_SOURCE_DIR}/fixtures")

# End-to-end: a real server on an ephemeral port, driven by a synchronous Beast client, and the
# programs themselves.
add_executable(procpolis_e2e_tests e2e/sensor_test.cpp e2e/server_test.cpp)
target_link_libraries(procpolis_e2e_tests PRIVATE
    procpolis::server_lib procpolis::sensor_lib procpolis_test_support Catch2::Catch2WithMain)
target_compile_definitions(procpolis_e2e_tests PRIVATE
    PROCPOLIS_SENSOR="$<TARGET_FILE:procpolis-sensor>"
    PROCPOLIS_SERVER="$<TARGET_FILE:procpolis-server>")
add_dependencies(procpolis_e2e_tests procpolis-sensor procpolis-server)

# eBPF needs root, so ctest doesn't know about these: `just bpf-test` runs them in a virtual machine.
add_executable(procpolis_bpf_tests
    bpf/accesses_test.cpp bpf/audit_test.cpp bpf/lives_test.cpp bpf/signals_test.cpp
    bpf/syscalls_test.cpp)
target_link_libraries(procpolis_bpf_tests PRIVATE
    procpolis::sources procpolis_test_support Catch2::Catch2WithMain)

# PRE_TEST: list the test cases when ctest runs, not at build time. Discovery at build time
# would run every sanitizer build's binary once more during the build.
catch_discover_tests(procpolis_unit_tests DISCOVERY_MODE PRE_TEST TEST_PREFIX "unit: ")
catch_discover_tests(procpolis_e2e_tests DISCOVERY_MODE PRE_TEST TEST_PREFIX "e2e: ")

# Fuzz targets (libFuzzer, Clang only): `cmake --preset fuzz`. Run them with `just fuzz`.
if(PROCPOLIS_FUZZ)
    function(procpolis_fuzz_target name library)
        add_executable(fuzz_${name} fuzz/${name}.cpp)
        target_link_libraries(fuzz_${name} PRIVATE ${library})
        target_compile_options(fuzz_${name} PRIVATE -fsanitize=fuzzer)
        target_link_options(fuzz_${name} PRIVATE -fsanitize=fuzzer)
    endfunction()
    procpolis_fuzz_target(audit procpolis::sources)
    procpolis_fuzz_target(sudoers procpolis::sources)
    procpolis_fuzz_target(programs procpolis::sources)
    procpolis_fuzz_target(containers procpolis::sources)
    procpolis_fuzz_target(flatpak procpolis::sources)
    procpolis_fuzz_target(capabilities procpolis::sources)
    procpolis_fuzz_target(client_message procpolis::proto)
    procpolis_fuzz_target(facts procpolis::sources)
    procpolis_fuzz_target(inotify_events procpolis::sources)
    procpolis_fuzz_target(kernel_records procpolis::sources)
    procpolis_fuzz_target(lives procpolis::sources)
    procpolis_fuzz_target(mountinfo procpolis::sources)
    procpolis_fuzz_target(netlink procpolis::sources)
    procpolis_fuzz_target(process_files procpolis::sources)
    procpolis_fuzz_target(recording procpolis::record)
    procpolis_fuzz_target(redact procpolis::redact)
    target_link_libraries(fuzz_redact PRIVATE procpolis::record)
    procpolis_fuzz_target(sensor_message procpolis::ipc)
endif()
