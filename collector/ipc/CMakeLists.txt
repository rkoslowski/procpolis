add_library(procpolis_ipc src/messages.cpp)
add_library(procpolis::ipc ALIAS procpolis_ipc)

target_include_directories(procpolis_ipc PUBLIC include)
target_link_libraries(procpolis_ipc PUBLIC procpolis::options procpolis::model procpolis::proto)
