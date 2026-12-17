# The sensor as a library, so the tests link the same code as the binary. It has no network code:
# neither this library nor anything below it knows HTTP or the browser (ADR 0018).
add_library(procpolis_sensor_lib
    src/options.cpp
    src/rights.cpp
    src/sensor.cpp
    src/view.cpp)
add_library(procpolis::sensor_lib ALIAS procpolis_sensor_lib)

target_include_directories(procpolis_sensor_lib PUBLIC include)
target_link_libraries(procpolis_sensor_lib
    PUBLIC procpolis::options procpolis::ipc procpolis::sources procpolis::common)

add_executable(procpolis-sensor src/main.cpp)
target_link_libraries(procpolis-sensor PRIVATE procpolis::sensor_lib procpolis::host_program)
