# Compiler and linker options shared by every Procpolis target (ADR 0007), as one INTERFACE
# library. Targets link procpolis::options instead of setting flags themselves.

option(PROCPOLIS_WERROR "Treat warnings as errors (CI)" OFF)
option(PROCPOLIS_STATIC_LIBSTDCXX
       "Link libstdc++ and libgcc statically, for binaries that run on the host" OFF)
option(PROCPOLIS_FUZZ "Build the libFuzzer targets in tests/fuzz (Clang only)" OFF)
set(PROCPOLIS_SANITIZE "" CACHE STRING "Sanitizers to enable, e.g. 'address;undefined' or 'thread'")

add_library(procpolis_options INTERFACE)
add_library(procpolis::options ALIAS procpolis_options)

target_compile_features(procpolis_options INTERFACE cxx_std_23)

target_compile_options(procpolis_options INTERFACE
    -Wall -Wextra -Wpedantic
    -Wconversion -Wsign-conversion -Wshadow
    -Wnon-virtual-dtor -Wold-style-cast -Woverloaded-virtual
    -Wnull-dereference -Wimplicit-fallthrough
    $<$<BOOL:${PROCPOLIS_WERROR}>:-Werror>
    # Hardening. _FORTIFY_SOURCE needs optimization, so it is off in Debug builds.
    -fstack-protector-strong -fstack-clash-protection -fcf-protection
    $<$<NOT:$<CONFIG:Debug>>:-U_FORTIFY_SOURCE -D_FORTIFY_SOURCE=3>
    -D_GLIBCXX_ASSERTIONS)

# Full RELRO: the GOT is read-only after startup.
target_link_options(procpolis_options INTERFACE -Wl,-z,relro,-z,now)

if(PROCPOLIS_SANITIZE)
    list(JOIN PROCPOLIS_SANITIZE "," sanitizers)
    target_compile_options(procpolis_options INTERFACE
        -fsanitize=${sanitizers} -fno-omit-frame-pointer -fno-sanitize-recover=all)
    target_link_options(procpolis_options INTERFACE -fsanitize=${sanitizers})
endif()

# Only for programs that run on the host, never for the tests: Catch2 is a shared library and brings
# the shared libstdc++. With a second, static one in the same process, an exception thrown by one
# can't be caught through the other, so a SKIP or a failed REQUIRE ends in abort().
add_library(procpolis_host_program INTERFACE)
add_library(procpolis::host_program ALIAS procpolis_host_program)
if(PROCPOLIS_STATIC_LIBSTDCXX)
    target_link_options(procpolis_host_program INTERFACE -static-libstdc++ -static-libgcc)
endif()
