# Reading recordings (ADR 0014). Writing them is the job of the server's Recorder.
add_library(procpolis_record
    src/reader.cpp
    src/replay.cpp
    src/snapshot.cpp)
add_library(procpolis::record ALIAS procpolis_record)

target_include_directories(procpolis_record PUBLIC include)
target_link_libraries(procpolis_record
    PUBLIC procpolis::options procpolis::proto Boost::headers)
