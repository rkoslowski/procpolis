add_library(procpolis_proto
    src/label.cpp
    src/messages.cpp
    src/read_frame.cpp
    src/tables.cpp)
add_library(procpolis::proto ALIAS procpolis_proto)

target_include_directories(procpolis_proto PUBLIC include)
target_link_libraries(procpolis_proto
    PUBLIC procpolis::options procpolis::schema procpolis::common
    PRIVATE Boost::headers)
