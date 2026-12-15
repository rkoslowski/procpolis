include(Catch)

add_library(procpolis_test_support INTERFACE)
target_include_directories(procpolis_test_support INTERFACE support)
# Catch2's TEST_CASE macros expand to __COUNTER__, which Clang 22 reports under -Wpedantic as a
# C2y extension. The warning is about Catch2's macro, not our code, so it is off for tests only.
target_compile_options(procpolis_test_support INTERFACE
    $<$<CXX_COMPILER_ID:Clang>:-Wno-c2y-extensions>)

add_executable(procpolis_unit_tests
    unit/files_test.cpp
    unit/fs_scanner_test.cpp
    unit/http_policy_test.cpp
    unit/messages_test.cpp
    unit/options_test.cpp
    unit/parse_test.cpp
    unit/static_files_test.cpp
    unit/token_test.cpp
    unit/unique_fd_test.cpp
    unit/world_test.cpp)
target_link_libraries(procpolis_unit_tests PRIVATE
    procpolis::server_lib procpolis::sources procpolis_test_support Catch2::Catch2WithMain)

# End-to-end: a real server on an ephemeral port, driven by a synchronous Beast client.
add_executable(procpolis_e2e_tests e2e/server_test.cpp)
target_link_libraries(procpolis_e2e_tests PRIVATE
    procpolis::server_lib procpolis::sources procpolis_test_support Catch2::Catch2WithMain)

# PRE_TEST: list the test cases when ctest runs, not at build time. Discovery at build time
# would run every sanitizer build's binary once more during the build.
catch_discover_tests(procpolis_unit_tests DISCOVERY_MODE PRE_TEST TEST_PREFIX "unit: ")
catch_discover_tests(procpolis_e2e_tests DISCOVERY_MODE PRE_TEST TEST_PREFIX "e2e: ")

# Fuzz targets (libFuzzer, Clang only): `cmake --preset fuzz`. Run them with `just fuzz`.
if(PROCPOLIS_FUZZ)
    add_executable(fuzz_client_message fuzz/client_message.cpp)
    target_link_libraries(fuzz_client_message PRIVATE procpolis::proto)
    target_compile_options(fuzz_client_message PRIVATE -fsanitize=fuzzer)
    target_link_options(fuzz_client_message PRIVATE -fsanitize=fuzzer)
endif()
