# The server as a library, so unit and end-to-end tests link the same code as the binary.
add_library(procpolis_server_lib
    src/confinement.cpp
    src/http_policy.cpp
    src/options.cpp
    src/outbox.cpp
    src/recorder.cpp
    src/sensor_link.cpp
    src/server.cpp
    src/static_files.cpp
    src/world_stream.cpp)
add_library(procpolis::server_lib ALIAS procpolis_server_lib)

target_include_directories(procpolis_server_lib PUBLIC include)
target_link_libraries(procpolis_server_lib
    PUBLIC procpolis::options procpolis::ipc procpolis::model procpolis::proto procpolis::common
        Boost::headers Threads::Threads)
# Fail the build if we use an Asio API that is on its way out.
target_compile_definitions(procpolis_server_lib PUBLIC BOOST_ASIO_NO_DEPRECATED)

add_executable(procpolis-server src/main.cpp)
target_link_libraries(procpolis-server PRIVATE
    procpolis::server_lib procpolis::record procpolis::host_program)
