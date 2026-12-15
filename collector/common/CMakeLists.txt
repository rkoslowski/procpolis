add_library(procpolis_common
    src/files.cpp
    src/token.cpp)
add_library(procpolis::common ALIAS procpolis_common)

target_include_directories(procpolis_common PUBLIC include)
target_link_libraries(procpolis_common PUBLIC procpolis::options)
