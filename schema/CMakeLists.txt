# Generates C++ from procpolis.fbs at build time and exposes it as procpolis::schema.
#
# The FlatBuffers runtime is used header-only (builder and verifier need no library code).
# Fedora ships it only as a shared library, which the host doesn't have, so we don't link it.

set(fbs_file ${CMAKE_CURRENT_SOURCE_DIR}/procpolis.fbs)
set(gen_dir ${CMAKE_CURRENT_BINARY_DIR}/include/procpolis/proto)

add_custom_command(
    OUTPUT ${gen_dir}/procpolis_generated.h
    COMMAND flatbuffers::flatc --cpp --scoped-enums -o ${gen_dir} ${fbs_file}
    DEPENDS ${fbs_file} flatbuffers::flatc
    COMMENT "Generating C++ from procpolis.fbs"
    VERBATIM)
add_custom_target(procpolis_schema_codegen DEPENDS ${gen_dir}/procpolis_generated.h)

# Hello.schema_hash: the first 64 bits of the schema's SHA-256. Re-configure when the file changes.
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS ${fbs_file})
file(SHA256 ${fbs_file} schema_sha256)
string(SUBSTRING ${schema_sha256} 0 16 PROCPOLIS_SCHEMA_HASH)
configure_file(schema_hash.hpp.in ${gen_dir}/schema_hash.hpp @ONLY)

add_library(procpolis_schema INTERFACE)
add_library(procpolis::schema ALIAS procpolis_schema)
add_dependencies(procpolis_schema procpolis_schema_codegen)
# SYSTEM: warnings in generated code are not ours to fix.
target_include_directories(procpolis_schema SYSTEM INTERFACE ${CMAKE_CURRENT_BINARY_DIR}/include)
