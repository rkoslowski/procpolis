# Generates C++ from the schema files at build time and exposes it as procpolis::schema.
#
# The FlatBuffers runtime is used header-only (builder and verifier need no library code).
# Fedora ships it only as a shared library, which the host doesn't have, so we don't link it.

set(gen_dir ${CMAKE_CURRENT_BINARY_DIR}/include/procpolis/proto)
set(generated)
foreach(name procpolis sensor)
    set(fbs_file ${CMAKE_CURRENT_SOURCE_DIR}/${name}.fbs)
    add_custom_command(
        OUTPUT ${gen_dir}/${name}_generated.h
        COMMAND flatbuffers::flatc --cpp --scoped-enums -o ${gen_dir} ${fbs_file}
        DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/procpolis.fbs ${fbs_file} flatbuffers::flatc
        COMMENT "Generating C++ from ${name}.fbs"
        VERBATIM)
    list(APPEND generated ${gen_dir}/${name}_generated.h)
    # The hashes below need a new configuration when a file changes.
    set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS ${fbs_file})
    file(SHA256 ${fbs_file} ${name}_sha256)
endforeach()
add_custom_target(procpolis_schema_codegen DEPENDS ${generated})

# The first 64 bits each: Hello.schema_hash of both protocols.
string(SUBSTRING ${procpolis_sha256} 0 16 PROCPOLIS_SCHEMA_HASH)
string(SHA256 both_sha256 "${procpolis_sha256}${sensor_sha256}")
string(SUBSTRING ${both_sha256} 0 16 PROCPOLIS_SENSOR_SCHEMA_HASH)
configure_file(schema_hash.hpp.in ${gen_dir}/schema_hash.hpp @ONLY)

add_library(procpolis_schema INTERFACE)
add_library(procpolis::schema ALIAS procpolis_schema)
add_dependencies(procpolis_schema procpolis_schema_codegen)
# SYSTEM: warnings in generated code are not ours to fix.
target_include_directories(procpolis_schema SYSTEM INTERFACE ${CMAKE_CURRENT_BINARY_DIR}/include)
