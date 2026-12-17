# Builds the programs for the kernel and turns them into a C++ header (ADR 0020).
#
#   lives.bpf.c --clang--> bytecode --bpftool--> lives.skel.h, with the bytecode inside
#
# So the sensor stays one file, and what it loads can't be replaced by another file on disk.

find_program(BPF_CLANG clang REQUIRED)
find_program(BPFTOOL bpftool PATHS /usr/sbin REQUIRED)

set(gen_dir ${CMAKE_CURRENT_BINARY_DIR}/include)
file(MAKE_DIRECTORY ${gen_dir})

# -g: the type information that lets libbpf adapt the program to the kernel (CO-RE).
# -mcpu=v3: the instruction set of kernels since 5.1.
add_custom_command(
    OUTPUT ${gen_dir}/lives.skel.h
    COMMAND ${BPF_CLANG} -target bpf -mcpu=v3 -g -O2 -Wall -Werror
            -c ${CMAKE_CURRENT_SOURCE_DIR}/lives.bpf.c -o lives.bpf.o
    # clang-tidy follows our calls into this header, and misjudges one of its functions.
    COMMAND ${CMAKE_COMMAND} -E echo "// NOLINTBEGIN(clang-analyzer-unix.Malloc)" > ${gen_dir}/lives.skel.h
    COMMAND ${BPFTOOL} gen skeleton lives.bpf.o name lives_bpf >> ${gen_dir}/lives.skel.h
    COMMAND ${CMAKE_COMMAND} -E echo "// NOLINTEND(clang-analyzer-unix.Malloc)" >> ${gen_dir}/lives.skel.h
    DEPENDS lives.bpf.c life_record.h
    COMMENT "Building the eBPF program lives"
    VERBATIM)
add_custom_target(procpolis_bpf_codegen DEPENDS ${gen_dir}/lives.skel.h)

add_library(procpolis_bpf INTERFACE)
add_library(procpolis::bpf ALIAS procpolis_bpf)
add_dependencies(procpolis_bpf procpolis_bpf_codegen)
# SYSTEM: warnings in generated code and in C are not ours to fix.
target_include_directories(procpolis_bpf SYSTEM INTERFACE ${gen_dir} ${CMAKE_CURRENT_SOURCE_DIR})
target_link_libraries(procpolis_bpf INTERFACE bpf)
