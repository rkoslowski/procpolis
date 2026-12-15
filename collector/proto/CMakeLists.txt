add_library(procpolis_proto src/messages.cpp)
add_library(procpolis::proto ALIAS procpolis_proto)

target_include_directories(procpolis_proto PUBLIC include)
target_link_libraries(procpolis_proto
    PUBLIC procpolis::options procpolis::schema procpolis::common)
