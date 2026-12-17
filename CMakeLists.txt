cmake_minimum_required(VERSION 3.28)

project(procpolis
    VERSION 0.0.1
    DESCRIPTION "A live 3D city of the running Linux system"
    LANGUAGES CXX)

if(PROJECT_SOURCE_DIR STREQUAL PROJECT_BINARY_DIR)
    message(FATAL_ERROR "In-source builds are not supported. Use a preset: cmake --preset dev")
endif()

set(CMAKE_CXX_STANDARD 23)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)
# No C++20 modules (plan, section 1.8). Without this, CMake scans every C++23 source for module
# imports and adds a response file to each compile command, which clang-tidy and clangd trip over.
set(CMAKE_CXX_SCAN_FOR_MODULES OFF)

# Position-independent executables (PIE), so ASLR applies to the main binary too.
include(CheckPIESupported)
check_pie_supported()
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

list(APPEND CMAKE_MODULE_PATH ${PROJECT_SOURCE_DIR}/cmake)
include(ProjectOptions)

find_package(Threads REQUIRED)
# Asio and Beast are header-only: Boost::headers is all we use.
find_package(Boost 1.83 CONFIG REQUIRED)
# Only for flatc; the runtime is used header-only (see schema/CMakeLists.txt).
find_package(flatbuffers CONFIG REQUIRED)

include(CTest)

add_subdirectory(schema)
add_subdirectory(bpf)
add_subdirectory(collector)
add_subdirectory(tools)

if(BUILD_TESTING)
    find_package(Catch2 3 CONFIG REQUIRED)
    add_subdirectory(tests)
endif()
